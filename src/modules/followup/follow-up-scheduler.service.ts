import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { FollowUpService } from './follow-up.service';

/** How often the scheduler looks for due follow-ups. */
export const FOLLOW_UP_SCHEDULER_TICK_MS = 30_000;

/**
 * Drives follow-up sends: every tick executes each due pending follow-up. Same timer
 * discipline as the batch/recurring schedulers — unref'd, cleared on destroy,
 * re-entrancy-guarded; the service's conditional claim makes a double-send impossible
 * even if a manual run-now races the tick.
 */
@Injectable()
export class FollowUpSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FollowUpSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly followUpService: FollowUpService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, FOLLOW_UP_SCHEDULER_TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** One scheduler pass; exposed for tests. Re-entrancy-guarded. */
  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.followUpService.findDue(now);
      let sent = 0;
      for (const followUp of due) {
        if (await this.followUpService.execute(followUp)) sent++;
      }
      if (due.length > 0) {
        this.logger.log(`Follow-up tick: ${sent}/${due.length} sent`);
      }
    } catch (error) {
      this.logger.error(`Follow-up tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.ticking = false;
    }
  }
}
