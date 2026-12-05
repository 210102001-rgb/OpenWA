import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PollTemplate } from './entities/poll-template.entity';
import { CreatePollTemplateDto, UpdatePollTemplateDto } from './dto';
import { ActorContext } from '../auth/actor-context';
import { createLogger } from '../../common/services/logger.service';
import { isUniqueConstraintError } from '../../common/utils/unique-constraint.util';

export const POLL_MIN_CHOICES = 2;
export const POLL_MAX_CHOICES = 12;
export const POLL_CHOICE_MAX_LENGTH = 100;

/** Service-level choice validation (the DTO enforces the same rules at the HTTP edge). */
export function validatePollChoices(choices: string[]): string[] {
  const cleaned = (choices ?? []).map(choice => (typeof choice === 'string' ? choice.trim() : ''));
  if (cleaned.length < POLL_MIN_CHOICES || cleaned.length > POLL_MAX_CHOICES) {
    throw new BadRequestException(
      `A poll needs ${POLL_MIN_CHOICES}-${POLL_MAX_CHOICES} choices, got ${cleaned.length}`,
    );
  }
  for (const choice of cleaned) {
    if (!choice) {
      throw new BadRequestException('Poll choices must not be empty');
    }
    if (choice.length > POLL_CHOICE_MAX_LENGTH) {
      throw new BadRequestException(`Poll choices must be at most ${POLL_CHOICE_MAX_LENGTH} characters`);
    }
  }
  return cleaned;
}

@Injectable()
export class PollTemplateService {
  private readonly logger = createLogger('PollTemplateService');

  constructor(
    @InjectRepository(PollTemplate, 'main')
    private readonly pollTemplateRepository: Repository<PollTemplate>,
  ) {}

  /** Non-admin actors only ever see their own rows; admins are unscoped. */
  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  async create(actor: ActorContext, dto: CreatePollTemplateDto): Promise<PollTemplate> {
    const poll = this.pollTemplateRepository.create({
      name: dto.name.trim(),
      message: dto.message,
      choices: validatePollChoices(dto.choices),
      multipleSelect: dto.multipleSelect ?? false,
      ownerId: actor.ownerId,
    });
    try {
      const saved = await this.pollTemplateRepository.save(poll);
      this.logger.log('Poll template created', { pollTemplateId: saved.id, ownerId: actor.ownerId });
      return saved;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(`A poll template named '${poll.name}' already exists`);
      }
      throw err;
    }
  }

  async list(actor: ActorContext, search?: string): Promise<PollTemplate[]> {
    const qb = this.pollTemplateRepository.createQueryBuilder('p').orderBy('p.createdAt', 'DESC');
    if (!actor.isAdmin) qb.where('p.ownerId = :ownerId', { ownerId: actor.ownerId });
    if (search) qb.andWhere('p.name LIKE :term', { term: `%${search}%` });
    return qb.getMany();
  }

  async findOne(actor: ActorContext, id: string): Promise<PollTemplate> {
    const poll = await this.pollTemplateRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    if (!poll) {
      throw new NotFoundException(`Poll template with id '${id}' not found`);
    }
    return poll;
  }

  async update(actor: ActorContext, id: string, dto: UpdatePollTemplateDto): Promise<PollTemplate> {
    const poll = await this.findOne(actor, id);
    if (dto.name !== undefined) poll.name = dto.name.trim();
    if (dto.message !== undefined) poll.message = dto.message;
    if (dto.choices !== undefined) poll.choices = validatePollChoices(dto.choices);
    if (dto.multipleSelect !== undefined) poll.multipleSelect = dto.multipleSelect;
    try {
      return await this.pollTemplateRepository.save(poll);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(`A poll template named '${poll.name}' already exists`);
      }
      throw err;
    }
  }

  async delete(actor: ActorContext, id: string): Promise<void> {
    const poll = await this.findOne(actor, id);
    await this.pollTemplateRepository.remove(poll);
    this.logger.log('Poll template deleted', { pollTemplateId: id, ownerId: actor.ownerId });
  }
}
