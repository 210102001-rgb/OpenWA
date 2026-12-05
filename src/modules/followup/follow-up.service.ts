import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { ActorContext } from '../auth/actor-context';
import { Session } from '../session/entities/session.entity';
import { BulkMessageService } from '../message/bulk-message.service';
import { PhonebookService } from '../phonebook/phonebook.service';
import { DEFAULT_COUNTRY_CODE, normalizePhone } from '../phonebook/phone.util';
import { FollowUp, FollowUpStatus } from './entities/follow-up.entity';
import { CreateFollowUpDto, MAX_FOLLOW_UP_DELAY_MINUTES, UpdateFollowUpDto } from './dto/follow-up.dto';

const FOLLOW_UP_STATUSES: FollowUpStatus[] = ['pending', 'sent', 'failed', 'cancelled'];
const DUE_PAGE_SIZE = 50;

/**
 * Fonnte-style Follow Ups: one delayed message, sent once when due through
 * BulkMessageService. Owner-scoped with the session fence (session-restricted keys only
 * reach their own sessions; misses are 404). Execution claims a row with a conditional
 * pending→sent update before sending, so overlapping ticks can never double-send; a
 * refused batch (dead session, empty group) lands the row in `failed` with no retries.
 */
@Injectable()
export class FollowUpService {
  private readonly logger = createLogger('FollowUpService');

  constructor(
    @InjectRepository(FollowUp, 'main')
    private readonly followUpRepository: Repository<FollowUp>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
    private readonly bulkMessageService: BulkMessageService,
    private readonly phonebookService: PhonebookService,
  ) {}

  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  private sessionFence(actor: ActorContext): string[] | null {
    return actor.allowedSessions && actor.allowedSessions.length > 0 ? actor.allowedSessions : null;
  }

  private async assertSessionUsable(actor: ActorContext, sessionId: string): Promise<void> {
    const session = await this.sessionRepository.findOne({ where: { id: sessionId }, select: { id: true } });
    if (!session) {
      throw new BadRequestException(`Session '${sessionId}' not found`);
    }
    const fence = this.sessionFence(actor);
    if (fence && !fence.includes(sessionId)) {
      throw new ForbiddenException(`Session '${sessionId}' is not accessible with this API key`);
    }
  }

  private async visibleFollowUp(actor: ActorContext, id: string): Promise<FollowUp> {
    const followUp = await this.followUpRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    const fence = this.sessionFence(actor);
    if (!followUp || (fence && !fence.includes(followUp.sessionId))) {
      throw new NotFoundException(`Follow-up ${id} not found`);
    }
    return followUp;
  }

  /** Resolve the delay pair to whole minutes; exactly one of the two must be present. */
  private resolveDelayMinutes(delayHours: number | undefined, delayMinutes: number | undefined): number {
    if ((delayHours === undefined) === (delayMinutes === undefined)) {
      throw new BadRequestException('Provide exactly one of delayHours or delayMinutes');
    }
    const minutes = delayMinutes ?? Math.round((delayHours as number) * 60);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_FOLLOW_UP_DELAY_MINUTES) {
      throw new BadRequestException(`Delay must be between 1 and ${MAX_FOLLOW_UP_DELAY_MINUTES} minutes`);
    }
    return minutes;
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  async create(actor: ActorContext, dto: CreateFollowUpDto): Promise<FollowUp> {
    await this.assertSessionUsable(actor, dto.sessionId);
    const hasPhones = dto.phones !== undefined && dto.phones.length > 0;
    const hasGroup = dto.groupId !== undefined;
    if (hasPhones === hasGroup) {
      throw new BadRequestException('Provide exactly one of phones or groupId');
    }
    const delayMinutes = this.resolveDelayMinutes(dto.delayHours, dto.delayMinutes);

    let targets: FollowUp['targets'];
    if (hasGroup) {
      try {
        await this.phonebookService.findGroup(actor, dto.groupId as string);
      } catch (err) {
        if (err instanceof NotFoundException) {
          throw new BadRequestException(`Phonebook group '${dto.groupId}' not found`);
        }
        throw err;
      }
      targets = { groupId: dto.groupId };
    } else {
      const countryCode = dto.countryCode ?? DEFAULT_COUNTRY_CODE;
      const phones: string[] = [];
      for (const raw of dto.phones ?? []) {
        try {
          const phone = normalizePhone(raw, countryCode);
          if (!phones.includes(phone)) phones.push(phone);
        } catch (err) {
          throw new BadRequestException(`Invalid phone '${raw}': ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (phones.length === 0) {
        throw new BadRequestException('phones must contain at least one valid number');
      }
      targets = { phones };
    }

    const followUp = await this.followUpRepository.save(
      this.followUpRepository.create({
        ownerId: actor.ownerId,
        sessionId: dto.sessionId,
        targets,
        message: dto.message,
        delayMinutes,
        dueAt: new Date(Date.now() + delayMinutes * 60_000),
        status: 'pending',
        batchId: null,
        source: 'standalone',
        sentAt: null,
      }),
    );
    this.logger.log('Follow-up created', { followUpId: followUp.id, sessionId: followUp.sessionId });
    return followUp;
  }

  /**
   * Attach a follow-up to a unified-send batch: targets snapshot the batch's recipients,
   * dueAt anchors to the batch's scheduledAt (or dispatch time) plus the delay. The
   * caller (unified send) has already enforced the actor's session scope.
   */
  async createFromSend(
    actor: ActorContext,
    input: { sessionId: string; phones: string[]; message: string; delayMinutes: number; anchor: Date },
  ): Promise<FollowUp> {
    const delayMinutes = Math.min(Math.max(Math.trunc(input.delayMinutes) || 1, 1), MAX_FOLLOW_UP_DELAY_MINUTES);
    return this.followUpRepository.save(
      this.followUpRepository.create({
        ownerId: actor.ownerId,
        sessionId: input.sessionId,
        targets: { phones: [...input.phones] },
        message: input.message,
        delayMinutes,
        dueAt: new Date(input.anchor.getTime() + delayMinutes * 60_000),
        status: 'pending',
        batchId: null,
        source: 'send',
        sentAt: null,
      }),
    );
  }

  async list(actor: ActorContext, status?: string): Promise<FollowUp[]> {
    const where: Record<string, unknown> = { ...this.ownerScope(actor) };
    if (status !== undefined) {
      if (!FOLLOW_UP_STATUSES.includes(status as FollowUpStatus)) {
        throw new BadRequestException(`status must be one of ${FOLLOW_UP_STATUSES.join(', ')}`);
      }
      where.status = status;
    }
    const fence = this.sessionFence(actor);
    const rows = await this.followUpRepository.find({ where, order: { dueAt: 'ASC', id: 'ASC' } });
    return fence ? rows.filter(row => fence.includes(row.sessionId)) : rows;
  }

  async findOne(actor: ActorContext, id: string): Promise<FollowUp> {
    return this.visibleFollowUp(actor, id);
  }

  async update(actor: ActorContext, id: string, dto: UpdateFollowUpDto): Promise<FollowUp> {
    const followUp = await this.visibleFollowUp(actor, id);
    if (followUp.status !== 'pending') {
      throw new ConflictException(`Follow-up ${id} is ${followUp.status}; only pending follow-ups can be edited`);
    }
    if (dto.message !== undefined) followUp.message = dto.message;
    const delayGiven = dto.delayHours !== undefined || dto.delayMinutes !== undefined;
    if (dto.dueAt !== undefined && delayGiven) {
      throw new BadRequestException('Provide dueAt or a delay, not both');
    }
    if (dto.dueAt !== undefined) {
      const dueAt = new Date(dto.dueAt);
      if (Number.isNaN(dueAt.getTime())) {
        throw new BadRequestException(`dueAt '${dto.dueAt}' is not a valid ISO 8601 datetime`);
      }
      followUp.dueAt = dueAt;
    } else if (delayGiven) {
      followUp.delayMinutes = this.resolveDelayMinutes(dto.delayHours, dto.delayMinutes);
      followUp.dueAt = new Date(Date.now() + followUp.delayMinutes * 60_000);
    }
    return this.followUpRepository.save(followUp);
  }

  /** Pending → cancelled (the row stays as the record); terminal rows are removed. */
  async remove(actor: ActorContext, id: string): Promise<void> {
    const followUp = await this.visibleFollowUp(actor, id);
    if (followUp.status === 'pending') {
      followUp.status = 'cancelled';
      await this.followUpRepository.save(followUp);
      return;
    }
    await this.followUpRepository.remove(followUp);
  }

  async runNow(actor: ActorContext, id: string): Promise<FollowUp> {
    const followUp = await this.visibleFollowUp(actor, id);
    if (followUp.status !== 'pending') {
      throw new ConflictException(`Follow-up ${id} is ${followUp.status}; only pending follow-ups can run`);
    }
    await this.execute(followUp);
    return this.followUpRepository.findOneByOrFail({ id: followUp.id });
  }

  // ── Execution ──────────────────────────────────────────────────────────────

  async findDue(now: Date = new Date()): Promise<FollowUp[]> {
    return this.followUpRepository.find({
      where: { status: 'pending', dueAt: LessThanOrEqual(now) },
      order: { dueAt: 'ASC', id: 'ASC' },
      take: DUE_PAGE_SIZE,
    });
  }

  /**
   * Claim and send one follow-up. The conditional pending→sent update is the claim: a
   * racing tick (or run-now) that loses it sends nothing. A refused batch flips the row
   * to failed — terminal, no retry loop.
   */
  async execute(followUp: FollowUp): Promise<boolean> {
    const claim = await this.followUpRepository.update(
      { id: followUp.id, status: 'pending' },
      { status: 'sent', sentAt: new Date() },
    );
    if (!claim.affected) return false;
    try {
      const batchId = await this.sendFollowUp(followUp);
      await this.followUpRepository.update(followUp.id, { batchId });
      this.logger.log('Follow-up sent', { followUpId: followUp.id, batchId });
      return true;
    } catch (error) {
      await this.followUpRepository.update(followUp.id, { status: 'failed' });
      this.logger.warn('Follow-up failed', {
        followUpId: followUp.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private async sendFollowUp(followUp: FollowUp): Promise<string> {
    const ownerActor: ActorContext = { ownerId: followUp.ownerId, isAdmin: false, allowedSessions: null };
    const items: Array<{
      chatId: string;
      type: 'text';
      content: { text: string };
      variables: Record<string, string>;
    }> = [];

    if (followUp.targets.groupId) {
      const contacts = await this.phonebookService.resolveGroupContacts(ownerActor, followUp.targets.groupId);
      for (const contact of contacts) {
        items.push({
          chatId: `${contact.phone}@c.us`,
          type: 'text',
          content: { text: followUp.message },
          variables: { ...contact.variables, name: contact.name },
        });
      }
    } else {
      for (const phone of followUp.targets.phones ?? []) {
        const contact = await this.phonebookService.findContactByPhone(ownerActor, phone);
        items.push({
          chatId: `${phone}@c.us`,
          type: 'text',
          content: { text: followUp.message },
          variables: contact ? { ...contact.variables, name: contact.name } : { name: '' },
        });
      }
    }
    if (items.length === 0) {
      throw new Error('No follow-up targets resolved (empty group or no phones)');
    }
    const batch = await this.bulkMessageService.createBatch(followUp.sessionId, {
      messages: items,
      options: { delayBetweenMessages: 3000 },
    });
    return batch.batchId;
  }
}
