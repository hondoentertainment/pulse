/**
 * Followed-venue surge push decisions.
 * Missing VAPID keys stay an honest no-op in the sender.
 * Payloads are short enough for a phone notification mirrored to glasses.
 */

import { glanceText, type GlancePushPayload } from './glance-push.js'

export const SURGE_NOTIFY_WINDOW_MS = 2 * 60 * 60 * 1000
export const SURGE_ENERGY = 'electric'

export type SurgeSkipReason =
  | 'not_electric'
  | 'already_electric'
  | 'rate_limited'

export interface SurgeNotifyDecision {
  send: boolean
  reason: 'electric_cross' | SurgeSkipReason
}

/** True when this pulse is the first Electric in the recent window. */
export function decideVenueSurgeNotify(input: {
  energyRating?: string | null
  priorEnergies?: readonly string[]
  lastNotifiedAt?: string | null
  nowMs?: number
}): SurgeNotifyDecision {
  const energy = (input.energyRating ?? '').toLowerCase()
  if (energy !== SURGE_ENERGY) {
    return { send: false, reason: 'not_electric' }
  }
  const prior = input.priorEnergies ?? []
  if (prior.some((rating) => rating.toLowerCase() === SURGE_ENERGY)) {
    return { send: false, reason: 'already_electric' }
  }
  if (!surgeRateLimitOpen(input.lastNotifiedAt, input.nowMs ?? Date.now())) {
    return { send: false, reason: 'rate_limited' }
  }
  return { send: true, reason: 'electric_cross' }
}

export function surgeRateLimitOpen(
  lastNotifiedAt: string | null | undefined,
  nowMs: number,
  windowMs: number = SURGE_NOTIFY_WINDOW_MS,
): boolean {
  if (!lastNotifiedAt) return true
  const then = Date.parse(lastNotifiedAt)
  if (!Number.isFinite(then)) return true
  return nowMs - then >= windowMs
}

export const DEFAULT_PUSH_TIMEZONE = 'America/Los_Angeles'

export function isValidIanaTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed })
    return true
  } catch {
    return false
  }
}

export function resolvePushTimeZone(
  value: unknown,
  fallback: string = DEFAULT_PUSH_TIMEZONE,
): string {
  if (isValidIanaTimeZone(value)) return value.trim()
  return isValidIanaTimeZone(fallback) ? fallback.trim() : DEFAULT_PUSH_TIMEZONE
}

export function detectBrowserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return resolvePushTimeZone(tz, DEFAULT_PUSH_TIMEZONE)
  } catch {
    return DEFAULT_PUSH_TIMEZONE
  }
}

/**
 * Quiet hours use the subscriber's local IANA timezone (defaulting to America/Los_Angeles).
 * A window that wraps midnight (22 → 7) is quiet overnight. Equal or null bounds mean no quiet hours.
 */
export function isWithinQuietHours(input: {
  hour: number
  start: number | null
  end: number | null
}): boolean {
  const { hour, start, end } = input
  if (start == null || end == null) return false
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false
  if (start < 0 || start > 23 || end < 0 || end > 23) return false
  if (start === end) return false
  if (start < end) return hour >= start && hour < end
  return hour >= start || hour < end
}

export function localHourInTimeZone(
  now: Date,
  timeZone?: string | null,
): number {
  const resolved = resolvePushTimeZone(timeZone, DEFAULT_PUSH_TIMEZONE)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: resolved,
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  if (!Number.isInteger(hour)) return now.getUTCHours()
  return hour === 24 ? 0 : hour
}

export function seattleHour(now: Date): number {
  return localHourInTimeZone(now, DEFAULT_PUSH_TIMEZONE)
}

export function shouldDeliverSurgePush(input: {
  muted: boolean
  quietStart: number | null
  quietEnd: number | null
  hour: number
}): boolean {
  if (input.muted) return false
  return !isWithinQuietHours({
    hour: input.hour,
    start: input.quietStart,
    end: input.quietEnd,
  })
}

export const VENUE_SURGE_KIND = 'venue_surge'

export function venueSurgeNotifyPayload(input: {
  venueId: string
  venueName: string
}): GlancePushPayload {
  const name = glanceText(input.venueName, 28)
  return {
    title: glanceText(`${name} · Surging`, 40),
    body: 'Electric right now',
    url: `/venue/${input.venueId}`,
    kind: VENUE_SURGE_KIND,
    tag: `venue-surge:${input.venueId}`,
    renotify: true,
  }
}

export function parseQuietHour(value: unknown): number | null {
  const hour = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null
  return hour
}
