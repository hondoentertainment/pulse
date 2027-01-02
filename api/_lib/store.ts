/**
 * Supabase-backed storage adapters for the video-feed serverless functions.
 *
 * Reads use the public anon client (RLS allows public SELECT on `pulses`).
 * Writes use the caller's JWT via `createUserClient` so RLS enforces ownership
 * on `pulses` and `video_reports`.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAnonClient, createUserClient } from './supabase-server.js'
import type { VideoFeedCandidate } from './video-feed-scoring.js'

export interface VideoPulseRow extends VideoFeedCandidate {
  userId: string
  caption: string | null
  hashtags: string[]
  videoUrl: string
  videoDurationMs: number
  videoWidth: number
  videoHeight: number
  videoThumbnailUrl: string | null
  videoMimeType: string
  videoBytes: number
  expiresAt: string
}

export interface VideoPulseInsertInput {
  userId: string
  venueId: string
  energyRating?: 'dead' | 'chill' | 'buzzing' | 'electric'
  caption: string | null
  hashtags: string[]
  videoUrl: string
  videoDurationMs: number
  videoWidth: number
  videoHeight: number
  videoThumbnailUrl: string | null
  videoMimeType: string
  videoBytes: number
  expiresAt: string
  venueLat: number
  venueLng: number
}

export interface VideoReportRow {
  id: string
  pulseId: string
  reporterUserId: string
  reason:
    | 'copyrighted_audio'
    | 'nsfw'
    | 'minor_in_frame'
    | 'harassment'
    | 'spam'
    | 'misinformation'
    | 'other'
  note: string | null
  createdAt: string
  resolvedAt: string | null
  actionTaken: 'none' | 'warning' | 'content_removed' | 'user_suspended' | null
}

export interface VideoReportInsertInput {
  pulseId: string
  reporterUserId: string
  reason: VideoReportRow['reason']
  note: string | null
}

type DbVenueJoin = {
  pulse_score?: number | null
  location_lat?: number | null
  location_lng?: number | null
}

type DbPulseRow = {
  id: string
  user_id: string
  venue_id: string
  caption: string | null
  hashtags: string[] | null
  video_url: string
  video_duration_ms: number | null
  video_width: number | null
  video_height: number | null
  video_thumbnail_url: string | null
  video_mime_type: string | null
  video_bytes: number | null
  reactions?: Record<string, unknown> | null
  created_at: string
  expires_at: string
  venues?: DbVenueJoin | DbVenueJoin[] | null
}

type DbVideoReportRow = {
  id: string
  pulse_id: string
  reporter_user_id: string
  reason: VideoReportRow['reason']
  note: string | null
  created_at: string
  resolved_at: string | null
  action_taken: VideoReportRow['actionTaken']
}

function countReactions(reactions: Record<string, unknown> | null | undefined): number {
  if (!reactions || typeof reactions !== 'object') return 0
  let total = 0
  for (const list of Object.values(reactions)) {
    if (Array.isArray(list)) total += list.length
  }
  return total
}

function mapPulseRow(
  row: DbPulseRow,
  fallback?: { venueLat?: number; venueLng?: number; pulseScore?: number },
): VideoPulseRow {
  const venue = Array.isArray(row.venues) ? row.venues[0] : row.venues
  return {
    id: row.id,
    userId: row.user_id,
    venueId: row.venue_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    caption: row.caption ?? null,
    hashtags: Array.isArray(row.hashtags) ? row.hashtags : [],
    videoUrl: row.video_url,
    videoDurationMs: Number(row.video_duration_ms ?? 0),
    videoWidth: Number(row.video_width ?? 0),
    videoHeight: Number(row.video_height ?? 0),
    videoThumbnailUrl: row.video_thumbnail_url ?? null,
    videoMimeType: row.video_mime_type ?? 'video/mp4',
    videoBytes: Number(row.video_bytes ?? 0),
    venueLat: Number(venue?.location_lat ?? fallback?.venueLat ?? 0),
    venueLng: Number(venue?.location_lng ?? fallback?.venueLng ?? 0),
    pulseScore: Number(venue?.pulse_score ?? fallback?.pulseScore ?? 50),
    reactionCount: countReactions(row.reactions),
  }
}

function mapReportRow(row: DbVideoReportRow): VideoReportRow {
  return {
    id: row.id,
    pulseId: row.pulse_id,
    reporterUserId: row.reporter_user_id,
    reason: row.reason,
    note: row.note ?? null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at ?? null,
    actionTaken: row.action_taken ?? null,
  }
}

const VIDEO_PULSE_SELECT =
  'id, user_id, venue_id, caption, hashtags, video_url, video_duration_ms, video_width, video_height, video_thumbnail_url, video_mime_type, video_bytes, reactions, created_at, expires_at, venues(pulse_score, location_lat, location_lng)'

const VIDEO_REPORT_SELECT =
  'id, pulse_id, reporter_user_id, reason, note, created_at, resolved_at, action_taken'

export async function listActiveVideoPulses(
  nowIso: string = new Date().toISOString(),
  client: SupabaseClient = createAnonClient(),
): Promise<VideoPulseRow[]> {
  const { data, error } = await client
    .from('pulses')
    .select(VIDEO_PULSE_SELECT)
    .not('video_url', 'is', null)
    .is('deleted_at', null)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) {
    throw new Error(`Failed to list video pulses: ${error.message}`)
  }

  return ((data ?? []) as unknown as DbPulseRow[]).map((row) => mapPulseRow(row))
}

export async function insertVideoPulse(
  input: VideoPulseInsertInput,
  userJwt: string,
  client: SupabaseClient = createUserClient(userJwt),
): Promise<VideoPulseRow> {
  const { data, error } = await client
    .from('pulses')
    .insert({
      user_id: input.userId,
      venue_id: input.venueId,
      energy_rating: input.energyRating ?? 'buzzing',
      caption: input.caption,
      hashtags: input.hashtags,
      video_url: input.videoUrl,
      video_duration_ms: input.videoDurationMs,
      video_width: input.videoWidth,
      video_height: input.videoHeight,
      video_thumbnail_url: input.videoThumbnailUrl,
      video_mime_type: input.videoMimeType,
      video_bytes: input.videoBytes,
      expires_at: input.expiresAt,
    })
    .select(VIDEO_PULSE_SELECT)
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert video pulse: ${error?.message ?? 'no row returned'}`)
  }

  return mapPulseRow(data as unknown as DbPulseRow, {
    venueLat: input.venueLat,
    venueLng: input.venueLng,
    pulseScore: 50,
  })
}

export async function insertVideoReport(
  input: VideoReportInsertInput,
  userJwt: string,
  client: SupabaseClient = createUserClient(userJwt),
): Promise<VideoReportRow> {
  const { data, error } = await client
    .from('video_reports')
    .insert({
      pulse_id: input.pulseId,
      reporter_user_id: input.reporterUserId,
      reason: input.reason,
      note: input.note,
    })
    .select(VIDEO_REPORT_SELECT)
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert video report: ${error?.message ?? 'no row returned'}`)
  }

  return mapReportRow(data as unknown as DbVideoReportRow)
}

export async function countVideoPulsesForUserSince(
  userId: string,
  sinceIso: string,
  userJwt: string,
  client: SupabaseClient = createUserClient(userJwt),
): Promise<number> {
  const { count, error } = await client
    .from('pulses')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .not('video_url', 'is', null)
    .is('deleted_at', null)
    .gte('created_at', sinceIso)

  if (error) {
    throw new Error(`Failed to count user video pulses: ${error.message}`)
  }

  return count ?? 0
}
