/**
 * Open now — chip only when a hours value already exists on the venue row.
 * If hours are missing, omit. Never invent or scrape hours.
 */

import type { Venue } from './types.js'

export const OPEN_NOW_LABEL = 'Open now'
export const OPEN_NOW_TZ = 'America/Los_Angeles'

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

export function venueHasHours(venue: Pick<Venue, 'hours'> | null | undefined): boolean {
  const hours = venue?.hours
  if (!hours || typeof hours !== 'object') return false
  return Object.values(hours).some((value) => typeof value === 'string' && value.trim().length > 0)
}

function minutesFromMidnight(raw: string): number | null {
  const match = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i)
  if (!match) return null
  let hour = Number(match[1])
  const minute = Number(match[2] ?? '0')
  const mer = match[3].toUpperCase()
  if (!Number.isFinite(hour) || hour < 1 || hour > 12 || minute > 59) return null
  if (mer === 'AM') hour = hour === 12 ? 0 : hour
  else hour = hour === 12 ? 12 : hour + 12
  return hour * 60 + minute
}

const DAY = 24 * 60

/**
 * Every range in a day's value, e.g. "12:00 AM - 2:00 AM, 7:00 AM - 11:59 PM".
 * Compare the length with the comma count to notice segments that did not parse.
 */
function parseDayRanges(value: string): { open: number; close: number }[] {
  return value.split(',').flatMap((part) => {
    const ends = part.trim().split(/\s*[-–]\s*/)
    if (ends.length !== 2) return []
    const open = minutesFromMidnight(ends[0])
    let close = minutesFromMidnight(ends[1])
    if (open === null || close === null) return []
    // "11 AM - 11 AM" is a listing typo. Only midnight to midnight means all day.
    if (open === close && open !== 0) return []
    // Catalogs write midnight as 11:59 PM. Treat it as the end of the day so
    // it joins up with a range that continues after midnight.
    if (close === DAY - 1) close = DAY
    return [{ open, close: close <= open ? close + DAY : close }]
  })
}

type ParsedDayRange = Readonly<{ open: number; close: number }>
type ParsedDayEntry = Readonly<{ ranges: readonly ParsedDayRange[]; complete: boolean }>

const MAX_PARSED_DAY_CACHE_SIZE = 1024
const parsedDayCache = new Map<string, ParsedDayEntry>()

function getParsedDay(raw: string): ParsedDayEntry {
  const key = raw.trim()
  const cached = parsedDayCache.get(key)
  if (cached) return cached
  const ranges: ParsedDayRange[] = parseDayRanges(key)
  const complete = ranges.length === key.split(',').length || /^closed$/i.test(key)
  const entry: ParsedDayEntry = { ranges, complete }
  if (parsedDayCache.size >= MAX_PARSED_DAY_CACHE_SIZE) {
    const oldestKey = parsedDayCache.keys().next().value
    if (oldestKey !== undefined) parsedDayCache.delete(oldestKey)
  }
  parsedDayCache.set(key, entry)
  return entry
}

const marketClockFormatters = new Map<string, Intl.DateTimeFormat>()

function getMarketClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = marketClockFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'long',
      hour: 'numeric',
      minute: '2-digit',
      hour12: false,
    })
    marketClockFormatters.set(timeZone, formatter)
  }
  return formatter
}

export type MarketClock = { weekday: (typeof WEEKDAYS)[number]; minutes: number }

export function marketClock(now: Date, timeZone: string): MarketClock {
  const parts = getMarketClockFormatter(timeZone).formatToParts(now)
  const weekdayRaw = (parts.find((part) => part.type === 'weekday')?.value ?? '').toLowerCase()
  const weekday = WEEKDAYS.find((day) => day === weekdayRaw) ?? 'sunday'
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return { weekday, minutes: (hour % 24) * 60 + minute }
}

export type OpenStatus =
  | { state: 'unknown' }
  | { state: 'open'; closesIn: number; label: string }
  | { state: 'later'; opensIn: number; label: string }
  | { state: 'closed'; label: string }

function clockLabel(minutes: number): string {
  const inDay = ((minutes % DAY) + DAY) % DAY
  if (inDay === 0) return 'midnight'
  const hour = Math.floor(inDay / 60)
  const minute = inDay % 60
  return `${hour % 12 || 12}${minute ? ':' + String(minute).padStart(2, '0') : ''} ${hour < 12 ? 'AM' : 'PM'}`
}

/**
 * Listed hours turned into tonight's answer, in minutes from now.
 * Listings without parseable hours stay unknown. "later" covers openings
 * before 4 AM tonight, so tomorrow's brunch does not read as tonight.
 */
export function openStatus(
  venue: Pick<Venue, 'hours'> | null | undefined,
  now: Date = new Date(),
  timeZone = OPEN_NOW_TZ,
  precomputedClock?: MarketClock,
): OpenStatus {
  if (!venueHasHours(venue)) return { state: 'unknown' }
  const { weekday, minutes } = precomputedClock ?? marketClock(now, timeZone)
  const today = WEEKDAYS.indexOf(weekday)
  const spans: { open: number; close: number }[] = []
  let parsed = false
  let unparsed = false
  // Last night's close, then a full week so continuous opening is proven, not assumed.
  for (let offset = -1; offset <= 7; offset += 1) {
    const value = venue?.hours?.[WEEKDAYS[(today + offset + 7) % 7]]?.trim() ?? ''
    if (!value) continue
    const { ranges, complete } = getParsedDay(value)
    if (complete) parsed = true
    else if (offset <= 0) unparsed = true
    for (const { open, close } of ranges) {
      spans.push({ open: open + offset * DAY, close: close + offset * DAY })
    }
  }
  spans.sort((a, b) => a.open - b.open)
  const joined: typeof spans = []
  for (const span of spans) {
    const last = joined[joined.length - 1]
    if (last && span.open <= last.close) last.close = Math.max(last.close, span.close)
    else joined.push({ ...span })
  }
  const current = joined.find((span) => span.open <= minutes && minutes < span.close)
  if (current) {
    const closesIn = current.close - minutes
    const allDay = closesIn >= 7 * DAY
    // Midnight belongs to the evening it ends, so step back a minute.
    const closingDay = WEEKDAYS[(today + Math.floor((current.close - 1) / DAY)) % 7]
    const day = closesIn > DAY ? closingDay[0].toUpperCase() + closingDay.slice(1) + ' ' : ''
    return {
      state: 'open',
      closesIn,
      label: allDay ? 'Open 24 hours' : `Open until ${day}${clockLabel(current.close)}`,
    }
  }
  if (unparsed) return { state: 'unknown' }
  // Before 4 AM "tonight" is still last night.
  const tonightEnds = minutes < 4 * 60 ? 4 * 60 : DAY + 4 * 60
  const next = joined.find((span) => span.open > minutes && span.open < tonightEnds)
  if (next) return { state: 'later', opensIn: next.open - minutes, label: `Opens at ${clockLabel(next.open)}` }
  if (
    !parsed &&
    !Object.values(venue?.hours ?? {}).some((v) => {
      const trimmed = typeof v === 'string' ? v.trim() : ''
      return trimmed.length > 0 && getParsedDay(trimmed).ranges.length > 0
    })
  ) {
    return { state: 'unknown' }
  }
  return { state: 'closed', label: 'Closed tonight' }
}

/** True only when today’s hours exist and parse as currently open. Never guess. */
export function isOpenNow(
  venue: Pick<Venue, 'hours'> | null | undefined,
  now: Date = new Date(),
  timeZone = OPEN_NOW_TZ,
): boolean {
  return openStatus(venue, now, timeZone).state === 'open'
}

/** Chip label, or null when hours are missing / closed / unparseable. */
export function openNowChip(
  venue: Pick<Venue, 'hours'> | null | undefined,
  now: Date = new Date(),
): string | null {
  return isOpenNow(venue, now) ? OPEN_NOW_LABEL : null
}
