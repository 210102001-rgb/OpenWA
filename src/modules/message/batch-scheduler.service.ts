import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { BulkMessageService } from './bulk-message.service';

/** How often the scheduler looks for due SCHEDULED batches. */
export const BATCH_SCHEDULER_TICK_MS = 30_000;

/**
 * Drives Fonnte-style scheduled bulk sends: every tick asks BulkMessageService to start the
 * batches whose scheduleAt has passed. The timer is unref'd (never keeps the process alive on
 * its own) and cleared on module destroy; a tick that overruns the interval simply skips the
 * next one instead of overlapping itself.
 */
@Injectable()
export class BatchSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BatchSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly bulkMessageService: BulkMessageService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, BATCH_SCHEDULER_TICK_MS);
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
      const started = await this.bulkMessageService.startDueScheduledBatches(now);
      if (started > 0) {
        this.logger.log(`Started ${started} due scheduled batch(es)`);
      }
      // Durable-queue resume scan: re-drive PENDING batches orphaned by a restart (or
      // parked while their engine was down) once their engine is available again.
      const resumed = await this.bulkMessageService.resumePendingBatches();
      if (resumed > 0) {
        this.logger.log(`Resumed ${resumed} pending batch(es)`);
      }
    } catch (error) {
      this.logger.error(`Scheduled-batch tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.ticking = false;
    }
  }
}
