/**
 * Smooth weighted round-robin distribution of send targets across sessions (Fonnte's
 * multi-device send): targets keep their relative order inside each session's slice, and
 * weights steer the share (2:1 sends roughly twice as many through the heavier session)
 * without clumping all of one session's messages at the front.
 */
export function distributeTargets<T>(
  targets: T[],
  sessionIds: string[],
  weights?: Record<string, number>,
): Map<string, T[]> {
  const slices = new Map<string, T[]>(sessionIds.map(id => [id, []]));
  if (sessionIds.length === 0 || targets.length === 0) return slices;

  const weightOf = (id: string): number => {
    const w = weights?.[id];
    return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1;
  };
  const totalWeight = sessionIds.reduce((sum, id) => sum + weightOf(id), 0);
  const current = new Map<string, number>(sessionIds.map(id => [id, 0]));

  for (const target of targets) {
    let picked = sessionIds[0];
    let best = Number.NEGATIVE_INFINITY;
    for (const id of sessionIds) {
      const next = (current.get(id) ?? 0) + weightOf(id);
      current.set(id, next);
      if (next > best) {
        best = next;
        picked = id;
      }
    }
    current.set(picked, (current.get(picked) ?? 0) - totalWeight);
    slices.get(picked)?.push(target);
  }
  return slices;
}
