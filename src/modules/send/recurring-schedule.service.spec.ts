import { DataSource } from 'typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { RecurringScheduleService } from './recurring-schedule.service';
import { RecurringSchedule } from './entities/recurring-schedule.entity';
import { RecurringSpecDto } from './dto/send.dto';
import { ActorContext } from '../auth/actor-context';

const ownerA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const ownerB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };

const payload = { sessionIds: ['s1'], targetSource: 'input', message: { source: 'input', text: 'hi' } };

function spec(overrides: Partial<RecurringSpecDto> = {}): RecurringSpecDto {
  return { name: 'promo-harian', period: 'daily', timeOfDay: '09:00', ...overrides };
}

describe('RecurringScheduleService', () => {
  let dataSource: DataSource;
  let service: RecurringScheduleService;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [RecurringSchedule],
      synchronize: true,
    });
    await dataSource.initialize();
    service = new RecurringScheduleService(dataSource.getRepository(RecurringSchedule));
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.getRepository(RecurringSchedule).clear();
  });

  it('creates a schedule with nextRunAt computed and payload schedule/recurring stripped', async () => {
    const created = await service.create(ownerA, spec(), {
      ...payload,
      recurring: { name: 'nested' },
      schedule: { at: '2026-12-06T01:00:00.000Z' },
    });
    expect(created.enabled).toBe(true);
    expect(created.nextRunAt).toBeInstanceOf(Date);
    expect(created.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    expect(created.timezone).toBe('Asia/Jakarta');
    expect(created.payload).toEqual(payload);
    expect(created.lastBatchIds).toEqual([]);
  });

  it('weekly schedules store sorted unique days', async () => {
    const created = await service.create(ownerA, spec({ period: 'weekly', daysOfWeek: [3, 1, 3] }), payload);
    expect(created.daysOfWeek).toEqual([1, 3]);
  });

  it('rejects invalid specs with precise 400s', async () => {
    await expect(service.create(ownerA, spec({ timezone: 'Mars/Olympus' }), payload)).rejects.toThrow(
      /Invalid timezone/,
    );
    await expect(service.create(ownerA, spec({ period: 'weekly', daysOfWeek: [] }), payload)).rejects.toThrow(
      /daysOfWeek/,
    );
    await expect(service.create(ownerA, spec({ period: 'weekly', daysOfWeek: [7] }), payload)).rejects.toThrow(
      /daysOfWeek/,
    );
    await expect(service.create(ownerA, spec({ period: 'monthly' }), payload)).rejects.toThrow(/dayOfMonth/);
    await expect(
      service.create(ownerA, spec({ fromDate: '2027-01-02', toDate: '2027-01-01' }), payload),
    ).rejects.toThrow(/fromDate/);
    await expect(service.create(ownerA, spec({ toDate: '2020-01-01' }), payload)).rejects.toThrow(
      /no occurrence in the future/,
    );
  });

  it('a duplicate name per owner conflicts', async () => {
    await service.create(ownerA, spec(), payload);
    await expect(service.create(ownerA, spec(), payload)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.create(ownerB, spec(), payload)).resolves.toBeDefined();
  });

  it('scopes per owner (404 on a miss)', async () => {
    const created = await service.create(ownerA, spec(), payload);
    await expect(service.findOne(ownerB, created.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.list(ownerB)).length).toBe(0);
  });

  it('disable clears nextRunAt; re-enable recomputes it', async () => {
    const created = await service.create(ownerA, spec(), payload);
    const disabled = await service.update(ownerA, created.id, { enabled: false });
    expect(disabled.enabled).toBe(false);
    expect(disabled.nextRunAt).toBeNull();

    const enabled = await service.update(ownerA, created.id, { enabled: true });
    expect(enabled.enabled).toBe(true);
    expect(enabled.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
  });

  it('findDue returns only enabled schedules past their next run', async () => {
    const created = await service.create(ownerA, spec(), payload);
    const repo = dataSource.getRepository(RecurringSchedule);
    await repo.update(created.id, { nextRunAt: new Date(Date.now() - 1000) });
    expect((await service.findDue(new Date())).map(s => s.id)).toEqual([created.id]);

    await service.update(ownerA, created.id, { enabled: false });
    expect(await service.findDue(new Date())).toEqual([]);
  });

  it('markRun advances nextRunAt and records the run; exhaustion disables the schedule', async () => {
    const created = await service.create(ownerA, spec({ toDate: '2999-01-01' }), payload);
    const now = new Date();
    await service.markRun(created, ['batch_1'], now);
    const after = await service.findOne(ownerA, created.id);
    expect(after.lastBatchIds).toEqual(['batch_1']);
    expect(after.lastRunAt?.getTime()).toBe(now.getTime());
    expect(after.nextRunAt?.getTime()).toBeGreaterThan(now.getTime());
    expect(after.enabled).toBe(true);

    // A schedule whose toDate has passed disables itself on its next markRun.
    const repo = dataSource.getRepository(RecurringSchedule);
    await repo.update(created.id, { toDate: '2020-01-01' });
    const stale = await service.findOne(ownerA, created.id);
    await service.markRun(stale, [], now);
    const exhausted = await service.findOne(ownerA, created.id);
    expect(exhausted.enabled).toBe(false);
    expect(exhausted.nextRunAt).toBeNull();
  });

  it('markManualRun records the run without shifting nextRunAt', async () => {
    const created = await service.create(ownerA, spec(), payload);
    const before = created.nextRunAt?.getTime();
    await service.markManualRun(created, ['batch_x'], new Date());
    const after = await service.findOne(ownerA, created.id);
    expect(after.lastBatchIds).toEqual(['batch_x']);
    expect(after.nextRunAt?.getTime()).toBe(before);
  });
});
