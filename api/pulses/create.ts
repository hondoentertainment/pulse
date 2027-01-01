/**
 * POST /api/pulses/create
 *
 * Authenticated pulse-creation endpoint. Runs the caption through server-side
 * moderation, verifies caller identity and rate limits (5/10min/user + 2min
 * per-venue cooldown), computes authoritative `location_verified`,
 * `credibility_weight`, and `is_pioneer` on the server, and persists the pulse
 * via `createAdminClient()` so direct authenticated writes cannot spoof
 * verification or credibility fields.
 *
 * Distinct from the legacy `api/pulses.ts` (offline replay storage). All
 * clients should POST to this endpoint for the hardened path.
 */

import { randomUUID } from 'node:crypto'
import {
  handlePreflight,
  methodNotAllowed,
  ok,
  fail,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { requireAuth } from '../_lib/auth.js'
import { consume } from '../_lib/rate-limit.js'
import { asString, asEnum, isPlainObject } from '../_lib/validate.js'
import { checkContent } from '../_lib/moderation.js'
import { createAdminClient, createUserClient } from '../_lib/supabase-server.js'
import { resolvePostedLocationVerified } from '../_lib/location-proof.js'
import { notifyLivePulse } from '../_lib/web-push-live.js'

type EnergyRating = 'dead' | 'chill' | 'buzzing' | 'electric'
const ENERGY_RATINGS = ['dead', 'chill', 'buzzing', 'electric'] as const
const PULSE_KINDS = ['pulse', 'review'] as const
type PulseKind = (typeof PULSE_KINDS)[number]
const DOOR_CHIP_VALUES = ['line', 'cover', 'energy'] as const
type DoorChip = (typeof DOOR_CHIP_VALUES)[number]

const LIVE_REVIEW_CAPTION_MIN = 1
const LIVE_REVIEW_CAPTION_MAX = 280
const VENUE_COOLDOWN_MS = 2 * 60 * 1000

type PulseCreateBody = {
  venueId: string
  energyRating: EnergyRating
  caption?: string
  photos?: string[]
  video?: string | null
  hashtags?: string[]
  crewId?: string | null
  kind?: PulseKind
  locationVerified?: boolean
  doorChips?: DoorChip[]
  lat?: number
  lng?: number
}

const PULSE_TTL_MS = 90 * 60 * 1000

const sanitizeDoorChips = (raw: unknown): DoorChip[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<DoorChip>()
  for (const item of raw) {
    if (item === 'line' || item === 'cover' || item === 'energy') {
      seen.add(item)
    }
  }
  return DOOR_CHIP_VALUES.filter((chip) => seen.has(chip))
}

const computeServerCredibilityWeight = (
  profileCreatedAt: string | null | undefined,
  priorPulses: Array<{ reactions?: unknown }> | null | undefined,
  nowMs: number,
): number => {
  let score = 1.0
  if (typeof profileCreatedAt === 'string') {
    const createdMs = new Date(profileCreatedAt).getTime()
    if (Number.isFinite(createdMs)) {
      const accountAgeDays = Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60 * 24))
      if (accountAgeDays < 1) {
        score = 0.5
      } else if (accountAgeDays < 7) {
        score = 0.7
      } else if (accountAgeDays < 30) {
        score = 0.9
      }
    }
  }

  const pulsesList = Array.isArray(priorPulses) ? priorPulses : []
  const totalPulses = pulsesList.length
  if (totalPulses >= 50) {
    score += 0.3
  } else if (totalPulses >= 20) {
    score += 0.2
  } else if (totalPulses >= 10) {
    score += 0.1
  }

  const totalReactions = pulsesList.reduce((acc, row) => {
    const r = row?.reactions as Record<string, unknown> | null | undefined
    if (!r || typeof r !== 'object') return acc
    const count = (key: string) => (Array.isArray(r[key]) ? r[key].length : 0)
    return acc + count('fire') + count('lightning') + count('eyes') + count('skull')
  }, 0)
  const avgEngagement = totalReactions / Math.max(totalPulses, 1)
  if (avgEngagement >= 10) {
    score += 0.2
  } else if (avgEngagement >= 5) {
    score += 0.1
  }

  return Math.round(Math.min(2.0, score) * 100) / 100
}

const sanitizeStringArray = (
  value: unknown,
  max: number,
  maxItemLength: number,
): string[] => {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    if (item.length === 0 || item.length > maxItemLength) continue
    out.push(item)
    if (out.length >= max) break
  }
  return out
}

const validateBody = (
  body: Record<string, unknown>,
): { ok: true; value: PulseCreateBody } | { ok: false; error: string } => {
  const venueId = asString(body.venueId, 1, 128)
  if (!venueId) return { ok: false, error: 'venueId must be a non-empty string (max 128)' }

  const energyRating = asEnum(body.energyRating, ENERGY_RATINGS) as EnergyRating | null
  if (!energyRating) {
    return { ok: false, error: `energyRating must be one of: ${ENERGY_RATINGS.join(', ')}` }
  }

  const kind = (asEnum(body.kind, PULSE_KINDS) as PulseKind | null) ?? 'review'

  let caption: string | undefined
  if (body.caption !== undefined && body.caption !== null) {
    if (typeof body.caption !== 'string' || body.caption.length > 500) {
      return { ok: false, error: 'caption must be a string up to 500 characters' }
    }
    caption = body.caption.trim()
  }

  if (kind === 'review') {
    if (!caption || caption.length < LIVE_REVIEW_CAPTION_MIN) {
      return { ok: false, error: 'caption is required for a live review' }
    }
    if (caption.length > LIVE_REVIEW_CAPTION_MAX) {
      return { ok: false, error: `caption must be ${LIVE_REVIEW_CAPTION_MAX} characters or fewer for a live review` }
    }
  }

  const locationVerified = body.locationVerified === true
  const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : undefined
  const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : undefined

  let crewId: string | null | undefined
  if (body.crewId !== undefined && body.crewId !== null) {
    const r = asString(body.crewId, 1, 128)
    if (!r) return { ok: false, error: 'crewId must be a non-empty string (max 128)' }
    crewId = r
  }

  let video: string | null | undefined
  if (body.video !== undefined && body.video !== null) {
    const r = asString(body.video, 1, 2048)
    if (!r) return { ok: false, error: 'video must be a non-empty string (max 2048)' }
    video = r
  }

  return {
    ok: true,
    value: {
      venueId,
      energyRating,
      caption,
      photos: sanitizeStringArray(body.photos, 6, 2048),
      video: video ?? null,
      hashtags: sanitizeStringArray(body.hashtags, 10, 64),
      crewId: crewId ?? null,
      kind,
      locationVerified,
      doorChips: sanitizeDoorChips(body.doorChips),
      lat,
      lng,
    },
  }
}

export default async function handler(
  req: RequestLike,
  res: ResponseLike,
): Promise<void> {
  if (handlePreflight(req, res)) return

  if (req.method !== 'POST') {
    methodNotAllowed(res, ['POST'])
    return
  }

  const auth = requireAuth(req)
  if (!auth.ok) {
    fail(res, auth.status, auth.code, auth.message)
    return
  }

  const rl = await consume(auth.context.token, 'pulse_create')
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)))
    fail(res, 429, 'rate_limited', 'Too many pulse creations', {
      retryAfterMs: rl.retryAfterMs,
      limit: rl.limit,
    })
    return
  }

  if (!isPlainObject(req.body)) {
    fail(res, 400, 'invalid_body', 'Request body must be a JSON object')
    return
  }

  const validated = validateBody(req.body)
  if (!validated.ok) {
    fail(res, 400, 'invalid_input', validated.error)
    return
  }

  const caption = validated.value.caption ?? ''
  const moderation = checkContent({ content: caption, kind: 'pulse' })
  if (!moderation.allowed) {
    fail(res, 400, 'content_rejected', 'Caption failed moderation', {
      reasons: moderation.reasons,
      severity: moderation.severity,
    })
    return
  }

  const now = new Date()
  const id = randomUUID()
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + PULSE_TTL_MS).toISOString()
  const startOfUtcDay = `${createdAt.slice(0, 10)}T00:00:00.000Z`

  const pulseRow = {
    id,
    user_id: auth.context.userId,
    venue_id: validated.value.venueId,
    crew_id: validated.value.crewId,
    photos: validated.value.photos ?? [],
    video_url: validated.value.video,
    energy_rating: validated.value.energyRating,
    caption: moderation.sanitized ?? caption,
    hashtags: validated.value.hashtags ?? [],
    views: 0,
    is_pioneer: false,
    credibility_weight: 1.0,
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    created_at: createdAt,
    expires_at: expiresAt,
    kind: validated.value.kind ?? 'review',
    location_verified: false,
    door_chips: validated.value.doorChips ?? [],
  }

  try {
    const userClient = createUserClient(auth.context.token)

    const gate = await userClient.rpc('assert_pulse_rate_limit', {
      p_user_id: auth.context.userId,
      p_venue_id: validated.value.venueId,
    })
    if (gate.error) {
      const message = gate.error.message || 'Too many pulses'
      const code = (gate.error as { code?: string }).code
      if (code === '42501' || /sign in required|jwt|unauthorized|invalid token/i.test(message)) {
        fail(res, 401, 'unauthenticated', 'Authentication required to create a pulse')
        return
      }
      fail(res, 429, 'rate_limited', message)
      return
    }

    const adminClient = createAdminClient()
    if (!adminClient) {
      fail(res, 500, 'server_misconfigured', 'Pulse persistence service is unavailable')
      return
    }

    const cooldownCutoff = new Date(now.getTime() - VENUE_COOLDOWN_MS).toISOString()
    const { data: recentAtVenue, error: cooldownError } = await adminClient
      .from('pulses')
      .select('id')
      .eq('user_id', auth.context.userId)
      .eq('venue_id', validated.value.venueId)
      .is('deleted_at', null)
      .gte('created_at', cooldownCutoff)
      .limit(1)

    if (cooldownError) {
      fail(res, 500, 'persist_failed', 'Failed to check review cooldown', {
        details: cooldownError.message,
      })
      return
    }
    if (Array.isArray(recentAtVenue) && recentAtVenue.length > 0) {
      fail(res, 429, 'venue_cooldown', 'Wait 2 minutes before another pulse at this venue')
      return
    }

    const userLocation =
      validated.value.lat !== undefined && validated.value.lng !== undefined
        ? { lat: validated.value.lat, lng: validated.value.lng }
        : null

    const [venueResult, pioneerResult, profileResult, userPulsesResult] = await Promise.all([
      adminClient
        .from('venues')
        .select('name, location_lat, location_lng')
        .eq('id', validated.value.venueId)
        .maybeSingle(),
      adminClient
        .from('pulses')
        .select('id')
        .eq('venue_id', validated.value.venueId)
        .is('deleted_at', null)
        .gte('created_at', startOfUtcDay)
        .limit(1),
      adminClient
        .from('profiles')
        .select('created_at')
        .eq('id', auth.context.userId)
        .maybeSingle(),
      adminClient
        .from('pulses')
        .select('reactions')
        .eq('user_id', auth.context.userId)
        .is('deleted_at', null)
        .limit(100),
    ])

    const venueRow = venueResult?.data as
      | { name?: string | null; location_lat?: number | null; location_lng?: number | null }
      | null
      | undefined
    const venueLocation =
      venueRow &&
      typeof venueRow.location_lat === 'number' &&
      typeof venueRow.location_lng === 'number'
        ? { lat: venueRow.location_lat, lng: venueRow.location_lng }
        : null

    const proof = resolvePostedLocationVerified({
      clientVerified: validated.value.locationVerified,
      userLocation,
      venueLocation,
    })
    pulseRow.location_verified = proof.locationVerified

    const existingToday = pioneerResult?.data
    pulseRow.is_pioneer = !Array.isArray(existingToday) || existingToday.length === 0

    const profileRow = profileResult?.data as { created_at?: string | null } | null | undefined
    const priorPulses = userPulsesResult?.data as Array<{ reactions?: unknown }> | null | undefined
    pulseRow.credibility_weight = computeServerCredibilityWeight(
      profileRow?.created_at,
      priorPulses,
      now.getTime(),
    )

    const { data, error } = await adminClient
      .from('pulses')
      .insert(pulseRow)
      .select()
      .single()

    if (error) {
      const errCode = (error as { code?: string }).code
      if (
        errCode === 'P0001' ||
        /max 5 every 10 minutes|Wait 2 minutes before another pulse/i.test(error.message || '')
      ) {
        fail(res, 429, 'rate_limited', error.message || 'Too many pulses')
        return
      }
      fail(res, 500, 'persist_failed', 'Failed to persist pulse', {
        details: error.message,
      })
      return
    }

    void notifyLivePulse({
      venueId: validated.value.venueId,
      venueName: typeof venueRow?.name === 'string' ? venueRow.name : 'Pulse',
      caption: pulseRow.caption,
      pulseId: typeof data?.id === 'string' ? data.id : id,
      authorUserId: auth.context.userId,
      energyRating: validated.value.energyRating,
      venueLocation,
    }).catch((err) => {
      console.error('[push] notify-live failed', err)
    })

    res.setHeader('X-RateLimit-Limit', String(rl.limit))
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining))
    ok(
      res,
      {
        pulse: data ?? pulseRow,
        moderation: {
          severity: moderation.severity,
          reasons: moderation.reasons,
        },
      },
      201,
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error'
    fail(res, 500, 'persist_exception', 'Supabase insert threw', {
      details: message,
    })
  }
}
