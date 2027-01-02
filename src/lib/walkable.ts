import type { Venue } from './types';

/** Straight-line miles that a ten-minute walk usually covers on a street grid. */
export const WALKABLE_MILES = 0.4;
const MILES_PER_DEGREE = 69.1;
const cache = new WeakMap<readonly Venue[], Map<string, number>>();

/** How many other listings sit within a ten-minute walk. Cached per catalog array. */
export function walkableCounts(venues: readonly Venue[]): Map<string, number> {
  const known = cache.get(venues);
  if (known) return known;
  const counts = new Map<string, number>();
  // Sweep by latitude so each venue is compared only with its own band.
  const sorted = [...venues].sort((a, b) => a.location.lat - b.location.lat);
  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i].location;
    const lngScale = MILES_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180);
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j].location;
      const dy = (b.lat - a.lat) * MILES_PER_DEGREE;
      if (dy > WALKABLE_MILES) break;
      const dx = (b.lng - a.lng) * lngScale;
      if (dx * dx + dy * dy > WALKABLE_MILES * WALKABLE_MILES) continue;
      counts.set(sorted[i].id, (counts.get(sorted[i].id) ?? 0) + 1);
      counts.set(sorted[j].id, (counts.get(sorted[j].id) ?? 0) + 1);
    }
  }
  cache.set(venues, counts);
  return counts;
}
