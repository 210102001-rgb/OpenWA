import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { FlowRuntimeService } from './flow-runtime.service';

/** How often the scheduler looks for due flow waits/delays (shorter than follow-ups: delays are interactive). */
export const FLOW_SCHEDULER_TICK_MS = 15_000;

/**
 * Drives flow resumes: every tick executes each due wait-timeout / delay. Same timer
 * discipline as the follow-up scheduler — unref'd, cleared on destroy,
 * re-entrancy-guarded; the runtime re-reads each state before resuming so a reply
 * landing mid-scan wins over its timeout.
 */
@Injectable()
export class FlowSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FlowSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly flowRuntime: FlowRuntimeService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, FLOW_SCHEDULER_TICK_MS);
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
      const resumed = await this.flowRuntime.processDue(now);
      if (resumed > 0) {
        this.logger.log(`Flow tick: ${resumed} run(s) resumed`);
      }
    } catch (error) {
      this.logger.error(`Flow tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.ticking = false;
    }
  }
}
