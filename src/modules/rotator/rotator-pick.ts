import type { RotatorEntry } from './entities/rotator-pool.entity';

/**
 * Pure rotator pick logic (Fonnte "Rotator" with Rotation Cycle Full/Partial).
 *
 * Full cycle uses the smooth weighted round-robin algorithm (nginx): each step adds every
 * entry's weight to its running total, picks the largest total, then subtracts the sum of
 * all weights from the winner. Over sum(weights) picks every entry is served exactly
 * `weight` times, evenly spread — no burst of the heavy entry at the cycle start.
 */

/** One smooth-WRR step. Returns the picked index and the next running weights. */
export function pickFullCycle(
  entries: RotatorEntry[],
  currentWeights: number[],
): { index: number; nextWeights: number[] } {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  const nextWeights = entries.map((entry, i) => (currentWeights[i] ?? 0) + entry.weight);
  let index = 0;
  for (let i = 1; i < nextWeights.length; i++) {
    if (nextWeights[i] > nextWeights[index]) index = i;
  }
  nextWeights[index] -= total;
  return { index, nextWeights };
}

/**
 * One weighted-random pick (partial cycle). `random` is injectable for tests; expected in
 * [0, 1). Entries with larger weights occupy proportionally more of the unit interval.
 */
export function pickPartialCycle(entries: RotatorEntry[], random: () => number = Math.random): number {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let cursor = random() * total;
  for (let i = 0; i < entries.length; i++) {
    cursor -= entries[i].weight;
    if (cursor < 0) return i;
  }
  return entries.length - 1;
}
