import type { Session } from '@supabase/supabase-js'
import type { Pulse } from '@/lib/types'
import { CheckInData, USE_SUPABASE_BACKEND } from '@/lib/data'
import { publishVideoPulse } from '@/lib/data/video-pulses'
import {
  clearQueue,
  getLastQueueSyncStatus,
  getPendingCount,
  getQueueRetryInfo,
  isOnline,
  processQueue,
  recoverStaleSyncingPulses,
  type QueuedPulse,
  type QueueSyncStatus,
} from '@/lib/offline-queue'
import { uploadPulseToSupabase } from '@/lib/supabase-api'
import { deleteVideoJobBlobs, getVideoJobBlobs } from '@/lib/video-blob-store'
import { requestUploadUrl, uploadVideo } from '@/lib/video-client'
import {
  clearVideoQueue,
  getLastVideoQueueSyncStatus,
  getPendingVideoPublishCount,
  getVideoQueueRetryInfo,
  processVideoQueue,
  recoverStaleSyncingVideos,
  type VideoPublishJob,
} from '@/lib/video-offline-queue'

export interface DrainOfflineQueuesOptions {
  session: Session | null
  userId?: string
  onPulseSynced?: (pulseId: string) => void
  onPulseFailed?: (pulseId: string) => void
  onVideoSynced?: (jobId: string) => void
  onVideoFailed?: (jobId: string) => void
}

export interface DrainOfflineQueuesResult {
  pulses: { synced: number; failed: number }
  videos: { synced: number; failed: number }
  totalSynced: number
  totalFailed: number
  skippedReason?: 'offline' | 'unauthenticated'
}

let activeDrainPromise: Promise<DrainOfflineQueuesResult> | null = null

/**
 * Returns true when a Supabase session has an access token that is not expired.
 */
export function hasActiveSupabaseSession(session: Session | null | undefined): boolean {
  if (!session?.access_token) return false
  if (typeof session.expires_at === 'number' && session.expires_at * 1000 <= Date.now()) {
    return false
  }
  return true
}

/**
 * Combined pending count across both pulse and video offline queues.
 */
export function getCombinedPendingCount(): number {
  return getPendingCount() + getPendingVideoPublishCount()
}

/**
 * Combined retry diagnostics across both pulse and video offline queues.
 */
export function getCombinedQueueRetryInfo(): { failedCount: number; nextRetryInMs: number | null } {
  const pulseInfo = getQueueRetryInfo()
  const videoInfo = getVideoQueueRetryInfo()
  const failedCount = pulseInfo.failedCount + videoInfo.failedCount
  if (failedCount === 0) {
    return { failedCount: 0, nextRetryInMs: null }
  }
  if (pulseInfo.nextRetryInMs === null) {
    return { failedCount, nextRetryInMs: videoInfo.nextRetryInMs }
  }
  if (videoInfo.nextRetryInMs === null) {
    return { failedCount, nextRetryInMs: pulseInfo.nextRetryInMs }
  }
  return {
    failedCount,
    nextRetryInMs: Math.min(pulseInfo.nextRetryInMs, videoInfo.nextRetryInMs),
  }
}

function pickLatestIso(a?: string, b?: string): string | undefined {
  if (!a) return b
  if (!b) return a
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b
}

/**
 * Combined last sync status across pulse and video offline queues.
 */
export function getCombinedQueueSyncStatus(): QueueSyncStatus {
  const pulseStatus = getLastQueueSyncStatus()
  const videoStatus = getLastVideoQueueSyncStatus()

  if (!videoStatus.lastAttemptAt) return pulseStatus
  if (!pulseStatus.lastAttemptAt) return videoStatus

  const pulseTs = new Date(pulseStatus.lastAttemptAt).getTime()
  const videoTs = new Date(videoStatus.lastAttemptAt).getTime()
  // If both queues ran as part of the same reconnect drain (within 60s), aggregate counts.
  const sameDrainWindow = Math.abs(pulseTs - videoTs) <= 60_000

  return {
    lastAttemptAt: pickLatestIso(pulseStatus.lastAttemptAt, videoStatus.lastAttemptAt),
    lastSuccessAt: pickLatestIso(pulseStatus.lastSuccessAt, videoStatus.lastSuccessAt),
    lastFailureAt: pickLatestIso(pulseStatus.lastFailureAt, videoStatus.lastFailureAt),
    lastSyncedCount: sameDrainWindow
      ? pulseStatus.lastSyncedCount + videoStatus.lastSyncedCount
      : pulseTs >= videoTs
        ? pulseStatus.lastSyncedCount
        : videoStatus.lastSyncedCount,
    lastFailedCount: sameDrainWindow
      ? pulseStatus.lastFailedCount + videoStatus.lastFailedCount
      : pulseTs >= videoTs
        ? pulseStatus.lastFailedCount
        : videoStatus.lastFailedCount,
    lastBatchDurationMs: sameDrainWindow
      ? (pulseStatus.lastBatchDurationMs ?? 0) + (videoStatus.lastBatchDurationMs ?? 0)
      : pulseTs >= videoTs
        ? pulseStatus.lastBatchDurationMs
        : videoStatus.lastBatchDurationMs,
  }
}

/**
 * Clear both pulse and video offline queues (including IndexedDB video blobs).
 */
export function clearAllOfflineQueues(): void {
  clearQueue()
  clearVideoQueue()
}

/**
 * Reconstruct a Pulse payload from a QueuedPulse entry, preserving client UUID.
 */
export function queuedPulseToPulse(queued: QueuedPulse, fallbackUserId?: string): Pulse {
  if (queued.pulse) {
    return { ...queued.pulse, id: queued.id }
  }
  const createdAt = queued.queuedAt
  const expiresAt = new Date(new Date(createdAt).getTime() + 90 * 60 * 1000).toISOString()
  return {
    id: queued.id,
    userId: fallbackUserId ?? '',
    venueId: queued.venueId,
    photos: queued.photos,
    energyRating: queued.energyRating,
    caption: queued.caption ?? '',
    hashtags: queued.hashtags ?? [],
    createdAt,
    expiresAt,
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    isPending: true,
    kind: queued.caption ? 'review' : 'pulse',
    hasBody: Boolean(queued.caption),
  }
}

/**
 * Replay a single queued pulse: upload to Supabase, create check-in, and notify live followers.
 */
export async function replayQueuedPulse(
  queued: QueuedPulse,
  context: { accessToken?: string | null; fallbackUserId?: string } = {},
): Promise<boolean> {
  const pulsePayload = queuedPulseToPulse(queued, context.fallbackUserId)
  const hasCoords =
    typeof queued.lat === 'number' &&
    Number.isFinite(queued.lat) &&
    typeof queued.lng === 'number' &&
    Number.isFinite(queued.lng)
  const uploaded = hasCoords
    ? await uploadPulseToSupabase(pulsePayload, {
        accessToken: context.accessToken ?? null,
        userLocation: { lat: queued.lat!, lng: queued.lng! },
      })
    : await uploadPulseToSupabase(pulsePayload)
  if (!uploaded) return false

  if (USE_SUPABASE_BACKEND) {
    try {
      await CheckInData.createCheckIn(
        queued.checkIn ?? {
          venueId: queued.venueId,
          source: 'manual',
        },
      )
    } catch (err) {
      console.warn('[offline-sync] check-in replay failed', err)
    }
  }

  if (queued.notifyLive) {
    void fetch('/api/push/notify-live', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(context.accessToken ? { Authorization: `Bearer ${context.accessToken}` } : {}),
      },
      body: JSON.stringify(queued.notifyLive),
    }).catch(() => undefined)
  }

  return true
}

function resolveVideoFilename(job: VideoPublishJob): string {
  const key = job.payload.videoStorageKey
  const stripped = key.startsWith('pending/') ? key.slice('pending/'.length) : key.split('/').pop()
  if (stripped && stripped.length > 0) return stripped
  const ext = job.payload.mime.includes('mp4') ? 'mp4' : 'webm'
  return `pulse-${job.id}.${ext}`
}

/**
 * Replay a single queued video job: load blobs from IndexedDB, upload via signed URL,
 * publish via Edge Function, and clean up IndexedDB blobs on success.
 */
export async function replayQueuedVideo(
  job: VideoPublishJob,
  context: { authToken?: string | null; baseUrl?: string } = {},
): Promise<boolean> {
  const clientOpts = {
    baseUrl: context.baseUrl,
    authToken: context.authToken ?? null,
  }

  const stored = await getVideoJobBlobs(job.id).catch(() => null)
  let videoStorageKey = job.payload.videoStorageKey
  let thumbnailStorageKey = job.payload.thumbnailStorageKey

  if (stored?.video) {
    const mime = job.payload.mime || stored.video.type || 'video/webm'
    const filename = resolveVideoFilename(job)
    const urlResult = await requestUploadUrl(
      { filename, mime, bytes: stored.video.size },
      clientOpts,
    )
    if (!urlResult.ok) return false

    const uploadResult = await uploadVideo(urlResult.data.signedUrl, stored.video, mime)
    if (!uploadResult.ok) return false
    videoStorageKey = urlResult.data.path

    if (stored.thumbnail) {
      const thumbFilename = `thumb-${job.id}.jpg`
      const thumbUrl = await requestUploadUrl(
        { filename: thumbFilename, mime: 'video/mp4', bytes: stored.thumbnail.size },
        clientOpts,
      )
      if (thumbUrl.ok) {
        const thumbUpload = await uploadVideo(thumbUrl.data.signedUrl, stored.thumbnail, 'image/jpeg')
        if (thumbUpload.ok) {
          thumbnailStorageKey = thumbUrl.data.path
        }
      }
    }
  } else if (videoStorageKey.startsWith('pending/')) {
    // Media blob is missing for a job that was never uploaded — cannot publish.
    return false
  }

  const publishResult = await publishVideoPulse(
    {
      ...job.payload,
      videoStorageKey,
      thumbnailStorageKey,
    },
    context.authToken ?? null,
  )
  if (!publishResult.ok) return false

  await deleteVideoJobBlobs(job.id).catch(() => undefined)
  return true
}

/**
 * Drain both pulse and video offline queues with an in-flight lock and auth guard.
 */
export async function drainOfflineQueues(
  options: DrainOfflineQueuesOptions,
): Promise<DrainOfflineQueuesResult> {
  if (!isOnline()) {
    return {
      pulses: { synced: 0, failed: 0 },
      videos: { synced: 0, failed: 0 },
      totalSynced: 0,
      totalFailed: 0,
      skippedReason: 'offline',
    }
  }

  if (!hasActiveSupabaseSession(options.session)) {
    return {
      pulses: { synced: 0, failed: 0 },
      videos: { synced: 0, failed: 0 },
      totalSynced: 0,
      totalFailed: 0,
      skippedReason: 'unauthenticated',
    }
  }

  if (activeDrainPromise) return activeDrainPromise

  activeDrainPromise = (async () => {
    recoverStaleSyncingPulses()
    recoverStaleSyncingVideos()

    const accessToken = options.session?.access_token ?? null
    const fallbackUserId = options.userId ?? options.session?.user?.id

    const pulses = await processQueue(
      (queued) => replayQueuedPulse(queued, { accessToken, fallbackUserId }),
      {
        onItemResult: (item, success) => {
          if (success) options.onPulseSynced?.(item.id)
          else options.onPulseFailed?.(item.id)
        },
      },
    )

    const videos = await processVideoQueue(async (job) => {
      const ok = await replayQueuedVideo(job, { authToken: accessToken })
      if (ok) options.onVideoSynced?.(job.id)
      else options.onVideoFailed?.(job.id)
      return ok
    })

    return {
      pulses,
      videos,
      totalSynced: pulses.synced + videos.synced,
      totalFailed: pulses.failed + videos.failed,
    }
  })()

  try {
    return await activeDrainPromise
  } finally {
    activeDrainPromise = null
  }
}
