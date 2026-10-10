import { SessionBatchQueue, pickGapMs } from './session-batch-queue';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => (resolve = r));
  return { promise, resolve };
}

function make(opts: { shuttingDown?: () => boolean } = {}) {
  const slept: number[] = [];
  const queue = new SessionBatchQueue({
    isShuttingDown: opts.shuttingDown ?? (() => false),
    defaultGapMs: () => 100,
    sleep: ms => {
      slept.push(ms);
      return Promise.resolve();
    },
  });
  return { queue, slept };
}

describe('SessionBatchQueue', () => {
  it('menjalankan job di session yang sama berurutan', async () => {
    const { queue } = make();
    const order: string[] = [];
    const gate = deferred();
    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', async () => {
      order.push('a:start');
      await gate.promise;
      order.push('a:end');
    });
    const p2 = queue.enqueue('s1', () => {
      order.push('b:start');
      return Promise.resolve();
    });
    await flush();
    expect(order).toEqual(['a:start']);
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(order).toEqual(['a:start', 'a:end', 'b:start']);
  });

  it('session berbeda tetap paralel', async () => {
    const { queue } = make();
    const order: string[] = [];
    const gate = deferred();
    queue.tryReserve('s1', 5);
    queue.tryReserve('s2', 5);
    const p1 = queue.enqueue('s1', async () => {
      order.push('s1:start');
      await gate.promise;
    });
    const p2 = queue.enqueue('s2', () => {
      order.push('s2:start');
      return Promise.resolve();
    });
    await flush();
    expect(order).toEqual(['s1:start', 's2:start']);
    gate.resolve();
    await Promise.all([p1, p2]);
  });

  it('job yang gagal tidak memutus rantai', async () => {
    const { queue } = make();
    const ran: string[] = [];
    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', () => Promise.reject(new Error('boom')));
    const p2 = queue.enqueue('s1', () => {
      ran.push('b');
      return Promise.resolve();
    });
    await expect(p1).rejects.toThrow('boom');
    await p2;
    expect(ran).toEqual(['b']);
    expect(queue.depth('s1')).toBe(0);
  });

  it('jeda hanya dipakai kalau batch harus menunggu batch lain', async () => {
    const { queue, slept } = make();
    queue.tryReserve('s1', 5);
    await queue.enqueue('s1', () => Promise.resolve());
    expect(slept).toEqual([]); // batch tunggal: tanpa jeda

    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', () => Promise.resolve());
    const p2 = queue.enqueue('s1', () => Promise.resolve(), { gapMs: 250 });
    await Promise.all([p1, p2]);
    expect(slept).toEqual([250]); // hanya batch kedua yang menunggu
  });

  it('jeda dipakai dari default kalau gapMs tidak diisi', async () => {
    const { queue, slept } = make();
    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', () => Promise.resolve());
    const p2 = queue.enqueue('s1', () => Promise.resolve());
    await Promise.all([p1, p2]);
    expect(slept).toEqual([100]);
  });

  it('jeda dilewati kalau batch di-cancel saat antre', async () => {
    const { queue, slept } = make();
    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', () => Promise.resolve());
    const p2 = queue.enqueue('s1', () => Promise.resolve(), { skipGap: () => true });
    await Promise.all([p1, p2]);
    expect(slept).toEqual([]);
  });

  it('jeda dilewati saat shutdown', async () => {
    let down = false;
    const { queue, slept } = make({ shuttingDown: () => down });
    const gate = deferred();
    queue.tryReserve('s1', 5);
    queue.tryReserve('s1', 5);
    const p1 = queue.enqueue('s1', async () => {
      await gate.promise;
    });
    const p2 = queue.enqueue('s1', () => Promise.resolve());
    down = true;
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(slept).toEqual([]);
  });

  it('tryReserve menolak kalau antrian penuh dan release mengembalikan tempat', () => {
    const { queue } = make();
    expect(queue.tryReserve('s1', 2)).toBe(true);
    expect(queue.tryReserve('s1', 2)).toBe(true);
    expect(queue.tryReserve('s1', 2)).toBe(false);
    queue.release('s1');
    expect(queue.tryReserve('s1', 2)).toBe(true);
    expect(queue.tryReserve('s2', 2)).toBe(true); // session lain tidak terpengaruh
  });

  it('max <= 0 berarti tanpa batas', () => {
    const { queue } = make();
    for (let i = 0; i < 100; i++) expect(queue.tryReserve('s1', 0)).toBe(true);
  });
});

describe('pickGapMs', () => {
  it('berada di dalam rentang', () => {
    expect(pickGapMs({ minMs: 1000, maxMs: 3000 }, () => 0)).toBe(1000);
    expect(pickGapMs({ minMs: 1000, maxMs: 3000 }, () => 1)).toBe(3000);
    expect(pickGapMs({ minMs: 1000, maxMs: 3000 }, () => 0.5)).toBe(2000);
  });

  it('min = max = 0 menghasilkan 0', () => {
    expect(pickGapMs({ minMs: 0, maxMs: 0 })).toBe(0);
  });
});
