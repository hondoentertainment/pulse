import { overlayClaimVerified } from './data/venue-claims'
import { supabase } from './supabase'
import type { Venue, Pulse, EnergyRating, ReactionType, VenueLiveSummary } from './types'
import type { LiveReport } from './live-intelligence'
import { mapLiveReviewFields } from './live-reviews'
import { sanitizeDoorChips } from './door-chips'

type VenueLiveReportRow = {
  id: string
  venue_id: string
  user_id: string
  type: LiveReport['type']
  value: unknown
  created_at: string
}

type VenueLiveAggregateRow = {
  venue_id: string
  report_count: number | null
  wait_time: number | null
  cover_charge: number | null
  cover_charge_note: string | null
  crowd_level: number | null
  dress_code: string | null
  music_genre: string | null
  now_playing: { track?: string; artist?: string } | null
  confidence: Record<string, 'low' | 'medium' | 'high'> | null
  last_report_at: string | null
  updated_at: string
}

type LiveVenueIntelligenceRow = {
  id: string
  name: string
  location_lat: number
  location_lng: number
  location_address: string
  city: string | null
  state: string | null
  category: string | null
  pulse_score: number | null
  score_velocity: number | null
  last_pulse_at: string | null
  pre_trending: boolean | null
  pre_trending_label: string | null
  seeded: boolean | null
  verified_check_in_count: number | null
  first_real_check_in_at: string | null
  hours: Venue['hours'] | null
  phone: string | null
  website: string | null
  image_url?: string | null
  integrations: Venue['integrations'] | null
  live_summary: VenueLiveAggregateRow | null
  latest_activity_at: string | null
  neighborhood?: string | null
  inventory_source?: Venue['inventorySource'] | null
  claim_verified?: boolean | null
}

function getJoinedLiveAggregate(value: unknown): VenueLiveAggregateRow | null {
  if (Array.isArray(value)) return (value[0] as VenueLiveAggregateRow | undefined) ?? null
  return value ? value as VenueLiveAggregateRow : null
}

function mapVenueRow(row: {
  id: string
  name: string
  location_lat: number
  location_lng: number
  location_address: string
  city?: string | null
  state?: string | null
  category?: string | null
  pulse_score?: number | null
  score_velocity?: number | null
  last_pulse_at?: string | null
  pre_trending?: boolean | null
  pre_trending_label?: string | null
  seeded?: boolean | null
  verified_check_in_count?: number | null
  first_real_check_in_at?: string | null
  hours?: Venue['hours'] | null
  phone?: string | null
  website?: string | null
  image_url?: string | null
  integrations?: Venue['integrations'] | null
  latest_activity_at?: string | null
  neighborhood?: string | null
  inventory_source?: Venue['inventorySource'] | null
  claim_verified?: boolean | null
}, liveAggregate: VenueLiveAggregateRow | null): Venue {
  return {
    id: row.id,
    name: row.name,
    location: {
      lat: row.location_lat,
      lng: row.location_lng,
      address: row.location_address
    },
    city: row.city ?? undefined,
    state: row.state ?? undefined,
    neighborhood: row.neighborhood ?? undefined,
    inventorySource: row.inventory_source ?? undefined,
    claimVerified: row.claim_verified ?? false,
    category: row.category ?? undefined,
    pulseScore: row.pulse_score ?? 0,
    scoreVelocity: row.score_velocity ?? 0,
    lastPulseAt: row.last_pulse_at ?? undefined,
    lastActivity: row.latest_activity_at ?? row.last_pulse_at ?? undefined,
    preTrending: row.pre_trending ?? false,
    preTrendingLabel: row.pre_trending_label ?? undefined,
    seeded: row.seeded ?? false,
    verifiedCheckInCount: row.verified_check_in_count ?? 0,
    firstRealCheckInAt: row.first_real_check_in_at ?? undefined,
    hours: row.hours ?? undefined,
    phone: row.phone ?? undefined,
    website: row.website ?? undefined,
    imageUrl: row.image_url ?? undefined,
    integrations: row.integrations ?? undefined,
    liveSummary: liveAggregate ? mapVenueLiveAggregate(liveAggregate) : undefined
  }
}

export async function fetchVenuesFromSupabase(): Promise<Venue[] | null> {
  const { data: intelligenceData, error: intelligenceError } = await supabase
    .rpc('get_live_venue_intelligence', { max_pulses: 1000 })

  if (!intelligenceError && Array.isArray(intelligenceData)) {
    return overlayClaimVerified((intelligenceData as LiveVenueIntelligenceRow[]).map(row =>
      mapVenueRow(row, row.live_summary)
    ))
  }

  const { data, error } = await supabase
    .from('venues')
    .select('*, venue_live_aggregates(*)')
    .order('pulse_score', { ascending: false })
  if (error || !data) {
    console.error('Error fetching venues:', error)
    return null
  }
  
  return overlayClaimVerified(data.map(row => {
    const liveAggregate = getJoinedLiveAggregate(row.venue_live_aggregates)
    return mapVenueRow(row, liveAggregate)
  }))
}

/** One city only. Does not call the all-venues intelligence RPC. */
export async function fetchVenuesForCity(city: string, state: string): Promise<Venue[] | null> {
  const { data, error } = await supabase
    .from('venues')
    .select('*, venue_live_aggregates(*)')
    .eq('city', city)
    .eq('state', state)
    .is('deleted_at',null)
    .order('pulse_score', { ascending: false })
  if (error || !data) {
    console.error('Error fetching venues for city:', error)
    return null
  }
  return overlayClaimVerified(data.map(row => {
    const liveAggregate = getJoinedLiveAggregate(row.venue_live_aggregates)
    return mapVenueRow(row, liveAggregate)
  }))
}

export async function fetchPulsesFromSupabase(): Promise<Pulse[] | null> {
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('pulses')
    .select('*')
    .is('deleted_at', null)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error || !data) {
    console.error('Error fetching pulses:', error)
    return null
  }

  return data.map(row => ({
    id: row.id,
    userId: row.user_id,
    venueId: row.venue_id,
    crewId: row.crew_id,
    photos: row.photos || [],
    video: row.video_url,
    energyRating: row.energy_rating as EnergyRating,
    caption: row.caption,
    hashtags: row.hashtags || [],
    views: row.views,
    isPioneer: row.is_pioneer,
    credibilityWeight: row.credibility_weight,
    reactions: row.reactions || { fire: [], eyes: [], skull: [], lightning: [] },
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    isPending: false,
    uploadError: false,
    ...mapLiveReviewFields(row),
    doorChips: sanitizeDoorChips(row.door_chips),
  }))
}

export interface UploadPulseOptions {
  accessToken?: string | null
  userLocation?: { lat: number; lng: number } | null
}

export type SubmitPulseResult =
  | { ok: true; pulse: Pulse }
  | { ok: false; offline: boolean; status?: number; code?: string; error: string }

function mapApiPulseRow(row: Record<string, unknown>, fallback: Pulse): Pulse {
  const reactions = (row.reactions && typeof row.reactions === 'object')
    ? (row.reactions as Pulse['reactions'])
    : fallback.reactions
  return {
    id: typeof row.id === 'string' ? row.id : fallback.id,
    userId: typeof row.user_id === 'string' ? row.user_id : fallback.userId,
    venueId: typeof row.venue_id === 'string' ? row.venue_id : fallback.venueId,
    crewId: typeof row.crew_id === 'string' ? row.crew_id : fallback.crewId,
    photos: Array.isArray(row.photos) ? (row.photos as string[]) : fallback.photos,
    video: typeof row.video_url === 'string' ? row.video_url : fallback.video,
    energyRating: (typeof row.energy_rating === 'string'
      ? row.energy_rating
      : fallback.energyRating) as EnergyRating,
    caption: typeof row.caption === 'string' ? row.caption : fallback.caption,
    hashtags: Array.isArray(row.hashtags) ? (row.hashtags as string[]) : fallback.hashtags,
    views: typeof row.views === 'number' ? row.views : fallback.views,
    isPioneer: typeof row.is_pioneer === 'boolean' ? row.is_pioneer : fallback.isPioneer,
    credibilityWeight: typeof row.credibility_weight === 'number'
      ? row.credibility_weight
      : fallback.credibilityWeight,
    reactions,
    createdAt: typeof row.created_at === 'string' ? row.created_at : fallback.createdAt,
    expiresAt: typeof row.expires_at === 'string' ? row.expires_at : fallback.expiresAt,
    isPending: false,
    uploadError: false,
    ...mapLiveReviewFields({
      kind: row.kind ?? fallback.kind,
      location_verified: row.location_verified ?? false,
      caption: row.caption ?? fallback.caption,
    }),
    doorChips: sanitizeDoorChips(row.door_chips ?? fallback.doorChips),
  }
}

async function resolveSessionAccessToken(explicit?: string | null): Promise<string | null> {
  if (explicit) return explicit
  try {
    if (supabase.auth && typeof supabase.auth.getSession === 'function') {
      const { data } = await supabase.auth.getSession()
      return data?.session?.access_token ?? null
    }
  } catch {
    // Ignore session lookup errors in mock/offline environments
  }
  return null
}

/**
 * Submit a pulse through the server-verified `POST /api/pulses/create` endpoint.
 * Never writes directly to Supabase `pulses` from the browser.
 */
export async function submitPulseToApi(
  pulse: Pulse,
  options?: UploadPulseOptions,
): Promise<SubmitPulseResult> {
  const token = await resolveSessionAccessToken(options?.accessToken)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  const payload: Record<string, unknown> = {
    venueId: pulse.venueId,
    energyRating: pulse.energyRating,
    caption: pulse.caption,
    photos: pulse.photos,
    video: pulse.video ?? null,
    hashtags: pulse.hashtags ?? [],
    crewId: pulse.crewId ?? null,
    kind: pulse.kind ?? 'review',
    doorChips: sanitizeDoorChips(pulse.doorChips),
  }
  if (
    options?.userLocation &&
    typeof options.userLocation.lat === 'number' &&
    Number.isFinite(options.userLocation.lat) &&
    typeof options.userLocation.lng === 'number' &&
    Number.isFinite(options.userLocation.lng)
  ) {
    payload.lat = options.userLocation.lat
    payload.lng = options.userLocation.lng
  }

  let response: Response
  try {
    response = await fetch('/api/pulses/create', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
  } catch (err) {
    console.error('Error uploading pulse:', err)
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Network error',
    }
  }

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Body may be empty
  }

  if (!response.ok) {
    const errObj =
      body && typeof body === 'object' && 'error' in body
        ? (body as { error: unknown }).error
        : null
    const code =
      errObj && typeof errObj === 'object' && 'code' in errObj
        ? String((errObj as { code: unknown }).code)
        : undefined
    const message =
      errObj && typeof errObj === 'object' && 'message' in errObj
        ? String((errObj as { message: unknown }).message)
        : typeof errObj === 'string'
          ? errObj
          : `Request failed (${response.status})`

    console.error('Error uploading pulse:', { status: response.status, code, message })
    return {
      ok: false,
      offline: response.status >= 500 || response.status === 0,
      status: response.status,
      code,
      error: message,
    }
  }

  const dataEnvelope =
    body && typeof body === 'object' && 'data' in body
      ? (body as { data?: { pulse?: Record<string, unknown> } }).data
      : (body as { pulse?: Record<string, unknown> } | null)
  const serverRow = dataEnvelope?.pulse
  const authoritativePulse = serverRow ? mapApiPulseRow(serverRow, pulse) : { ...pulse, isPending: false, uploadError: false }
  return { ok: true, pulse: authoritativePulse }
}

export async function uploadPulseToSupabase(
  pulse: Pulse,
  options?: UploadPulseOptions,
): Promise<boolean> {
  const result = await submitPulseToApi(pulse, options)
  if (result.ok) return true
  if (result.status === 429 || result.code === 'rate_limited' || result.code === 'venue_cooldown') {
    throw new Error(result.error)
  }
  return false
}

export function mapVenueLiveReport(row: VenueLiveReportRow): LiveReport {
  return {
    id: row.id,
    venueId: row.venue_id,
    userId: row.user_id,
    type: row.type,
    value: row.value,
    createdAt: row.created_at,
  }
}

export function mapVenueLiveAggregate(row: VenueLiveAggregateRow): VenueLiveSummary {
  return {
    reportCount: row.report_count ?? 0,
    waitTime: row.wait_time,
    coverCharge: row.cover_charge,
    coverChargeNote: row.cover_charge_note ?? undefined,
    crowdLevel: row.crowd_level ?? 0,
    hasCrowdMeasurement: row.crowd_level != null,
    dressCode: row.dress_code,
    musicGenre: row.music_genre,
    nowPlaying: row.now_playing?.track && row.now_playing?.artist
      ? { track: row.now_playing.track, artist: row.now_playing.artist }
      : null,
    confidence: row.confidence ?? {},
    lastReportAt: row.last_report_at,
    updatedAt: row.updated_at,
  }
}

export async function fetchVenueLiveReportsFromSupabase(venueId: string): Promise<LiveReport[] | null> {
  const { data, error } = await supabase
    .from('venue_live_reports')
    .select('*')
    .eq('venue_id', venueId)
    .gte('created_at', new Date(Date.now() - 30 * 60 * 1000).toISOString())
    .order('created_at', { ascending: false })

  if (error || !data) {
    console.error('Error fetching venue live reports:', error)
    return null
  }

  return (data as VenueLiveReportRow[]).map(mapVenueLiveReport)
}

export async function submitVenueLiveReportToSupabase(report: LiveReport): Promise<LiveReport | null> {
  const { data, error } = await supabase
    .from('venue_live_reports')
    .insert({
      venue_id: report.venueId,
      user_id: report.userId,
      type: report.type,
      value: report.value,
    })
    .select('*')
    .single()

  if (error || !data) {
    console.error('Error submitting venue live report:', error)
    return null
  }

  return mapVenueLiveReport(data as VenueLiveReportRow)
}

export async function fetchVenueLiveAggregateFromSupabase(venueId: string): Promise<VenueLiveSummary | null> {
  const { data, error } = await supabase
    .from('venue_live_aggregates')
    .select('*')
    .eq('venue_id', venueId)
    .maybeSingle()

  if (error) {
    console.error('Error fetching venue live aggregate:', error)
    return null
  }

  return data ? mapVenueLiveAggregate(data as VenueLiveAggregateRow) : null
}

export async function togglePulseReactionInSupabase(
  pulseId: string,
  reactionType: ReactionType
): Promise<Pulse['reactions'] | null> {
  const { data, error } = await supabase.rpc('toggle_pulse_reaction', {
    target_pulse_id: pulseId,
    target_reaction_type: reactionType,
  })

  if (error || !data) {
    console.error('Error toggling pulse reaction:', error)
    return null
  }

  return data as Pulse['reactions']
}
