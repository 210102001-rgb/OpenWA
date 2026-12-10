import { BatchSchedulerService } from './batch-scheduler.service';
import { BulkMessageService } from './bulk-message.service';

describe('BatchSchedulerService', () => {
  const makeService = (startDue: jest.Mock): BatchSchedulerService =>
    new BatchSchedulerService({
      startDueScheduledBatches: startDue,
      resumePendingBatches: jest.fn().mockResolvedValue(0),
    } as unknown as BulkMessageService);

  it('tick asks the bulk service to start due batches', async () => {
    const startDue = jest.fn().mockResolvedValue(2);
    const scheduler = makeService(startDue);
    const now = new Date('2026-12-05T02:00:00.000Z');

    await scheduler.tick(now);

    expect(startDue).toHaveBeenCalledWith(now);
  });

  it('a tick still running blocks the next one (no overlap)', async () => {
    let release!: (n: number) => void;
    const startDue = jest.fn().mockImplementation(
      () =>
        new Promise<number>(resolve => {
          release = resolve;
        }),
    );
    const scheduler = makeService(startDue);

    const first = scheduler.tick();
    const second = scheduler.tick(); // must no-op while the first is in flight
    release(0);
    await Promise.all([first, second]);

    expect(startDue).toHaveBeenCalledTimes(1);
  });

  it('a failing tick is swallowed and the next tick still runs', async () => {
    const startDue = jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(1);
    const scheduler = makeService(startDue);

    await expect(scheduler.tick()).resolves.toBeUndefined();
    await scheduler.tick();
    expect(startDue).toHaveBeenCalledTimes(2);
  });

  it('bootstrap arms an unref’d interval and destroy clears it', () => {
    jest.useFakeTimers();
    try {
      const startDue = jest.fn().mockResolvedValue(0);
      const scheduler = makeService(startDue);
      scheduler.onApplicationBootstrap();
      expect(jest.getTimerCount()).toBe(1);
      scheduler.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
