/**
 * Pulse queries + write wrappers backed by Supabase.
 *
 * Runs alongside the current mock/Spark-KV paths. Write helpers route
 * through `requireUserId` and `unwrap` so RLS failures surface as
 * AuthRequiredError / RlsDeniedError with actionable messages.
 */

import { supabase } from '@/lib/supabase'
import { requireUserId } from '@/lib/auth/require-auth'
import { fromAlive, unwrap, unwrapMaybe, type SupabaseResult } from '@/lib/auth/rls-helpers'
import type { EnergyRating, Pulse, PulseKind } from '@/lib/types'
import { sanitizeDoorChips, type DoorChip } from '@/lib/door-chips'
import { mapLiveReviewFields, validateLiveReviewCaption } from '@/lib/live-reviews'

// ── Row <-> Domain mapping ───────────────────────────────────────────────

interface PulseRow {
  id: string
  user_id: string
  venue_id: string
  crew_id: string | null
  photos: string[] | null
  video_url: string | null
  energy_rating: EnergyRating
  caption: string | null
  hashtags: string[] | null
  views: number | null
  is_pioneer: boolean | null
  credibility_weight: number | null
  reactions: Pulse['reactions'] | null
  created_at: string
  expires_at: string
  deleted_at: string | null
  kind?: string | null
  location_verified?: boolean | null
  has_body?: boolean | null
  door_chips?: string[] | null
  hidden_at?: string | null
  hidden_note?: string | null
}

function rowToPulse(row: PulseRow): Pulse {
  return {
    id: row.id,
    userId: row.user_id,
    venueId: row.venue_id,
    crewId: row.crew_id ?? undefined,
    photos: row.photos ?? [],
    video: row.video_url ?? undefined,
    energyRating: row.energy_rating,
    caption: row.caption ?? undefined,
    hashtags: row.hashtags ?? [],
    views: row.views ?? 0,
    isPioneer: row.is_pioneer ?? false,
    credibilityWeight: row.credibility_weight ?? 1.0,
    reactions: row.reactions ?? { fire: [], eyes: [], skull: [], lightning: [] },
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    isPending: false,
    uploadError: false,
    ...mapLiveReviewFields(row),
    doorChips: sanitizeDoorChips(row.door_chips),
    hiddenAt: typeof row.hidden_at === 'string' ? row.hidden_at : undefined,
    hiddenNote: typeof row.hidden_note === 'string' && row.hidden_note.trim()
      ? row.hidden_note.trim()
      : undefined,
  }
}

const SELECT_COLUMNS = `
  id, user_id, venue_id, crew_id, photos, video_url,
  energy_rating, caption, hashtags, views, is_pioneer,
  credibility_weight, reactions, created_at, expires_at, deleted_at,
  kind, location_verified, has_body, door_chips
`.trim()

const SELECT_COLUMNS_WITH_HIDE = `${SELECT_COLUMNS}, hidden_at, hidden_note`

function missingHideColumn(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false
  const message = error.message ?? ''
  return error.code === '42703'
    || error.code === 'PGRST204'
    || /hidden_at|hidden_note/i.test(message)
}

/** Hide columns are optional until the migration is applied. */
async function selectPulses(
  run: (columns: string) => Promise<SupabaseResult>,
): Promise<SupabaseResult> {
  const withHide = await run(SELECT_COLUMNS_WITH_HIDE)
  if (missingHideColumn(withHide.error)) return run(SELECT_COLUMNS)
  return withHide
}

// ── Read queries ─────────────────────────────────────────────────────────

export async function listRecentPulsesAtVenue(
  venueId: string,
  limit = 50,
): Promise<Pulse[]> {
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .eq('venue_id', venueId)
    .order('created_at', { ascending: false })
    .limit(limit))
  const rows = unwrap<PulseRow[]>(result)
  return rows.map(rowToPulse)
}

export async function listPulsesByUser(
  userId: string,
  limit = 100,
): Promise<Pulse[]> {
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit))
  const rows = unwrap<PulseRow[]>(result)
  return rows.map(rowToPulse)
}

export async function getPulse(id: string): Promise<Pulse | null> {
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .eq('id', id)
    .maybeSingle())
  const row = unwrapMaybe<PulseRow>(result)
  return row ? rowToPulse(row) : null
}

/**
 * Live pulses (not expired, not deleted). Used by venue score recompute
 * and trending surfaces.
 */
export async function listLivePulses(limit = 500): Promise<Pulse[]> {
  const now = new Date().toISOString()
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(limit))
  const rows = unwrap<PulseRow[]>(result)
  return rows.map(rowToPulse)
}

export interface PulsePage {
  items: Pulse[]
  /** Pass as `offset` for the next request; `null` when no further pages. */
  nextOffset: number | null
}

function clampPageSize(limit: number): number {
  return Math.min(200, Math.max(1, Math.floor(limit)))
}

/**
 * Live pulses with offset/limit pagination (for feeds and sync).
 */
export async function listLivePulsesPaged(
  limit = 50,
  offset = 0,
): Promise<PulsePage> {
  const now = new Date().toISOString()
  const safeLimit = clampPageSize(limit)
  const safeOffset = Math.max(0, Math.floor(offset))
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .range(safeOffset, safeOffset + safeLimit - 1))
  const rows = unwrap<PulseRow[]>(result)
  const nextOffset = rows.length === safeLimit ? safeOffset + safeLimit : null
  return { items: rows.map(rowToPulse), nextOffset }
}

/**
 * Recent pulses at a venue with offset/limit pagination.
 */
export async function listRecentPulsesAtVenuePaged(
  venueId: string,
  limit = 50,
  offset = 0,
): Promise<PulsePage> {
  const safeLimit = clampPageSize(limit)
  const safeOffset = Math.max(0, Math.floor(offset))
  const result = await selectPulses((columns) => fromAlive('pulses', columns)
    .eq('venue_id', venueId)
    .order('created_at', { ascending: false })
    .range(safeOffset, safeOffset + safeLimit - 1))
  const rows = unwrap<PulseRow[]>(result)
  const nextOffset = rows.length === safeLimit ? safeOffset + safeLimit : null
  return { items: rows.map(rowToPulse), nextOffset }
}

// ── Writes ───────────────────────────────────────────────────────────────

export interface CreatePulseInput {
  venueId: string
  energyRating: EnergyRating
  caption?: string
  photos?: string[]
  video?: string
  hashtags?: string[]
  crewId?: string
  credibilityWeight?: number
  isPioneer?: boolean
  kind?: PulseKind
  locationVerified?: boolean
  doorChips?: DoorChip[]
  lat?: number
  lng?: number
  accessToken?: string | null
}

export async function createPulse(input: CreatePulseInput): Promise<Pulse> {
  const kind: PulseKind = input.kind ?? 'review'
  if (kind === 'review') {
    const captionCheck = validateLiveReviewCaption(input.caption)
    if (!captionCheck.ok) {
      throw new Error(captionCheck.error)
    }
  }

  await requireUserId({ action: 'post a live review' })
  let accessToken = input.accessToken ?? null
  if (!accessToken && supabase.auth && typeof supabase.auth.getSession === 'function') {
    const { data } = await supabase.auth.getSession()
    accessToken = data?.session?.access_token ?? null
  }
  if (!accessToken) {
    throw new Error('Sign in required to post a live review')
  }

  const body: Record<string, unknown> = {
    venueId: input.venueId,
    energyRating: input.energyRating,
    caption: input.caption,
    photos: input.photos ?? [],
    video: input.video ?? null,
    hashtags: input.hashtags ?? [],
    crewId: input.crewId ?? null,
    kind,
    doorChips: sanitizeDoorChips(input.doorChips),
  }
  if (typeof input.lat === 'number' && Number.isFinite(input.lat) && typeof input.lng === 'number' && Number.isFinite(input.lng)) {
    body.lat = input.lat
    body.lng = input.lng
  }

  const response = await fetch('/api/pulses/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })

  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // empty body
  }

  if (!response.ok) {
    const errObj =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error: unknown }).error
        : null
    const message =
      errObj && typeof errObj === 'object' && 'message' in errObj
        ? String((errObj as { message: unknown }).message)
        : typeof errObj === 'string'
          ? errObj
          : `Failed to create pulse (${response.status})`
    throw new Error(message)
  }

  const dataEnvelope =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data?: { pulse?: PulseRow } }).data
      : (payload as { pulse?: PulseRow } | null)
  const row = dataEnvelope?.pulse
  if (!row) {
    throw new Error('Server did not return a pulse record')
  }
  return rowToPulse(row)
}

/**
 * Soft-delete a pulse. RLS ensures only the author (or admin) succeeds.
 */
export async function softDeletePulse(pulseId: string): Promise<void> {
  const userId = await requireUserId({ action: 'delete this pulse' })
  const result = await supabase
    .from('pulses')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', pulseId)
    .eq('user_id', userId)
  if (result.error) {
    throw Object.assign(new Error(result.error.message), { cause: result.error })
  }
}

export interface CreatePulseReportInput {
  pulseId: string
  reason: string
  details?: string
}

export async function createPulseReport(input: CreatePulseReportInput): Promise<void> {
  const userId = await requireUserId({ action: 'report this review' })
  const result = await supabase
    .from('pulse_reports')
    .insert({
      reporter_id: userId,
      pulse_id: input.pulseId,
      reason: input.reason,
      details: input.details ?? null,
      status: 'pending',
    })
  if (result.error) {
    throw Object.assign(new Error(result.error.message), { cause: result.error })
  }
}

export interface PulseReportRow {
  id: string
  pulse_id: string
  reporter_id: string
  reason: string
  details: string | null
  created_at: string
  status?: string | null
  reviewed_at?: string | null
}

export async function listMyPulseReports(): Promise<PulseReportRow[]> {
  const userId = await requireUserId({ action: 'view your reports' })
  const { data, error } = await supabase
    .from('pulse_reports')
    .select('id, pulse_id, reporter_id, reason, details, created_at, status, reviewed_at')
    .eq('reporter_id', userId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error || !data) return []
  return data as PulseReportRow[]
}

export async function listModerationPulseReports(): Promise<PulseReportRow[]> {
  await requireUserId({ action: 'triage reports' })
  const { data, error } = await supabase
    .from('pulse_reports')
    .select('id, pulse_id, reporter_id, reason, details, created_at, status, reviewed_at')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error || !data) return []
  return data as PulseReportRow[]
}
