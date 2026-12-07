import { pickFullCycle, pickPartialCycle } from './rotator-pick';
import type { RotatorEntry } from './entities/rotator-pool.entity';

const entries = (weights: number[]): RotatorEntry[] =>
  weights.map((weight, i) => ({ phone: `628120000000${i}`, weight }));

describe('pickFullCycle (smooth weighted round-robin)', () => {
  it('serves exact proportions over one cycle', () => {
    const pool = entries([3, 2, 1]);
    let weights: number[] = [];
    const counts = [0, 0, 0];
    for (let i = 0; i < 6; i++) {
      const pick = pickFullCycle(pool, weights);
      weights = pick.nextWeights;
      counts[pick.index]++;
    }
    expect(counts).toEqual([3, 2, 1]);
    expect(weights).toEqual([0, 0, 0]);
  });

  it('spreads the heavy entry instead of bursting it first', () => {
    const pool = entries([3, 1]);
    let weights: number[] = [];
    const order: number[] = [];
    for (let i = 0; i < 4; i++) {
      const pick = pickFullCycle(pool, weights);
      weights = pick.nextWeights;
      order.push(pick.index);
    }
    // nginx smooth WRR for 3:1 → 0,0,1,0 (the single light pick lands mid-cycle).
    expect(order).toEqual([0, 0, 1, 0]);
  });

  it('rotates evenly for equal weights', () => {
    const pool = entries([1, 1, 1]);
    let weights: number[] = [];
    const order: number[] = [];
    for (let i = 0; i < 6; i++) {
      const pick = pickFullCycle(pool, weights);
      weights = pick.nextWeights;
      order.push(pick.index);
    }
    expect(order).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it('continues from persisted weights mid-cycle', () => {
    const pool = entries([2, 1]);
    const first = pickFullCycle(pool, []);
    const second = pickFullCycle(pool, first.nextWeights);
    const third = pickFullCycle(pool, second.nextWeights);
    expect([first.index, second.index, third.index]).toEqual([0, 1, 0]);
  });

  it('tolerates a stale weights array shorter than the entries', () => {
    const pool = entries([1, 1]);
    expect(pickFullCycle(pool, []).index).toBe(0);
    expect(pickFullCycle(pool, [5]).index).toBe(0);
  });
});

describe('pickPartialCycle (weighted random)', () => {
  it('maps the unit interval proportionally to weights', () => {
    const pool = entries([1, 3]);
    expect(pickPartialCycle(pool, () => 0)).toBe(0);
    expect(pickPartialCycle(pool, () => 0.24)).toBe(0);
    expect(pickPartialCycle(pool, () => 0.25)).toBe(1);
    expect(pickPartialCycle(pool, () => 0.999)).toBe(1);
  });

  it('distribution roughly follows weights over many draws', () => {
    const pool = entries([1, 3]);
    const counts = [0, 0];
    for (let i = 0; i < 4000; i++) counts[pickPartialCycle(pool)]++;
    expect(counts[1]).toBeGreaterThan(counts[0] * 2);
    expect(counts[1]).toBeLessThan(counts[0] * 4.5);
  });
});
