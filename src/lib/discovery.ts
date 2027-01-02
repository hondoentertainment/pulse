import type { Pulse, Venue } from './types'
import type { CatalogEvent } from './events-tonight'
import { eventIsTonight } from './events-tonight'
import { calculateDistance } from './pulse-engine'
import { openStatus } from './open-now'
import { NIGHT_ENDS } from './plan-time'
import { walkableCounts } from './walkable'

export const scenes = {
  'live-music': ['Live music', /music|concert|theat[er]+|jazz|ballroom|amphitheat/i],
  'sports-bar': ['Sports', /sport|stadium|arena|watch party|game day/i],
  club: ['Dancing', /dance|nightclub|disco|salsa|swing|two.step/i],
  karaoke: ['Karaoke', /karaoke/i],
  mic: ['Open mic', /open mic|spoken word|poetry/i],
  cafe: ['Coffee', /coffee|caf[eé]/i],
  bar: ['Bars & breweries', /bar|pub|brew|tavern/i],
  restaurant: ['Dining', /restaurant|dining|dinner|brunch/i],
  lounge: ['Lounges', /lounge/i],
  rooftop: ['Rooftops', /rooftop/i],
  community: ['Community', /community|meetup|market|social|museum|festival|trivia|aquarium/i],
} as const
/** Still listed and searchable, but not something to lead a general list with. */
export const isAdultVenue = (v: Pick<Venue, 'name' | 'category'>) =>
  /\b(showgirls?|strip ?club|gentlem[ae]n['’]?s club)\b/i.test(v.name + ' ' + v.category)
/** Shut unless something is on, so without a show or listed hours it is not a stop. */
export const needsShow = (v: Pick<Venue, 'name' | 'category'>) =>
  /\b(theat(er|re)|arena|stadium|amphitheat(er|re)|coliseum|convention cent(er|re)|event cent(er|re)|concert hall|ballpark)\b/i.test(
    v.name + ' ' + v.category,
  )
export type Scene = keyof typeof scenes
export interface Taste {
  favoriteCategories: string[]
  preferredTimes: string[]
}
export function readTaste(): Taste {
  try {
    const data = JSON.parse(localStorage.getItem('pulse.taste') ?? '{}')
    if (Array.isArray(data.favoriteCategories) && Array.isArray(data.preferredTimes)) return data
  } catch {
    /* Private browsing */
  }
  return { favoriteCategories: [], preferredTimes: [] }
}

// Distinguish absence from an actual low-energy report. One vote per reporter.
export function signal(v: Venue, pulses: readonly Pulse[], now: number) {
  const valid = pulses
    .filter((p) => {
      const age = now - Date.parse(p.createdAt)
      return (
        p.venueId === v.id &&
        !p.hiddenAt &&
        !p.uploadError &&
        !p.isPending &&
        age >= 0 &&
        age < 90 * 60000 &&
        Date.parse(p.expiresAt) > now
      )
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const independent = [...new Map([...valid].reverse().map((p) => [p.userId, p])).values()]
  const verified = independent.filter((p) => p.locationVerified).length
  const weights = { dead: 0, chill: 35, buzzing: 65, electric: 100 }
  let total = 0,
    weight = 0
  for (const p of independent) {
    const w = (p.locationVerified ? 2 : 1) * (1 - (now - Date.parse(p.createdAt)) / 5400000)
    total += weights[p.energyRating] * w
    weight += w
  }
  const score = weight ? Math.round(total / weight) : null
  const label =
    score === null
      ? 'Unknown'
      : score >= 83
        ? 'Electric'
        : score >= 50
          ? 'Buzzing'
          : score >= 18
            ? 'Chill'
            : 'Quiet'
  const minutes = valid.length ? Math.floor((now - Date.parse(valid[0].createdAt)) / 60000) : null
  const spread = independent.map((p) => weights[p.energyRating])
  const conflicting = Math.max(...spread) - Math.min(...spread) > 50
  const confidence =
    minutes === null
      ? 'None'
      : minutes >= 45 || conflicting
        ? 'Low'
        : verified >= 3 && minutes < 15
          ? 'High'
          : independent.length >= 2 && verified
            ? 'Medium'
            : 'Low'
  const live = v.liveSummary
  const age = now - Date.parse(live?.lastReportAt ?? '')
  const door = live && live.reportCount > 0 && age >= 0 && age < 30 * 60000 ? live : null
  const trend =
    independent.length < 2 || v.scoreVelocity == null
      ? null
      : v.scoreVelocity > 1.2
        ? 'Rising'
        : v.scoreVelocity < -1.2
          ? 'Falling'
          : 'Steady'
  return {
    score,
    label,
    minutes,
    verified,
    confidence,
    trend,
    count: independent.length,
    wait: door?.waitTime ?? null,
    cover: door?.coverCharge ?? null,
    doorAge: door ? Math.floor(age / 60000) : null,
    crowd: door && (door.hasCrowdMeasurement ?? door.crowdLevel > 0) ? door.crowdLevel : null,
  }
}

export function clock(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now)
  const h = Number(parts.find((p) => p.type === 'hour')?.value)
  const day = parts.find((p) => p.type === 'weekday')?.value ?? ''
  return {
    h,
    weekend: ['Fri', 'Sat'].includes(day),
    slot:
      h >= 21 || h < 2
        ? 'nightlife'
        : h >= 19
          ? 'dinner'
          : h >= 16
            ? 'happy-hour'
            : ['Sat', 'Sun'].includes(day) && h >= 10 && h < 14
              ? 'weekend-brunch'
              : '',
  }
}

export function rankCity(
  venues: Venue[],
  pulses: Pulse[],
  events: CatalogEvent[],
  now: Date,
  timeZone: string,
  taste: Taste,
  saved: string[],
  origin?: { lat: number; lng: number } | null,
  /** `now` is a night being planned, so today's reports say nothing about it. */
  planned = false,
) {
  const local = clock(now, timeZone)
  // After midnight a planned night still belongs to the evening it began.
  const evening = planned ? new Date(now.getTime() - NIGHT_ENDS * 3600000) : now
  const tonight = events.filter((e) => eventIsTonight(e, evening, timeZone))
  // Minutes until 2 AM, the last time worth guessing that an unlisted place is open.
  const lastCall = [2, 3].includes(local.h) ? 0 : ((26 - local.h) % 24) * 60 - now.getUTCMinutes()
  const nearbyCounts = walkableCounts(venues)
  const byVenue = new Map<string, Pulse[]>()
  for (const p of planned ? [] : pulses) {
    const group = byVenue.get(p.venueId) ?? []
    group.push(p)
    byVenue.set(p.venueId, group)
  }
  return venues
    .map((v) => {
      const info = signal(
        planned ? { ...v, liveSummary: undefined } : v,
        byVenue.get(v.id) ?? [],
        now.getTime(),
      )
      const shows = tonight.filter((e) => e.venueId === v.id)
      const tags = (Object.keys(scenes) as Scene[]).filter((k) =>
        scenes[k][1].test([v.category, v.name, ...shows.map((s) => s.title)].join(' ')),
      )
      const match = tags.find((t) => taste.favoriteCategories.includes(t))
      const distance = origin
        ? calculateDistance(origin.lat, origin.lng, v.location.lat, v.location.lng)
        : null
      // A transparent time/category prior, never counted as evidence or occupancy.
      const peak = tags.includes('cafe')
        ? local.h >= 7 && local.h < 14
        : tags.includes('restaurant')
          ? [12, 13, 18, 19, 20].includes(local.h)
          : tags.includes('club')
            ? local.h >= 22 || local.h < 2
            : local.h >= 18 && local.h < 23
      const soon = shows.some(
        (e) => e.startsAt && Math.abs(Date.parse(e.startsAt) - now.getTime()) <= 3600000,
      )
      const prediction = soon
        ? 'Show starts within an hour'
        : peak && local.weekend
          ? 'Weekend peak hours'
          : peak
            ? 'Peak hours'
            : 'Off peak'
      const hours = openStatus(v, now, timeZone)
      const nearby = nearbyCounts.get(v.id) ?? 0
      // With no fresh report, listed hours and walkable company decide the order.
      // A fresh report is stronger evidence than a listing, so it cancels "closed".
      const openRank =
        hours.state === 'open'
          ? hours.closesIn >= 120
            ? 14
            : hours.closesIn >= 60
              ? 8
              : 0
          : hours.state === 'later'
            ? hours.opensIn <= 120
              ? 6
              : 0
            : hours.state === 'closed' && info.score == null
              ? -40
              : 0
      const rank =
        openRank +
        Math.min(8, Math.log2(1 + nearby) * 1.5) +
        (/\d/.test(v.location.address) ? 2 : 0) +
        (v.website || v.phone ? 3 : 0) +
        (match ? 60 : 0) +
        (saved.includes(v.id) ? 20 : 0) -
        (isAdultVenue(v) ? 30 : 0) +
        (shows.length ? 12 : 0) +
        (peak ? (taste.preferredTimes.includes(local.slot) ? 16 : 6) : 0) +
        (info.score == null
          ? 0
          : (info.score >= 50 ? 22 : 8) + info.score * (info.confidence === 'Low' ? 0.08 : 0.22)) +
        (distance == null ? 0 : Math.max(0, 10 - distance * 2))
      return { v, info, shows, tags, match, distance, prediction, hours, nearby, lastCall, rank }
    })
    .sort((a, b) => b.rank - a.rank || a.v.name.localeCompare(b.v.name))
}
export type PickRow = ReturnType<typeof rankCity>[number]
