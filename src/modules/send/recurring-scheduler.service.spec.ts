import { RecurringSchedulerService } from './recurring-scheduler.service';
import { RecurringSchedule } from './entities/recurring-schedule.entity';

function schedule(overrides: Partial<RecurringSchedule> = {}): RecurringSchedule {
  return {
    id: 'rec-1',
    name: 'promo',
    ownerId: 'user-a',
    payload: { sessionIds: ['s1'] },
    ...overrides,
  } as RecurringSchedule;
}

describe('RecurringSchedulerService', () => {
  let recurring: { findDue: jest.Mock; markRun: jest.Mock; markManualRun: jest.Mock };
  let unified: { executePayload: jest.Mock };
  let scheduler: RecurringSchedulerService;

  beforeEach(() => {
    recurring = {
      findDue: jest.fn().mockResolvedValue([]),
      markRun: jest.fn().mockResolvedValue(undefined),
      markManualRun: jest.fn().mockResolvedValue(undefined),
    };
    unified = { executePayload: jest.fn().mockResolvedValue(['batch_1']) };
    scheduler = new RecurringSchedulerService(recurring as never, unified as never);
  });

  it('tick runs every due schedule as its owner and marks the run', async () => {
    const due = schedule();
    recurring.findDue.mockResolvedValue([due]);
    const now = new Date('2026-12-05T02:00:00.000Z');

    await scheduler.tick(now);

    expect(unified.executePayload).toHaveBeenCalledWith(due.payload, {
      ownerId: 'user-a',
      isAdmin: false,
      allowedSessions: null,
    });
    expect(recurring.markRun).toHaveBeenCalledWith(due, ['batch_1'], now);
  });

  it('a failing run still advances the schedule (recorded with no batches)', async () => {
    const due = schedule();
    recurring.findDue.mockResolvedValue([due]);
    unified.executePayload.mockRejectedValue(new Error('session gone'));
    const now = new Date();

    await scheduler.tick(now);

    expect(recurring.markRun).toHaveBeenCalledWith(due, [], now);
  });

  it('manual run-now records without advancing the cadence and surfaces failures', async () => {
    const due = schedule();
    const now = new Date();
    const batchIds = await scheduler.runSchedule(due, now, true);
    expect(batchIds).toEqual(['batch_1']);
    expect(recurring.markManualRun).toHaveBeenCalledWith(due, ['batch_1'], now);
    expect(recurring.markRun).not.toHaveBeenCalled();

    unified.executePayload.mockRejectedValue(new Error('boom'));
    await expect(scheduler.runSchedule(due, now, true)).rejects.toThrow('boom');
  });

  it('manual run-now executes with the caller actor when one is passed (scoped keys stay scoped)', async () => {
    const due = schedule();
    const caller = { ownerId: 'user-a', isAdmin: false, allowedSessions: ['s1'] };
    await scheduler.runSchedule(due, new Date(), true, caller);
    expect(unified.executePayload).toHaveBeenCalledWith(due.payload, caller);
  });

  it('overlapping ticks do not double-run', async () => {
    let release!: (v: RecurringSchedule[]) => void;
    recurring.findDue.mockImplementation(
      () =>
        new Promise<RecurringSchedule[]>(resolve => {
          release = resolve;
        }),
    );
    const first = scheduler.tick();
    const second = scheduler.tick();
    release([]);
    await Promise.all([first, second]);
    expect(recurring.findDue).toHaveBeenCalledTimes(1);
  });

  it('bootstrap arms an unref’d interval and destroy clears it', () => {
    jest.useFakeTimers();
    try {
      scheduler.onApplicationBootstrap();
      expect(jest.getTimerCount()).toBe(1);
      scheduler.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
