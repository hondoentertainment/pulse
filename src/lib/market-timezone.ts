/**
 * Shared IANA market timezone resolver and Intl.DateTimeFormat clock helpers
 * backed by the 50 U.S. markets in `src/lib/us-cities.ts`.
 *
 * Uses built-in `Intl.DateTimeFormat` only (zero external timezone libraries).
 */

import { US_CITIES } from './us-cities.js'

export const DEFAULT_MARKET_TIME_ZONE = 'America/Los_Angeles'

export const MARKET_WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

export type MarketWeekday = (typeof MARKET_WEEKDAYS)[number]

export const ALL_MARKET_TIME_ZONES: readonly string[] = [
  ...new Set(US_CITIES.map((city) => city.timeZone)),
]

export interface MarketLocationLike {
  lat?: number | null
  lng?: number | null
}

export interface MarketVenueLike {
  city?: string | null
  state?: string | null
  timeZone?: string | null
  location?: MarketLocationLike | null
}

export interface MarketClock {
  dateKey: string
  weekday: MarketWeekday
  weekdayIndex: number
  weekdayName: string
  hour: number
  minute: number
  minutes: number
}

const CITY_LOOKUP = new Map<string, string>()

for (const entry of US_CITIES) {
  CITY_LOOKUP.set(entry.key.toLowerCase(), entry.timeZone)
  CITY_LOOKUP.set(entry.city.toLowerCase(), entry.timeZone)
  CITY_LOOKUP.set(`${entry.city.toLowerCase()}, ${entry.state.toLowerCase()}`, entry.timeZone)
  CITY_LOOKUP.set(`${entry.city.toLowerCase()},${entry.state.toLowerCase()}`, entry.timeZone)
  CITY_LOOKUP.set(entry.city.toLowerCase().replace(/[^a-z0-9]+/g, ''), entry.timeZone)
}

const CITY_ALIASES: Record<string, string> = {
  nyc: 'America/New_York',
  'new york city': 'America/New_York',
  manhattan: 'America/New_York',
  brooklyn: 'America/New_York',
  queens: 'America/New_York',
  bronx: 'America/New_York',
  la: 'America/Los_Angeles',
  sf: 'America/Los_Angeles',
  'san fran': 'America/Los_Angeles',
  dc: 'America/New_York',
  'd.c.': 'America/New_York',
  'washington dc': 'America/New_York',
  'washington d.c.': 'America/New_York',
  'washington, dc': 'America/New_York',
  'washington, d.c.': 'America/New_York',
  pdx: 'America/Los_Angeles',
  sea: 'America/Los_Angeles',
  phx: 'America/Phoenix',
  chi: 'America/Chicago',
  atx: 'America/Chicago',
  dfw: 'America/Chicago',
  atl: 'America/New_York',
  mia: 'America/New_York',
  bos: 'America/New_York',
  den: 'America/Denver',
  vegas: 'America/Los_Angeles',
  'st paul': 'America/Chicago',
  'saint paul': 'America/Chicago',
}

for (const [alias, tz] of Object.entries(CITY_ALIASES)) {
  if (!CITY_LOOKUP.has(alias)) {
    CITY_LOOKUP.set(alias, tz)
  }
}

const VALID_TZ_CACHE = new Map<string, boolean>()

function isValidTimeZone(timeZone: string): boolean {
  const cached = VALID_TZ_CACHE.get(timeZone)
  if (cached !== undefined) return cached
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    VALID_TZ_CACHE.set(timeZone, true)
    return true
  } catch {
    VALID_TZ_CACHE.set(timeZone, false)
    return false
  }
}

export function normalizeTimeZone(
  timeZone: string | null | undefined,
  fallback: string = DEFAULT_MARKET_TIME_ZONE,
): string {
  const trimmed = timeZone?.trim()
  if (trimmed && isValidTimeZone(trimmed)) return trimmed
  return isValidTimeZone(fallback) ? fallback : DEFAULT_MARKET_TIME_ZONE
}

/**
 * Resolve a city key or city name (e.g. "new-york", "New York", "New York, NY", "Washington DC")
 * to its IANA timezone from `US_CITIES`. Returns null when unrecognized.
 */
export function resolveCityTimeZone(cityOrKey: string | null | undefined): string | null {
  const raw = cityOrKey?.trim().toLowerCase()
  if (!raw) return null
  const direct = CITY_LOOKUP.get(raw)
  if (direct) return direct

  // Strip trailing ", ST" or ", state" suffix
  const commaIdx = raw.indexOf(',')
  if (commaIdx > 0) {
    const beforeComma = raw.slice(0, commaIdx).trim()
    const stripped = CITY_LOOKUP.get(beforeComma)
    if (stripped) return stripped
  }

  // Try slug and compact alphanumeric forms
  const slug = raw.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug) {
    const bySlug = CITY_LOOKUP.get(slug)
    if (bySlug) return bySlug
  }
  const compact = raw.replace(/[^a-z0-9]+/g, '')
  if (compact) {
    const byCompact = CITY_LOOKUP.get(compact)
    if (byCompact) return byCompact
  }

  return null
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Resolve coordinates to the nearest U.S. market timezone in `US_CITIES`.
 * Returns null for missing, non-finite, or (0, 0) placeholder coordinates.
 */
export function resolveNearestCityTimeZone(
  location: MarketLocationLike | null | undefined,
): string | null {
  const lat = location?.lat
  const lng = location?.lng
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat === 0 && lng === 0) return null

  let nearestTz: string | null = null
  let minDistance = Number.POSITIVE_INFINITY
  for (const city of US_CITIES) {
    const dist = haversineKm(lat, lng, city.lat, city.lng)
    if (dist < minDistance) {
      minDistance = dist
      nearestTz = city.timeZone
    }
  }
  return nearestTz
}

/**
 * Resolve a venue to an IANA timezone string by explicit timeZone, city name/key,
 * or nearest city coordinates. Falls back safely without throwing.
 */
export function resolveVenueTimeZone(
  venue: MarketVenueLike | null | undefined,
  fallback: string = DEFAULT_MARKET_TIME_ZONE,
): string {
  if (venue?.timeZone?.trim() && isValidTimeZone(venue.timeZone.trim())) {
    return venue.timeZone.trim()
  }
  const byCity = resolveCityTimeZone(venue?.city)
  if (byCity) return byCity
  const byLocation = resolveNearestCityTimeZone(venue?.location)
  if (byLocation) return byLocation
  return normalizeTimeZone(fallback)
}

/**
 * Resolve a market timezone from explicit timeZone, cityKey/city, coordinates,
 * or a list of venues (using the most common resolved venue timezone).
 */
export function resolveMarketTimeZone(
  input: {
    timeZone?: string | null
    cityKey?: string | null
    city?: string | null
    location?: MarketLocationLike | null
    venues?: readonly (MarketVenueLike | null | undefined)[]
  } | null | undefined,
  fallback: string = DEFAULT_MARKET_TIME_ZONE,
): string {
  if (input?.timeZone?.trim() && isValidTimeZone(input.timeZone.trim())) {
    return input.timeZone.trim()
  }
  const byCityKey = resolveCityTimeZone(input?.cityKey)
  if (byCityKey) return byCityKey
  const byCity = resolveCityTimeZone(input?.city)
  if (byCity) return byCity
  const byLocation = resolveNearestCityTimeZone(input?.location)
  if (byLocation) return byLocation

  if (input?.venues && input.venues.length > 0) {
    const counts = new Map<string, number>()
    for (const venue of input.venues) {
      if (!venue) continue
      const tz =
        (venue.timeZone?.trim() && isValidTimeZone(venue.timeZone.trim()) ? venue.timeZone.trim() : null) ??
        resolveCityTimeZone(venue.city) ??
        resolveNearestCityTimeZone(venue.location)
      if (!tz) continue
      counts.set(tz, (counts.get(tz) ?? 0) + 1)
    }
    let bestTz: string | null = null
    let bestCount = 0
    for (const [tz, count] of counts) {
      if (count > bestCount) {
        bestTz = tz
        bestCount = count
      }
    }
    if (bestTz) return bestTz
  }

  return normalizeTimeZone(fallback)
}

const DATE_KEY_FORMATTERS = new Map<string, Intl.DateTimeFormat>()
const HOUR_FORMATTERS = new Map<string, Intl.DateTimeFormat>()
const WEEKDAY_FORMATTERS = new Map<string, Intl.DateTimeFormat>()
const CLOCK_FORMATTERS = new Map<string, Intl.DateTimeFormat>()

function getDateKeyFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = DATE_KEY_FORMATTERS.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    DATE_KEY_FORMATTERS.set(timeZone, formatter)
  }
  return formatter
}

function getHourFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = HOUR_FORMATTERS.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hourCycle: 'h23',
    })
    HOUR_FORMATTERS.set(timeZone, formatter)
  }
  return formatter
}

function getWeekdayFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = WEEKDAY_FORMATTERS.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'long',
    })
    WEEKDAY_FORMATTERS.set(timeZone, formatter)
  }
  return formatter
}

function getClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = CLOCK_FORMATTERS.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'long',
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    CLOCK_FORMATTERS.set(timeZone, formatter)
  }
  return formatter
}

/** Local calendar date key (`YYYY-MM-DD`) in the given IANA timezone. */
export function localDateKey(
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): string {
  const zone = normalizeTimeZone(timeZone)
  return getDateKeyFormatter(zone).format(now)
}

/** Local 24-hour clock hour (`0..23`) in the given IANA timezone. */
export function localHour(
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): number {
  const zone = normalizeTimeZone(timeZone)
  const raw = getHourFormatter(zone).format(now)
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed % 24 : now.getUTCHours()
}

/** Local weekday name (e.g. `"Sunday"`, `"Friday"`) in the given IANA timezone. */
export function localWeekdayName(
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): string {
  const zone = normalizeTimeZone(timeZone)
  return getWeekdayFormatter(zone).format(now)
}

/** Local weekday index (`0` = Sunday .. `6` = Saturday) in the given IANA timezone. */
export function localWeekdayIndex(
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): number {
  const name = localWeekdayName(now, timeZone).toLowerCase()
  const idx = MARKET_WEEKDAYS.indexOf(name as MarketWeekday)
  return idx >= 0 ? idx : 0
}

/** Full local clock snapshot (dateKey, weekday, hour, minute, minutes-since-midnight). */
export function localClock(
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): MarketClock {
  const zone = normalizeTimeZone(timeZone)
  const parts = getClockFormatter(zone).formatToParts(now)
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970'
  const month = parts.find((part) => part.type === 'month')?.value ?? '01'
  const day = parts.find((part) => part.type === 'day')?.value ?? '01'
  const weekdayName = parts.find((part) => part.type === 'weekday')?.value ?? 'Sunday'
  const weekdayLower = weekdayName.toLowerCase()
  const weekdayIndex = Math.max(0, MARKET_WEEKDAYS.indexOf(weekdayLower as MarketWeekday))
  const weekday = MARKET_WEEKDAYS[weekdayIndex] ?? 'sunday'
  const rawHour = Number.parseInt(parts.find((part) => part.type === 'hour')?.value ?? '0', 10)
  const rawMinute = Number.parseInt(parts.find((part) => part.type === 'minute')?.value ?? '0', 10)
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 0
  const minute = Number.isFinite(rawMinute) ? rawMinute : 0

  return {
    dateKey: `${year}-${month}-${day}`,
    weekday,
    weekdayIndex,
    weekdayName,
    hour,
    minute,
    minutes: hour * 60 + minute,
  }
}
