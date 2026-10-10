import { computeMessageDelay, hasDelayRange } from './batch-delay';

const base = { delayBetweenMessages: 9000, randomizeDelay: true };

describe('computeMessageDelay', () => {
  describe('dengan rentang minDelay/maxDelay', () => {
    const range = { ...base, minDelay: 30000, maxDelay: 50000 };

    it('berada di dalam rentang', () => {
      expect(computeMessageDelay(range, () => 0)).toBe(30000);
      expect(computeMessageDelay(range, () => 1)).toBe(50000);
      expect(computeMessageDelay(range, () => 0.5)).toBe(40000);
    });

    it('mengabaikan delayBetweenMessages dan randomizeDelay', () => {
      const a = computeMessageDelay({ ...range, randomizeDelay: true }, () => 0.5);
      const b = computeMessageDelay({ ...range, randomizeDelay: false, delayBetweenMessages: 1000 }, () => 0.5);
      expect(a).toBe(40000);
      expect(b).toBe(40000);
    });

    it('min = max menghasilkan nilai tetap', () => {
      expect(computeMessageDelay({ ...base, minDelay: 30000, maxDelay: 30000 }, () => 0.7)).toBe(30000);
    });

    it('seratus sampel acak selalu dalam rentang', () => {
      for (let i = 0; i < 100; i++) {
        const d = computeMessageDelay(range);
        expect(d).toBeGreaterThanOrEqual(30000);
        expect(d).toBeLessThanOrEqual(50000);
      }
    });
  });

  describe('tanpa rentang (perilaku lama tidak berubah)', () => {
    it('randomizeDelay true menambah 0-2000 ms', () => {
      expect(computeMessageDelay(base, () => 0)).toBe(9000);
      expect(computeMessageDelay(base, () => 1)).toBe(11000);
      expect(computeMessageDelay(base, () => 0.5)).toBe(10000);
    });

    it('randomizeDelay false memakai delayBetweenMessages apa adanya', () => {
      expect(computeMessageDelay({ ...base, randomizeDelay: false }, () => 0.9)).toBe(9000);
    });

    it('hanya minDelay: jatuh ke perilaku lama', () => {
      expect(computeMessageDelay({ ...base, minDelay: 30000 }, () => 0)).toBe(9000);
    });

    it('hanya maxDelay: jatuh ke perilaku lama', () => {
      expect(computeMessageDelay({ ...base, maxDelay: 50000 }, () => 0)).toBe(9000);
    });

    it('maxDelay < minDelay: jatuh ke perilaku lama', () => {
      expect(computeMessageDelay({ ...base, minDelay: 50000, maxDelay: 30000 }, () => 0)).toBe(9000);
    });
  });
});

describe('hasDelayRange', () => {
  it('true hanya untuk pasangan lengkap dan valid', () => {
    expect(hasDelayRange({ minDelay: 1, maxDelay: 2 })).toBe(true);
    expect(hasDelayRange({ minDelay: 2, maxDelay: 2 })).toBe(true);
    expect(hasDelayRange({ minDelay: 3, maxDelay: 2 })).toBe(false);
    expect(hasDelayRange({ minDelay: 1 })).toBe(false);
    expect(hasDelayRange({ maxDelay: 2 })).toBe(false);
    expect(hasDelayRange({})).toBe(false);
  });
});
