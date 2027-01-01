/**
 * useRealtimeSubscription — Supabase Realtime → Batched React State
 *
 * Subscribes to Supabase Realtime channels for pulses, reactions, and presence,
 * routing all incoming WebSocket payloads through the RealtimeBatcher middleware
 * before flushing them into the React Query cache.
 *
 * This prevents 500 simultaneous reactions at a viral venue from individually
 * triggering 500 React re-renders. Instead, they are collapsed into a single
 * batched state update every ~2 seconds.
 */

import { useEffect, useRef } from 'react'
import { supabase } from '@/lib/supabase'
import { queryClient } from '@/lib/query-client'
import { patchCityCatalogVenues } from '@/lib/city-catalog-cache'
import {
  reactionBatcher,
  presenceBatcher,
  pulseBatcher,
  type BatchFlush,
} from '@/lib/realtime-batcher'
import type { Notification, Pulse, Venue } from '@/lib/types'
import { trackPerformance } from '@/lib/analytics'
import { mapVenueLiveAggregate, mapVenueLiveReport } from '@/lib/supabase-api'
import type { LiveReport } from '@/lib/live-intelligence'
import { isLiveReview } from '@/lib/live-reviews'
import { stampVenuesFromLiveReviews } from '@/lib/map-live-reviews'
import { recordPulseReflection } from '@/lib/pulse-reflection'
import { track } from '@/lib/observability/analytics'
import { logger } from '@/lib/observability/logger'
import { breadcrumb } from '@/lib/sentry-bridge'
import {
  applyNotificationRealtimeEvent,
  notificationsQueryKey,
  rowToNotification,
  type NotificationRow,
} from '@/lib/data/notifications'
import { socialKeys } from '@/hooks/api/use-social'

type ReactionKey = keyof Pulse['reactions']

const REACTION_KEYS: ReadonlySet<string> = new Set(['fire', 'eyes', 'skull', 'lightning'])

function isReactionKey(value: unknown): value is ReactionKey {
  return typeof value === 'string' && REACTION_KEYS.has(value)
}

type ReactionBatchPayload =
  | {
      kind: 'snapshot'
      id: string
      reactions: Pulse['reactions']
    }
  | {
      kind: 'delta'
      pulseId: string
      userId: string
      reactionType: ReactionKey
      action: 'add' | 'remove'
    }

type PresenceBatchPayload =
  | {
      kind: 'venue'
      venueId: string
      pulseScore?: number
      scoreVelocity?: number
      lastPulseAt?: string
    }
  | {
      kind: 'presence'
      id?: string
      venueId: string
      userId: string
      checkedInAt?: string
      leftAt?: string | null
      visibility?: string
      deleted?: boolean
    }
  | {
      kind: 'check_in'
      id?: string
      venueId: string
      userId: string
      createdAt?: string
      deleted?: boolean
    }

export interface FollowRealtimeChange {
  followerId: string
  targetKind: 'user' | 'venue'
  targetId: string
  removed: boolean
}

export interface UseRealtimeSubscriptionCallbacks {
  onFollowChange?: (change: FollowRealtimeChange) => void
}

/**
 * Flush handler for pulse inserts — merges new pulses into React Query cache.
 */
function handlePulseBatchFlush(batch: BatchFlush) {
  if (batch.events.length === 0) return
  const oldestTimestamp = Math.min(...batch.events.map(event => event.timestamp))

  const currentPulses = queryClient.getQueryData<Pulse[]>(['pulses']) ?? []
  const existingIds = new Set(currentPulses.map(pulse => pulse.id))
  const newPulses = batch.events
    .filter(event => !existingIds.has(event.key))
    .map(event => event.payload as Pulse)

  if (newPulses.length > 0) {
    queryClient.setQueryData<Pulse[]>(['pulses'], (old = []) => {
      const seen = new Set(old.map(pulse => pulse.id))
      const fresh = newPulses.filter(pulse => !seen.has(pulse.id))
      if (fresh.length === 0) return old
      return [...fresh, ...old]
    })
  }

  const reviews = newPulses.filter((pulse) => isLiveReview(pulse))
  if (reviews.length > 0) {
    patchCityCatalogVenues(queryClient, (venues) => stampVenuesFromLiveReviews(venues, reviews))
    trackPerformance('realtime_live_review_insert', reviews.length)
    for (const review of reviews) {
      const sample = recordPulseReflection({
        pulseId: review.id,
        createdAt: review.createdAt,
      })
      if (!sample) continue
      track('pulse_reflection', {
        latencyMs: sample.latencyMs,
        p95Ms: sample.p95Ms,
        sampleCount: sample.sampleCount,
        surface: 'surging',
      })
      logger.info('pulse reflected on map', {
        action: 'pulse.reflection',
        component: 'realtime',
        extra: {
          latencyMs: sample.latencyMs,
          p95Ms: sample.p95Ms,
          sampleCount: sample.sampleCount,
        },
      })
      breadcrumb({
        category: 'pulse.reflection',
        message: 'pulse reflected on map',
        level: 'info',
        data: {
          latencyMs: sample.latencyMs,
          p95Ms: sample.p95Ms,
          sampleCount: sample.sampleCount,
        },
      })
    }
  }

  trackPerformance('realtime_pulse_batch_size', batch.events.length)
  trackPerformance('realtime_pulse_batch_lag_ms', Date.now() - oldestTimestamp)
  trackPerformance('realtime_pulse_batch_duration_ms', batch.batchDurationMs)
  if (batch.droppedCount > 0) {
    trackPerformance('realtime_pulse_duplicates_collapsed', batch.droppedCount)
  }
}

/**
 * Flush handler for reactions — merges snapshot and delta reaction updates into cached pulses.
 */
function handleReactionBatchFlush(batch: BatchFlush) {
  if (batch.events.length === 0) return
  const oldestTimestamp = Math.min(...batch.events.map(event => event.timestamp))

  const snapshots = new Map<string, Pulse['reactions']>()
  const deltasByPulse = new Map<string, Array<Extract<ReactionBatchPayload, { kind: 'delta' }>>>()

  for (const event of batch.events) {
    const payload = event.payload as ReactionBatchPayload | Partial<Pulse> | null
    if (!payload) continue
    if ('kind' in payload && payload.kind === 'delta') {
      const list = deltasByPulse.get(payload.pulseId) ?? []
      list.push(payload)
      deltasByPulse.set(payload.pulseId, list)
    } else if ('kind' in payload && payload.kind === 'snapshot') {
      snapshots.set(payload.id, payload.reactions)
    } else if ('reactions' in payload && payload.reactions) {
      snapshots.set(event.key, payload.reactions)
    }
  }

  queryClient.setQueryData<Pulse[]>(['pulses'], (old = []) => {
    let changed = false
    const next = old.map(pulse => {
      const snapshot = snapshots.get(pulse.id)
      const deltas = deltasByPulse.get(pulse.id)
      if (!snapshot && !deltas) return pulse

      let reactions: Pulse['reactions'] = snapshot
        ? {
            fire: [...(snapshot.fire ?? [])],
            eyes: [...(snapshot.eyes ?? [])],
            skull: [...(snapshot.skull ?? [])],
            lightning: [...(snapshot.lightning ?? [])],
          }
        : {
            fire: [...(pulse.reactions?.fire ?? [])],
            eyes: [...(pulse.reactions?.eyes ?? [])],
            skull: [...(pulse.reactions?.skull ?? [])],
            lightning: [...(pulse.reactions?.lightning ?? [])],
          }

      if (deltas) {
        for (const delta of deltas) {
          const list = reactions[delta.reactionType] ?? []
          const exists = list.includes(delta.userId)
          if (delta.action === 'add' && !exists) {
            reactions = { ...reactions, [delta.reactionType]: [...list, delta.userId] }
          } else if (delta.action === 'remove' && exists) {
            reactions = {
              ...reactions,
              [delta.reactionType]: list.filter(id => id !== delta.userId),
            }
          }
        }
      }

      changed = true
      return { ...pulse, reactions }
    })
    return changed ? next : old
  })

  trackPerformance('realtime_reaction_batch_size', batch.events.length)
  trackPerformance('realtime_reaction_batch_lag_ms', Date.now() - oldestTimestamp)
  trackPerformance('realtime_reaction_batch_duration_ms', batch.batchDurationMs)
}

/**
 * Flush handler for presence, venue updates, and check-ins — updates query cache in batches.
 */
function handlePresenceBatchFlush(batch: BatchFlush) {
  if (batch.events.length === 0) return
  const oldestTimestamp = Math.min(...batch.events.map(event => event.timestamp))

  // Presence updates are stored in a dedicated query key
  queryClient.setQueryData<Record<string, unknown>>(['venue-presence'], (old = {}) => {
    const merged = { ...old }
    for (const event of batch.events) {
      merged[event.key] = event.payload
    }
    return merged
  })

  const venueUpdates = new Map<string, Partial<Venue>>()
  const checkInDeltas = new Map<string, { delta: number; lastActivity?: string }>()
  const touchedPresenceVenues = new Set<string>()

  for (const event of batch.events) {
    const payload = event.payload as PresenceBatchPayload | Partial<Venue> | null
    if (!payload) continue
    if ('kind' in payload && payload.kind === 'check_in') {
      const existing = checkInDeltas.get(payload.venueId) ?? { delta: 0 }
      existing.delta += payload.deleted ? -1 : 1
      if (!payload.deleted && payload.createdAt) {
        existing.lastActivity = payload.createdAt
      }
      checkInDeltas.set(payload.venueId, existing)
    } else if ('kind' in payload && payload.kind === 'presence') {
      if (payload.venueId) touchedPresenceVenues.add(payload.venueId)
    } else if ('kind' in payload && payload.kind === 'venue') {
      venueUpdates.set(payload.venueId, {
        pulseScore: payload.pulseScore,
        scoreVelocity: payload.scoreVelocity,
        lastPulseAt: payload.lastPulseAt,
      })
    } else {
      venueUpdates.set(event.key, payload as Partial<Venue>)
    }
  }

  if (venueUpdates.size > 0 || checkInDeltas.size > 0) {
    patchCityCatalogVenues(queryClient, (old) => {
      if (!old.some(venue => venueUpdates.has(venue.id) || checkInDeltas.has(venue.id))) {
        return old
      }
      return old.map(venue => {
        const update = venueUpdates.get(venue.id)
        const checkIn = checkInDeltas.get(venue.id)
        if (!update && !checkIn) return venue
        const nextCheckInCount = checkIn
          ? Math.max(0, (venue.verifiedCheckInCount ?? 0) + checkIn.delta)
          : venue.verifiedCheckInCount
        return {
          ...venue,
          pulseScore: update?.pulseScore ?? venue.pulseScore,
          scoreVelocity: update?.scoreVelocity ?? venue.scoreVelocity,
          lastPulseAt: update?.lastPulseAt ?? venue.lastPulseAt,
          verifiedCheckInCount: nextCheckInCount,
          lastActivity: checkIn?.lastActivity ?? venue.lastActivity,
        }
      })
    })
  }

  for (const venueId of touchedPresenceVenues) {
    void queryClient.invalidateQueries({ queryKey: ['here-now', venueId] })
  }

  trackPerformance('realtime_presence_batch_size', batch.events.length)
  trackPerformance('realtime_presence_batch_lag_ms', Date.now() - oldestTimestamp)
  trackPerformance('realtime_presence_batch_duration_ms', batch.batchDurationMs)
}

function mergeLiveReport(report: LiveReport) {
  queryClient.setQueryData<LiveReport[]>(['venue-live-reports', report.venueId], (old = []) => {
    if (old.some(existing => existing.id === report.id)) return old
    return [report, ...old]
  })
}

/**
 * Hook that manages Supabase Realtime subscriptions with batched state updates.
 * Subscribes to all 10 tables published to `supabase_realtime`, scoping
 * `notifications` strictly to signed-in users.
 */
export function useRealtimeSubscription(
  enabled = true,
  userId?: string | null,
  callbacks?: UseRealtimeSubscriptionCallbacks,
) {
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const callbacksRef = useRef<UseRealtimeSubscriptionCallbacks | undefined>(callbacks)
  callbacksRef.current = callbacks

  useEffect(() => {
    if (!enabled) return

    // Start all batchers
    pulseBatcher.start(handlePulseBatchFlush)
    reactionBatcher.start(handleReactionBatchFlush)
    presenceBatcher.start(handlePresenceBatchFlush)

    // Subscribe to Supabase Realtime
    let channel = supabase
      .channel(userId ? `pulse-realtime:${userId}` : 'pulse-realtime')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'pulses' },
        (payload) => {
          const row = payload.new
          pulseBatcher.push({
            type: 'pulse_insert',
            key: row.id as string,
            payload: {
              id: row.id,
              userId: row.user_id,
              venueId: row.venue_id,
              crewId: row.crew_id,
              photos: row.photos || [],
              video: row.video_url,
              energyRating: row.energy_rating,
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
              kind: row.kind === 'review' || row.kind === 'pulse' ? row.kind : undefined,
              locationVerified: typeof row.location_verified === 'boolean' ? row.location_verified : undefined,
              hasBody: Boolean(typeof row.caption === 'string' && row.caption.trim()),
            },
            timestamp: Date.now(),
          })
          const isReview = row.kind === 'review'
            || (row.kind !== 'pulse' && typeof row.caption === 'string' && row.caption.trim().length > 0)
          if (isReview) {
            pulseBatcher.flush()
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'pulses' },
        (payload) => {
          const row = payload.new
          reactionBatcher.push({
            type: 'reaction',
            key: `pulse-snapshot:${row.id as string}`,
            payload: {
              kind: 'snapshot',
              id: row.id as string,
              reactions: (row.reactions as Pulse['reactions']) || { fire: [], eyes: [], skull: [], lightning: [] },
            } satisfies ReactionBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'venues' },
        (payload) => {
          const row = payload.new
          presenceBatcher.push({
            type: 'venue_update',
            key: row.id as string,
            payload: {
              kind: 'venue',
              venueId: row.id as string,
              pulseScore: typeof row.pulse_score === 'number' ? row.pulse_score : undefined,
              scoreVelocity: typeof row.score_velocity === 'number' ? row.score_velocity : undefined,
              lastPulseAt: typeof row.last_pulse_at === 'string' ? row.last_pulse_at : undefined,
            } satisfies PresenceBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'venue_live_reports' },
        (payload) => {
          const report = mapVenueLiveReport(payload.new as Parameters<typeof mapVenueLiveReport>[0])
          mergeLiveReport(report)
          trackPerformance('realtime_venue_live_report', 1)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'venue_live_aggregates' },
        (payload) => {
          if (!payload.new) return
          const row = payload.new as { venue_id?: string }
          if (!row.venue_id) return
          const summary = mapVenueLiveAggregate(row as Parameters<typeof mapVenueLiveAggregate>[0])
          const venueId = row.venue_id
          queryClient.setQueryData(['venue-live-aggregate', venueId], summary)
          patchCityCatalogVenues(queryClient, (old) => {
            const match = old.find(venue => venue.id === venueId)
            if (!match) return old
            return old.map(venue => {
              if (venue.id !== venueId) return venue
              const liveAdjustedScore = summary.crowdLevel > 0
                ? Math.max(venue.pulseScore, Math.round(venue.pulseScore * 0.7 + summary.crowdLevel * 0.3))
                : venue.pulseScore
              return {
                ...venue,
                pulseScore: liveAdjustedScore,
                lastActivity: summary.lastReportAt ?? summary.updatedAt ?? venue.lastActivity,
                liveSummary: summary,
              }
            })
          })
          trackPerformance('realtime_venue_live_aggregate', 1)
          trackPerformance('realtime_venue_live_aggregate_lag_ms', Date.now() - new Date(summary.updatedAt).getTime())
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reactions' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown> | null
          if (!row) return
          const pulseId = typeof row.pulse_id === 'string' ? row.pulse_id : null
          const actorId = typeof row.user_id === 'string' ? row.user_id : null
          const reactionType = row.reaction_type
          if (!pulseId || !actorId || !isReactionKey(reactionType)) return
          const removed = payload.eventType === 'DELETE' || Boolean(row.deleted_at)
          reactionBatcher.push({
            type: 'reaction',
            key: `reaction:${pulseId}:${actorId}:${reactionType}`,
            payload: {
              kind: 'delta',
              pulseId,
              userId: actorId,
              reactionType,
              action: removed ? 'remove' : 'add',
            } satisfies ReactionBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pulse_reactions' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown> | null
          if (!row) return
          const pulseId = typeof row.pulse_id === 'string' ? row.pulse_id : null
          const actorId = typeof row.user_id === 'string' ? row.user_id : null
          const reactionType = row.reaction_type
          if (!pulseId || !actorId || !isReactionKey(reactionType)) return
          reactionBatcher.push({
            type: 'reaction',
            key: `pulse-reaction:${pulseId}:${actorId}:${reactionType}`,
            payload: {
              kind: 'delta',
              pulseId,
              userId: actorId,
              reactionType,
              action: payload.eventType === 'DELETE' ? 'remove' : 'add',
            } satisfies ReactionBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'check_ins' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown> | null
          if (!row) return
          const venueId = typeof row.venue_id === 'string' ? row.venue_id : null
          const actorId = typeof row.user_id === 'string' ? row.user_id : null
          if (!venueId || !actorId) return
          const id = typeof row.id === 'string' ? row.id : `${venueId}:${actorId}`
          presenceBatcher.push({
            type: 'check_in',
            key: `check-in:${id}`,
            payload: {
              kind: 'check_in',
              id,
              venueId,
              userId: actorId,
              createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
              deleted: payload.eventType === 'DELETE' || Boolean(row.deleted_at),
            } satisfies PresenceBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'presence' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown> | null
          if (!row) return
          const venueId = typeof row.venue_id === 'string' ? row.venue_id : null
          const actorId = typeof row.user_id === 'string' ? row.user_id : null
          if (!venueId || !actorId) return
          presenceBatcher.push({
            type: 'presence',
            key: `presence:${venueId}:${actorId}`,
            payload: {
              kind: 'presence',
              id: typeof row.id === 'string' ? row.id : undefined,
              venueId,
              userId: actorId,
              checkedInAt: typeof row.checked_in_at === 'string' ? row.checked_in_at : undefined,
              leftAt: typeof row.left_at === 'string' ? row.left_at : null,
              visibility: typeof row.visibility === 'string' ? row.visibility : undefined,
              deleted: payload.eventType === 'DELETE',
            } satisfies PresenceBatchPayload,
            timestamp: Date.now(),
          })
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'follows' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown> | null
          if (!row) return
          const followerId = typeof row.follower_id === 'string' ? row.follower_id : null
          const targetKind = row.target_kind === 'user' || row.target_kind === 'venue'
            ? row.target_kind
            : null
          const targetId = targetKind === 'user'
            ? (typeof row.target_user_id === 'string' ? row.target_user_id : null)
            : (typeof row.target_venue_id === 'string' ? row.target_venue_id : null)
          if (!followerId || !targetKind || !targetId) return

          const removed = payload.eventType === 'DELETE' || Boolean(row.deleted_at)
          if (userId && followerId === userId) {
            callbacksRef.current?.onFollowChange?.({
              followerId,
              targetKind,
              targetId,
              removed,
            })
            if (targetKind === 'user') {
              void queryClient.invalidateQueries({ queryKey: socialKeys.friends(userId) })
            } else {
              void queryClient.invalidateQueries({ queryKey: socialKeys.following(userId) })
            }
          }
          trackPerformance('realtime_follow_event', 1)
        }
      )

    if (userId) {
      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const eventType = payload.eventType
          if (eventType === 'DELETE') {
            const oldRow = payload.old as Record<string, unknown> | null
            const deletedId = typeof oldRow?.id === 'string' ? oldRow.id : null
            queryClient.setQueryData<Notification[]>(
              notificationsQueryKey(userId),
              (old = []) => applyNotificationRealtimeEvent(old, 'DELETE', null, deletedId),
            )
          } else if (eventType === 'INSERT' || eventType === 'UPDATE') {
            const newRow = payload.new as unknown as NotificationRow | null
            if (!newRow || typeof newRow.id !== 'string') return
            const mapped = rowToNotification(newRow)
            queryClient.setQueryData<Notification[]>(
              notificationsQueryKey(userId),
              (old = []) => applyNotificationRealtimeEvent(old, eventType, mapped, null),
            )
          }
          trackPerformance('realtime_notification_event', 1)
        }
      )
    }

    channel.subscribe()
    channelRef.current = channel

    return () => {
      pulseBatcher.stop()
      reactionBatcher.stop()
      presenceBatcher.stop()
      channel.unsubscribe()
      channelRef.current = null
    }
  }, [enabled, userId])
}
