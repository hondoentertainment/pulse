/**
 * Tonight digest at 8pm local.
 * Followed venues that went live → in-app note; else honest “quiet — be first”.
 * Web Push only if VAPID exists (cron). Client reminder is local-safe.
 */

import type { Pulse, Venue } from './types.js'
import {
  DEFAULT_MARKET_TIME_ZONE,
  localDateKey,
  localHour,
  resolveMarketTimeZone,
} from './market-timezone.js'

export { localDateKey, localHour }

export const TONIGHT_DIGEST_HOUR = 20
export const TONIGHT_DIGEST_TZ = DEFAULT_MARKET_TIME_ZONE
export const TONIGHT_DIGEST_STORAGE_KEY = 'pulse_tonight_digest_v1'
export const TONIGHT_DIGEST_QUIET = 'Quiet — be first'
export const TONIGHT_DIGEST_LIVE_PREFIX = 'Live tonight'

export interface TonightDigestVenue {
  id: string
  name: string
}

export interface TonightDigestResult {
  kind: 'live' | 'quiet'
  title: string
  body: string
  venues: TonightDigestVenue[]
  localDateKey: string
}

export function isTonightDigestHour(now: Date = new Date(), timeZone = TONIGHT_DIGEST_TZ): boolean {
  return localHour(now, timeZone) === TONIGHT_DIGEST_HOUR
}

export function listFollowedVenuesThatWentLive(
  venues: readonly Venue[],
  pulses: readonly Pulse[],
  followedVenueIds: readonly string[],
  nowMs: number = Date.now(),
  windowMs = 6 * 60 * 60 * 1000,
): TonightDigestVenue[] {
  const followed = new Set(followedVenueIds)
  if (followed.size === 0) return []
  const liveIds = new Set<string>()
  for (const pulse of pulses) {
    if (!followed.has(pulse.venueId)) continue
    const created = Date.parse(pulse.createdAt)
    if (!Number.isFinite(created)) continue
    if (nowMs - created > windowMs || created > nowMs) continue
    liveIds.add(pulse.venueId)
  }
  return venues
    .filter((venue) => liveIds.has(venue.id))
    .map((venue) => ({ id: venue.id, name: venue.name }))
}

export function buildTonightDigest(input: {
  venues: readonly Venue[]
  pulses: readonly Pulse[]
  followedVenueIds: readonly string[]
  now?: Date
  timeZone?: string
}): TonightDigestResult {
  const now = input.now ?? new Date()
  const followedSet = new Set(input.followedVenueIds)
  const followedVenues = input.venues.filter((venue) => followedSet.has(venue.id))
  const timeZone = input.timeZone ?? resolveMarketTimeZone(
    { venues: followedVenues.length > 0 ? followedVenues : input.venues },
    TONIGHT_DIGEST_TZ,
  )
  const live = listFollowedVenuesThatWentLive(
    input.venues,
    input.pulses,
    input.followedVenueIds,
    now.getTime(),
  )
  const key = localDateKey(now, timeZone)
  if (live.length > 0) {
    const names = live.map((venue) => venue.name).join(', ')
    return {
      kind: 'live',
      title: TONIGHT_DIGEST_LIVE_PREFIX,
      body: names,
      venues: live,
      localDateKey: key,
    }
  }
  return {
    kind: 'quiet',
    title: TONIGHT_DIGEST_QUIET,
    body: 'No followed rooms went live. Be first — we never invent a crowd.',
    venues: [],
    localDateKey: key,
  }
}

export function shouldShowTonightDigest(input: {
  now?: Date
  lastShownDateKey?: string | null
  timeZone?: string
}): boolean {
  const now = input.now ?? new Date()
  const zone = input.timeZone ?? TONIGHT_DIGEST_TZ
  if (!isTonightDigestHour(now, zone)) return false
  return input.lastShownDateKey !== localDateKey(now, zone)
}
