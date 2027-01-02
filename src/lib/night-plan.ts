import { isAdultVenue, needsShow, type PickRow } from './discovery'
import { openStatus, type OpenStatus } from './open-now'
import { calculateDistance } from './pulse-engine'

/** Streets are longer than straight lines; 3 mph is an ordinary walking pace. */
const DETOUR = 1.25
const WALK_MPH = 3
const RIDE_MPH = 20
const MAX_WALK_MILES = 1.5
const MAX_LEG_MILES = 0.6
const MIN_SEEDS = 20
/** Minutes at each stop, and the least worth walking over for. */
const STAY = 75
const MIN_STAY = 45
/** A live report outranks the listing now, but says little about later stops. */
export const REPORT_HOLDS = 60
/** How far into the night the last suggested stop can reasonably start. */
const LAST_START = 210
const MINUTE = 60000

type Point = { lat: number; lng: number }

export function milesBetween(a: Point, b: Point): number {
  return calculateDistance(a.lat, a.lng, b.lat, b.lng)
}

export function legLabel(a: Point, b: Point): string {
  const miles = milesBetween(a, b)
  if (miles > MAX_WALK_MILES) return `About ${miles.toFixed(1)} mi away`
  return `About ${travelMinutes(a, b)} min walk`
}

/** Walking time, or a rough ride at city speeds plus ten minutes to get one. */
function travelMinutes(a: Point, b: Point): number {
  const miles = milesBetween(a, b)
  const hours = (miles * DETOUR) / (miles > MAX_WALK_MILES ? RIDE_MPH : WALK_MPH)
  return Math.max(1, Math.round(hours * 60)) + (miles > MAX_WALK_MILES ? 10 : 0)
}

const minutesLeft = (row: PickRow) =>
  row.hours.state === 'open' || row.hours.state === 'later' ? row.hours.closesIn : Number.POSITIVE_INFINITY

/** Whether a stop is listed as open long enough, `offset` minutes into the night. */
function fits({ hours, info, lastCall }: PickRow, offset: number): boolean {
  if (info.score != null && offset < REPORT_HOLDS) return true
  if (hours.state === 'unknown') return offset + MIN_STAY <= lastCall
  if (hours.state === 'closed') return false
  return (hours.state === 'open' || hours.opensIn <= offset) && hours.closesIn >= offset + MIN_STAY
}

/** Minutes between stops as shown in the plan, rounded up to five. */
const travelSlot = (a: PickRow, b: PickRow) =>
  Math.ceil(travelMinutes(a.v.location, b.v.location) / 5) * 5

/** Could be a stop at some point tonight, either now or once it opens. */
function isReachable(row: PickRow): boolean {
  if (fits(row, 0)) return true
  const earliest = row.hours.state === 'later' ? Math.max(0, row.hours.opensIn) : 0
  return earliest <= LAST_START && fits(row, earliest)
}

/** An order in which every stop is open on arrival, earliest close first, or null. */
export function orderStops(rows: readonly PickRow[]): PickRow[] | null {
  const place = (left: PickRow[], leaveAt: number, from?: PickRow): PickRow[] | null => {
    if (!left.length) return []
    for (const row of left) {
      const arrive = leaveAt + (from ? travelSlot(from, row) : 0)
      if (!fits(row, arrive)) continue
      const rest = place(left.filter((r) => r !== row), arrive + STAY, row)
      if (rest) return [row, ...rest]
    }
    return null
  }
  return place([...rows].sort((a, b) => minutesLeft(a) - minutesLeft(b)), 0)
}

export interface Stop {
  arrive: Date
  leave: Date
  /** Listed hours at the time of arrival, not now. */
  hours: OpenStatus
}

/** Arrival times for stops in the given order, to the nearest five minutes. */
export function scheduleNight(rows: readonly PickRow[], start: Date, timeZone: string): Stop[] {
  const step = 5 * MINUTE
  let at = Math.ceil(start.getTime() / step) * step
  return rows.map((row, i) => {
    if (i > 0) at += travelSlot(rows[i - 1], row) * MINUTE
    const arrive = new Date(at)
    at += STAY * MINUTE
    return { arrive, leave: new Date(at), hours: openStatus(row.v, arrive, timeZone) }
  })
}

/**
 * Suggest a short crawl from ranked rows: each stop open when you would reach it
 * and walkable from the others, mixing venue types where the ranking allows. When nothing
 * clusters, the best-ranked places are returned rather than nothing.
 */
export function planNight(rows: readonly PickRow[], stops = 3): PickRow[] {
  const usable = rows.filter(
    (row) =>
      !isAdultVenue(row.v) &&
      !(row.hours.state === 'unknown' && !row.shows.length && needsShow(row.v)) &&
      isReachable(row),
  )
  if (!usable.length) return []
  let best: PickRow[] = []
  let bestValue = Number.NEGATIVE_INFINITY
  for (const [index, seed] of usable.entries()) {
    // Past the top rows, keep looking only until some complete crawl exists.
    if (index >= MIN_SEEDS && best.length >= stops) break
    const crawl = [seed]
    let value = seed.rank
    while (crawl.length < stops) {
      let next: PickRow | undefined
      let nextValue = Number.NEGATIVE_INFINITY
      for (const row of usable) {
        if (crawl.some((c) => c.v.id === row.v.id || c.v.name === row.v.name)) continue
        const farthest = Math.max(...crawl.map((c) => milesBetween(c.v.location, row.v.location)))
        if (farthest > MAX_LEG_MILES) continue
        const repeat = crawl.some((c) => c.v.category === row.v.category) ? 5 : 0
        const score = row.rank - farthest * 10 - repeat
        if (score > nextValue && orderStops([...crawl, row])) {
          next = row
          nextValue = score
        }
      }
      if (!next) break
      crawl.push(next)
      value += nextValue
    }
    // A place that opens later needs somewhere to go first.
    if (!orderStops(crawl)) continue
    // A complete crawl beats a stronger single stop with nothing around it.
    value += crawl.length * 100
    if (value > bestValue) {
      best = crawl
      bestValue = value
    }
  }
  // A walkable pair stays a pair. Only a lone stop is padded with ranked places.
  if (best.length === 1) {
    for (const row of usable) {
      if (best.length >= stops) break
      if (!best.includes(row) && orderStops([...best, row])) best = [...best, row]
    }
  }
  return orderStops(best) ?? []
}

/** Every leg is short enough to walk, as the arrival times assume. */
export const isWalkable = (stops: readonly Point[]) =>
  stops.every((stop, i) => i === 0 || milesBetween(stops[i - 1], stop) <= MAX_WALK_MILES)

/** One route through every stop, in order. On foot only when every leg is walkable. */
export function routeHref(stops: readonly Point[]): string {
  const at = (p: Point) => `${p.lat},${p.lng}`
  const params = new URLSearchParams({
    api: '1',
    origin: at(stops[0]),
    destination: at(stops[stops.length - 1]),
  })
  if (isWalkable(stops)) params.set('travelmode', 'walking')
  if (stops.length > 2) params.set('waypoints', stops.slice(1, -1).map(at).join('|'))
  return `https://www.google.com/maps/dir/?${params.toString()}`
}
