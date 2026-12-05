import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { RecurringSchedule } from './entities/recurring-schedule.entity';
import { computeNextRun, assertValidTimeZone } from './recurring-next-run';
import { RecurringSpecDto } from './dto/send.dto';
import { ActorContext } from '../auth/actor-context';
import { createLogger } from '../../common/services/logger.service';
import { isUniqueConstraintError } from '../../common/utils/unique-constraint.util';

export const DEFAULT_RECURRING_TIMEZONE = 'Asia/Jakarta';

@Injectable()
export class RecurringScheduleService {
  private readonly logger = createLogger('RecurringScheduleService');

  constructor(
    @InjectRepository(RecurringSchedule, 'main')
    private readonly scheduleRepository: Repository<RecurringSchedule>,
  ) {}

  /** Non-admin actors only ever see their own rows; admins are unscoped. */
  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  /**
   * Validate a recurring spec beyond the DTO's shape checks and return the normalized fields.
   * Every failure is a precise 400 naming the offending field.
   */
  private validateSpec(spec: RecurringSpecDto): {
    timezone: string;
    daysOfWeek: number[] | null;
    dayOfMonth: number | null;
  } {
    const timezone = spec.timezone ?? DEFAULT_RECURRING_TIMEZONE;
    try {
      assertValidTimeZone(timezone);
    } catch {
      throw new BadRequestException(`Invalid timezone '${timezone}'`);
    }
    let daysOfWeek: number[] | null = null;
    let dayOfMonth: number | null = null;
    if (spec.period === 'weekly') {
      const days = [...new Set(spec.daysOfWeek ?? [])].sort((a, b) => a - b);
      if (days.length === 0 || days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
        throw new BadRequestException('Weekly schedules need daysOfWeek with values 0 (Sunday) to 6 (Saturday)');
      }
      daysOfWeek = days;
    }
    if (spec.period === 'monthly') {
      if (spec.dayOfMonth == null || spec.dayOfMonth < 1 || spec.dayOfMonth > 31) {
        throw new BadRequestException('Monthly schedules need dayOfMonth between 1 and 31');
      }
      dayOfMonth = spec.dayOfMonth;
    }
    if (spec.fromDate && spec.toDate && spec.fromDate > spec.toDate) {
      throw new BadRequestException('fromDate must not be after toDate');
    }
    return { timezone, daysOfWeek, dayOfMonth };
  }

  private nextRunOr400(schedule: RecurringSchedule, after: Date): Date {
    let next: Date | null;
    try {
      next = computeNextRun(schedule, after);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
    if (!next) {
      throw new BadRequestException('The schedule has no occurrence in the future (check fromDate/toDate)');
    }
    return next;
  }

  async create(
    actor: ActorContext,
    spec: RecurringSpecDto,
    payload: Record<string, unknown>,
  ): Promise<RecurringSchedule> {
    const { timezone, daysOfWeek, dayOfMonth } = this.validateSpec(spec);
    // The stored payload is replayed verbatim; it must never carry its own schedule/recurring.
    const cleanPayload: Record<string, unknown> = { ...payload };
    delete cleanPayload.recurring;
    delete cleanPayload.schedule;
    const schedule = this.scheduleRepository.create({
      name: spec.name.trim(),
      ownerId: actor.ownerId,
      period: spec.period,
      daysOfWeek,
      dayOfMonth,
      timeOfDay: spec.timeOfDay,
      timezone,
      fromDate: spec.fromDate ?? null,
      toDate: spec.toDate ?? null,
      payload: cleanPayload,
      enabled: true,
      lastBatchIds: [],
    });
    schedule.nextRunAt = this.nextRunOr400(schedule, new Date());
    try {
      const saved = await this.scheduleRepository.save(schedule);
      this.logger.log('Recurring schedule created', {
        scheduleId: saved.id,
        ownerId: actor.ownerId,
        nextRunAt: saved.nextRunAt?.toISOString(),
      });
      return saved;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(`A recurring schedule named '${schedule.name}' already exists`);
      }
      throw err;
    }
  }

  async list(actor: ActorContext): Promise<RecurringSchedule[]> {
    return this.scheduleRepository.find({
      where: this.ownerScope(actor),
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(actor: ActorContext, id: string): Promise<RecurringSchedule> {
    const schedule = await this.scheduleRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    if (!schedule) {
      throw new NotFoundException(`Recurring schedule with id '${id}' not found`);
    }
    return schedule;
  }

  async update(actor: ActorContext, id: string, dto: { name?: string; enabled?: boolean }): Promise<RecurringSchedule> {
    const schedule = await this.findOne(actor, id);
    if (dto.name !== undefined) schedule.name = dto.name.trim();
    if (dto.enabled !== undefined) {
      if (dto.enabled) {
        schedule.nextRunAt = this.nextRunOr400(schedule, new Date());
        schedule.enabled = true;
      } else {
        schedule.enabled = false;
        schedule.nextRunAt = null;
      }
    }
    try {
      return await this.scheduleRepository.save(schedule);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(`A recurring schedule named '${schedule.name}' already exists`);
      }
      throw err;
    }
  }

  async delete(actor: ActorContext, id: string): Promise<void> {
    const schedule = await this.findOne(actor, id);
    await this.scheduleRepository.remove(schedule);
    this.logger.log('Recurring schedule deleted', { scheduleId: id, ownerId: actor.ownerId });
  }

  /** Enabled schedules whose next run is due, oldest first (scheduler input). */
  async findDue(now: Date): Promise<RecurringSchedule[]> {
    return this.scheduleRepository.find({
      where: { enabled: true, nextRunAt: LessThanOrEqual(now) },
      order: { nextRunAt: 'ASC' },
      take: 50,
    });
  }

  /**
   * Record a completed run and advance the schedule. Occurrences missed while the process was
   * down are skipped (next run is computed strictly after `now`), so a restart never bursts
   * catch-up sends. A schedule with no future occurrence disables itself.
   */
  async markRun(schedule: RecurringSchedule, batchIds: string[], now: Date): Promise<void> {
    schedule.lastRunAt = now;
    schedule.lastBatchIds = batchIds;
    let next: Date | null = null;
    try {
      next = computeNextRun(schedule, now);
    } catch (err) {
      this.logger.error(
        `Recurring schedule ${schedule.id} has an invalid spec; disabling: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    schedule.nextRunAt = next;
    if (!next) schedule.enabled = false;
    await this.scheduleRepository.save(schedule);
  }

  /** Record a manual run-now without shifting the regular cadence. */
  async markManualRun(schedule: RecurringSchedule, batchIds: string[], now: Date): Promise<void> {
    schedule.lastRunAt = now;
    schedule.lastBatchIds = batchIds;
    await this.scheduleRepository.save(schedule);
  }
}
