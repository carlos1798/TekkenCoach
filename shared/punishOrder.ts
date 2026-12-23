import type { MatchupPunish, MatchupReport } from './types.js';

/**
 * Every punish of a matchup, most useful first: one per punish speed (-10, -12, -15), the best low, then the rest.
 * The Anti-X session trains the first four, and the OpenDojo drill records them in the same order.
 */
export function orderPunishes({ standing, crouching }: MatchupReport['punishMatrix']): MatchupPunish[] {
  const ordered = new Set<MatchupPunish>();
  for (const [min, max, target] of [[10, 11, 10], [12, 13, 12], [14, Infinity, 15]]) {
    const row = standing.find(m => -m.onBlock === target)
      ?? standing.find(m => -m.onBlock >= min && -m.onBlock <= max);
    if (row) ordered.add(row);
  }
  for (const row of [...crouching.slice(0, 1), ...standing, ...crouching]) ordered.add(row);
  return [...ordered];
}
