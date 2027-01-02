import type { PickRow } from './discovery';
import { calculateDistance } from './pulse-engine';

/** Streets are longer than straight lines; 3 mph is an ordinary walking pace. */
const DETOUR = 1.25;
const WALK_MPH = 3;
const MAX_LEG_MILES = 0.6;
const MIN_SEEDS = 20;

type Point = { lat: number; lng: number };

export function milesBetween(a: Point, b: Point): number {
  return calculateDistance(a.lat, a.lng, b.lat, b.lng);
}

export function legLabel(a: Point, b: Point): string {
  const miles = milesBetween(a, b);
  if (miles > 1.5) return `About ${miles.toFixed(1)} mi away`;
  return `About ${Math.max(1, Math.round(((miles * DETOUR) / WALK_MPH) * 60))} min walk`;
}

const minutesLeft = (row: PickRow) =>
  row.hours.state === 'open' ? row.hours.closesIn : Number.POSITIVE_INFINITY;

/** Listed as shut, or shutting within the hour, with nobody reporting from inside. */
function isDeadEnd(row: PickRow): boolean {
  if (row.info.score != null) return false;
  if (row.hours.state === 'closed') return true;
  if (row.hours.state === 'later') return row.hours.opensIn > 60;
  return row.hours.state === 'open' && row.hours.closesIn < 60;
}

/**
 * Suggest a short crawl from ranked rows: open places first, each stop walkable
 * from the others, mixing venue types where the ranking allows. When nothing
 * clusters, the best-ranked places are returned rather than nothing.
 */
export function planNight(rows: readonly PickRow[], stops = 3): PickRow[] {
  const usable = rows.filter(row => !isDeadEnd(row));
  if (!usable.length) return [];
  let best: PickRow[] = [];
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const [index, seed] of usable.entries()) {
    // Past the top rows, keep looking only until some complete crawl exists.
    if (index >= MIN_SEEDS && best.length >= stops) break;
    const crawl = [seed];
    let value = seed.rank;
    while (crawl.length < stops) {
      let next: PickRow | undefined;
      let nextValue = Number.NEGATIVE_INFINITY;
      for (const row of usable) {
        if (crawl.some(c => c.v.id === row.v.id || c.v.name === row.v.name)) continue;
        const farthest = Math.max(...crawl.map(c => milesBetween(c.v.location, row.v.location)));
        if (farthest > MAX_LEG_MILES) continue;
        const repeat = crawl.some(c => c.v.category === row.v.category) ? 5 : 0;
        const score = row.rank - farthest * 10 - repeat;
        if (score > nextValue) {
          next = row;
          nextValue = score;
        }
      }
      if (!next) break;
      crawl.push(next);
      value += nextValue;
    }
    // A complete crawl beats a stronger single stop with nothing around it.
    value += crawl.length * 100;
    if (value > bestValue) {
      best = crawl;
      bestValue = value;
    }
  }
  // A walkable pair stays a pair. Only a lone stop is padded with ranked places.
  if (best.length === 1) best = usable.slice(0, stops);
  // Visit whichever closes first, first. Unlisted hours go last.
  return best.sort((a, b) => minutesLeft(a) - minutesLeft(b));
}

/** One walking route through every stop, in order. */
export function routeHref(stops: readonly Point[]): string {
  const at = (p: Point) => `${p.lat},${p.lng}`;
  const params = new URLSearchParams({
    api: '1',
    travelmode: 'walking',
    origin: at(stops[0]),
    destination: at(stops[stops.length - 1]),
  });
  if (stops.length > 2) params.set('waypoints', stops.slice(1, -1).map(at).join('|'));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
