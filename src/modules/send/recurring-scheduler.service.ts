import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { RecurringScheduleService } from './recurring-schedule.service';
import { UnifiedSendService } from './unified-send.service';
import { RecurringSchedule } from './entities/recurring-schedule.entity';
import { ActorContext } from '../auth/actor-context';

/** How often the scheduler looks for due recurring schedules. */
export const RECURRING_SCHEDULER_TICK_MS = 30_000;

/**
 * Drives recurring sends: every tick replays each due schedule's payload through the unified
 * send as its owner, then advances the schedule. Same timer discipline as the batch
 * scheduler — unref'd, cleared on destroy, re-entrancy-guarded. A failing run is recorded
 * (lastRunAt advances, no batches) so one bad payload cannot wedge the schedule forever.
 */
@Injectable()
export class RecurringSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RecurringSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly recurringScheduleService: RecurringScheduleService,
    private readonly unifiedSendService: UnifiedSendService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, RECURRING_SCHEDULER_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private actorFor(schedule: RecurringSchedule): ActorContext {
    return { ownerId: schedule.ownerId, isAdmin: false, allowedSessions: null };
  }

  /** One scheduler pass; exposed for tests. Re-entrancy-guarded. */
  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.recurringScheduleService.findDue(now);
      for (const schedule of due) {
        await this.runSchedule(schedule, now, false);
      }
    } catch (error) {
      this.logger.error(`Recurring tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Execute one schedule now (scheduler tick or manual run-now). The tick runs as the schedule's
   * owner; a manual run-now passes the CALLER's actor so a session-restricted key stays inside
   * its own scope instead of inheriting the owner's.
   */
  async runSchedule(schedule: RecurringSchedule, now: Date, manual: boolean, actor?: ActorContext): Promise<string[]> {
    let batchIds: string[] = [];
    try {
      batchIds = await this.unifiedSendService.executePayload(schedule.payload, actor ?? this.actorFor(schedule));
      this.logger.log(`Recurring schedule '${schedule.name}' ran`, { scheduleId: schedule.id, batchIds });
    } catch (error) {
      this.logger.error(
        `Recurring schedule '${schedule.name}' failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (manual) throw error;
    }
    if (manual) {
      await this.recurringScheduleService.markManualRun(schedule, batchIds, now);
    } else {
      await this.recurringScheduleService.markRun(schedule, batchIds, now);
    }
    return batchIds;
  }
}
