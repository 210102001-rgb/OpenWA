import { distributeTargets } from './distribute-targets';

describe('distributeTargets', () => {
  it('splits evenly across two sessions, preserving order within each slice', () => {
    const targets = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const slices = distributeTargets(targets, ['s1', 's2']);
    expect(slices.get('s1')).toEqual([0, 2, 4, 6, 8]);
    expect(slices.get('s2')).toEqual([1, 3, 5, 7, 9]);
  });

  it('honours weights 2:1 (smooth, not clumped)', () => {
    const targets = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const slices = distributeTargets(targets, ['heavy', 'light'], { heavy: 2, light: 1 });
    expect(slices.get('heavy')).toHaveLength(6);
    expect(slices.get('light')).toHaveLength(3);
    // Smooth round-robin interleaves instead of sending the heavy slice first.
    expect(slices.get('light')?.[0]).toBeLessThan(3);
  });

  it('a single session receives everything', () => {
    const slices = distributeTargets(['a', 'b', 'c'], ['only']);
    expect(slices.get('only')).toEqual(['a', 'b', 'c']);
  });

  it('more sessions than targets leaves empty slices (still present in the map)', () => {
    const slices = distributeTargets(['a', 'b'], ['s1', 's2', 's3']);
    expect([...slices.values()].flat()).toEqual(['a', 'b']);
    expect(slices.get('s3')).toEqual([]);
  });

  it('invalid weights fall back to 1', () => {
    const slices = distributeTargets([0, 1, 2, 3], ['s1', 's2'], { s1: 0, s2: Number.NaN });
    expect(slices.get('s1')).toEqual([0, 2]);
    expect(slices.get('s2')).toEqual([1, 3]);
  });

  it('weights for unknown sessions are ignored', () => {
    const slices = distributeTargets([0, 1], ['s1', 's2'], { ghost: 99 });
    expect(slices.get('s1')).toEqual([0]);
    expect(slices.get('s2')).toEqual([1]);
  });

  it('no targets or no sessions yields empty slices', () => {
    expect(distributeTargets([], ['s1']).get('s1')).toEqual([]);
    expect(distributeTargets(['a'], []).size).toBe(0);
  });
});
