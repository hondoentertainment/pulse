/**
 * The night someone is planning for, kept in the URL as `at=2027-01-08T20`.
 *
 * The date is the evening, and hours run past 24, so 1 AM on Friday night is
 * `2027-01-08T25` and everyone opening a shared link sees the same night.
 */

const HOUR = 3600000
const DAY = 24 * HOUR
/** A night runs until 4 AM, the same cut-off the opening hours use. */
export const NIGHT_ENDS = 4
const FIRST_HOUR = 11
const LAST_HOUR = 25
const EVENING = 20
const NIGHTS = 7

export interface PlannedNight {
  /** URL value. */
  at: string
  /** Evening date, YYYY-MM-DD. */
  date: string
  hour: number
  start: Date
}

function wallClock(instant: number, timeZone: string): number {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(instant)
      .map((p) => [p.type, Number(p.value)]),
  )
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second)
}

/** A wall-clock time in a city as an instant, including across clock changes. */
function instantOf(date: string, hour: number, timeZone: string): Date {
  const wall = Date.parse(date + 'T00:00:00Z') + hour * HOUR
  let instant = wall
  for (let i = 0; i < 2; i += 1) instant += wall - wallClock(instant, timeZone)
  return new Date(instant)
}

/** The evening `now` belongs to. Before 4 AM that is still the day before. */
function eveningOf(now: Date, timeZone: string): string {
  return new Date(wallClock(now.getTime(), timeZone) - NIGHT_ENDS * HOUR).toISOString().slice(0, 10)
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)

/**
 * Read a planned night from the URL. A malformed value is null. A night that is
 * over is 'passed', so an old link says so instead of showing stale times.
 */
export function readNight(at: string | null, now: Date, timeZone: string): PlannedNight | 'passed' | null {
  const match = at?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})$/)
  if (!at || !match) return null
  const [, date] = match
  const hour = Number(match[2])
  const day = new Date(date + 'T00:00:00Z')
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null
  if (hour < FIRST_HOUR || hour > LAST_HOUR) return null
  const tonight = eveningOf(now, timeZone)
  if (date < tonight) return 'passed'
  if (date > addDays(tonight, 60)) return null
  return { at, date, hour, start: instantOf(date, hour, timeZone) }
}

export function hourLabel(hour: number): string {
  const h = hour % 24
  if (h === 0) return 'Midnight'
  if (h === 12) return 'Noon'
  return `${h % 12} ${h < 12 ? 'AM' : 'PM'}`
}

function hoursLeft(date: string, now: Date, timeZone: string): number[] {
  return Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => FIRST_HOUR + i).filter(
    (hour) => instantOf(date, hour, timeZone).getTime() > now.getTime(),
  )
}

export function atFor(date: string, hour: number): string {
  return `${date}T${hour}`
}

/** The chosen hour if that night still has it, otherwise 8 PM, otherwise what is left. */
export function defaultAt(date: string, now: Date, timeZone: string, hour = EVENING): string | null {
  const left = hoursLeft(date, now, timeZone)
  if (!left.length) return null
  return atFor(date, left.find((h) => h >= hour) ?? left[left.length - 1])
}

export function nightLabel(date: string, now: Date, timeZone: string, style: 'short' | 'long' = 'short'): string {
  const tonight = eveningOf(now, timeZone)
  if (date === tonight) return 'Tonight'
  const day = new Date(date + 'T12:00:00Z')
  if (style === 'long') return day.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' })
  if (date === addDays(tonight, 1)) return 'Tomorrow'
  return day.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/** Nights to offer: tonight while it has hours left, then the following days. */
export function nightOptions(now: Date, timeZone: string, chosen?: PlannedNight | null) {
  const tonight = eveningOf(now, timeZone)
  const dates = Array.from({ length: NIGHTS }, (_, i) => addDays(tonight, i)).filter(
    (date) => hoursLeft(date, now, timeZone).length,
  )
  if (chosen && !dates.includes(chosen.date)) dates.push(chosen.date)
  return dates.sort().map((date) => ({ date, label: nightLabel(date, now, timeZone) }))
}

export function hourOptions(night: PlannedNight, now: Date, timeZone: string) {
  const hours = hoursLeft(night.date, now, timeZone)
  if (!hours.includes(night.hour)) hours.unshift(night.hour)
  return hours.sort((a, b) => a - b).map((hour) => ({ at: atFor(night.date, hour), label: hourLabel(hour) }))
}

/** Before 5 PM, "plan my night" means this evening rather than this minute. */
export function eveningAhead(now: Date, timeZone: string): PlannedNight | null {
  const hour = new Date(wallClock(now.getTime(), timeZone)).getUTCHours()
  if (hour < NIGHT_ENDS || hour >= 17) return null
  const night = readNight(atFor(eveningOf(now, timeZone), EVENING), now, timeZone)
  return night === 'passed' ? null : night
}
