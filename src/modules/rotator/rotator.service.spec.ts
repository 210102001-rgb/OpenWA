import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RotatorService } from './rotator.service';
import { RotatorPool } from './entities/rotator-pool.entity';
import { ActorContext } from '../auth/actor-context';

const actor: ActorContext = { ownerId: 'user-1', isAdmin: false, allowedSessions: null };
const admin: ActorContext = { ownerId: 'admin-1', isAdmin: true, allowedSessions: null };

function makeRepo() {
  const rows: RotatorPool[] = [];
  let seq = 0;
  return {
    rows,
    create: jest.fn((data: Partial<RotatorPool>) => ({ ...data }) as RotatorPool),
    save: jest.fn((pool: RotatorPool) => {
      if (!pool.id) pool.id = `pool-${++seq}`;
      const existing = rows.findIndex(r => r.id === pool.id);
      if (rows.some(r => r.id !== pool.id && r.ownerId === pool.ownerId && r.name === pool.name)) {
        throw new Error('UNIQUE constraint failed: rotator_pools.ownerId, rotator_pools.name');
      }
      if (existing >= 0) rows[existing] = pool;
      else rows.push(pool);
      return Promise.resolve(pool);
    }),
    find: jest.fn(({ where }: { where: { ownerId?: string } }) =>
      Promise.resolve(rows.filter(r => where.ownerId === undefined || r.ownerId === where.ownerId)),
    ),
    findOne: jest.fn(({ where }: { where: { id: string; ownerId?: string } }) =>
      Promise.resolve(
        rows.find(r => r.id === where.id && (where.ownerId === undefined || r.ownerId === where.ownerId)) ?? null,
      ),
    ),
    count: jest.fn(({ where }: { where: { id: string } }) =>
      Promise.resolve(rows.filter(r => r.id === where.id).length),
    ),
    remove: jest.fn((pool: RotatorPool) => {
      rows.splice(rows.indexOf(pool), 1);
      return Promise.resolve();
    }),
  };
}

describe('RotatorService', () => {
  it('creates a pool with normalized phones and default weights', async () => {
    const repo = makeRepo();
    const service = new RotatorService(repo as never);
    const pool = await service.create(actor, {
      name: 'CS',
      entries: [{ phone: '0812-3456-7890', weight: 2 }, { phone: '+62 813 9999 0000' }],
    });
    expect(pool.entries).toEqual([
      { phone: '6281234567890', weight: 2 },
      { phone: '6281399990000', weight: 1 },
    ]);
    expect(pool.cycleMode).toBe('full');
    expect(pool.ownerId).toBe('user-1');
  });

  it('rejects invalid phones, duplicates, and bad weights', async () => {
    const service = new RotatorService(makeRepo() as never);
    await expect(service.create(actor, { name: 'X', entries: [{ phone: 'abc' }] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.create(actor, { name: 'X', entries: [{ phone: '081234567890' }, { phone: '6281234567890' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(actor, { name: 'X', entries: [{ phone: '081234567890', weight: 0 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(actor, { name: 'X', entries: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a duplicate pool name for the same owner', async () => {
    const service = new RotatorService(makeRepo() as never);
    await service.create(actor, { name: 'CS', entries: [{ phone: '081234567890' }] });
    await expect(service.create(actor, { name: 'CS', entries: [{ phone: '081234567891' }] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('owner-scopes reads: another owner 404s, admin sees all', async () => {
    const service = new RotatorService(makeRepo() as never);
    const pool = await service.create(actor, { name: 'CS', entries: [{ phone: '081234567890' }] });
    const other: ActorContext = { ownerId: 'user-2', isAdmin: false, allowedSessions: null };
    await expect(service.findOne(other, pool.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.list(other)).resolves.toEqual([]);
    await expect(service.findOne(admin, pool.id)).resolves.toMatchObject({ id: pool.id });
  });

  it('pickNext full cycle rotates in proportion and persists the cursor', async () => {
    const repo = makeRepo();
    const service = new RotatorService(repo as never);
    const pool = await service.create(actor, {
      name: 'CS',
      entries: [
        { phone: '081200000001', weight: 2 },
        { phone: '081200000002', weight: 1 },
      ],
    });
    const picks: (string | null)[] = [];
    for (let i = 0; i < 6; i++) picks.push(await service.pickNext(pool.id));
    expect(picks).toEqual([
      '6281200000001',
      '6281200000002',
      '6281200000001',
      '6281200000001',
      '6281200000002',
      '6281200000001',
    ]);
    expect(repo.rows[0].currentWeights).toEqual([0, 0]);
  });

  it('pickNext returns null for a missing pool', async () => {
    const service = new RotatorService(makeRepo() as never);
    await expect(service.pickNext('nope')).resolves.toBeNull();
  });

  it('updating entries restarts the cycle', async () => {
    const repo = makeRepo();
    const service = new RotatorService(repo as never);
    const pool = await service.create(actor, { name: 'CS', entries: [{ phone: '081200000001' }] });
    await service.pickNext(pool.id);
    const updated = await service.update(actor, pool.id, { entries: [{ phone: '081200000009' }] });
    expect(updated.currentWeights).toEqual([]);
    expect(updated.entries[0].phone).toBe('6281200000009');
  });
});
