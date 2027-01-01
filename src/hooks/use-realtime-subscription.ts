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
import type { Pulse, Venue } from '@/lib/types'
import { trackPerformance } from '@/lib/analytics'
import { mapVenueLiveAggregate, mapVenueLiveReport } from '@/lib/supabase-api'
import type { LiveReport } from '@/lib/live-intelligence'
import { isLiveReview } from '@/lib/live-reviews'
import { stampVenuesFromLiveReviews } from '@/lib/map-live-reviews'
import { recordPulseReflection } from '@/lib/pulse-reflection'
import { track } from '@/lib/observability/analytics'
import { logger } from '@/lib/observability/logger'
import { breadcrumb } from '@/lib/sentry-bridge'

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
 * Flush handler for reactions — merges reaction updates into cached pulses.
 */
function handleReactionBatchFlush(batch: BatchFlush) {
  if (batch.events.length === 0) return
  const oldestTimestamp = Math.min(...batch.events.map(event => event.timestamp))

  queryClient.setQueryData<Pulse[]>(['pulses'], (old = []) => {
    const updates = new Map(batch.events.map(e => [e.key, e.payload as Partial<Pulse>]))
    
    return old.map(pulse => {
      const update = updates.get(pulse.id)
      if (!update) return pulse
      return { ...pulse, reactions: (update as Pulse).reactions ?? pulse.reactions }
    })
  })

  trackPerformance('realtime_reaction_batch_size', batch.events.length)
  trackPerformance('realtime_reaction_batch_lag_ms', Date.now() - oldestTimestamp)
  trackPerformance('realtime_reaction_batch_duration_ms', batch.batchDurationMs)
}

/**
 * Flush handler for presence — updates venue presence data in query cache.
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

  patchCityCatalogVenues(queryClient, (old) => {
    const updates = new Map(batch.events.map(event => [event.key, event.payload as Partial<Venue>]))
    if (!old.some(venue => updates.has(venue.id))) return old
    return old.map(venue => {
      const update = updates.get(venue.id)
      if (!update) return venue
      return {
        ...venue,
        pulseScore: update.pulseScore ?? venue.pulseScore,
        scoreVelocity: update.scoreVelocity ?? venue.scoreVelocity,
        lastPulseAt: update.lastPulseAt ?? venue.lastPulseAt,
      }
    })
  })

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
 */
export function useRealtimeSubscription(enabled = true) {
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)

  useEffect(() => {
    if (!enabled) return

    // Start all batchers
    pulseBatcher.start(handlePulseBatchFlush)
    reactionBatcher.start(handleReactionBatchFlush)
    presenceBatcher.start(handlePresenceBatchFlush)

    // Subscribe to Supabase Realtime
    const channel = supabase
      .channel('pulse-realtime')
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
            key: row.id as string,
            payload: {
              id: row.id,
              reactions: row.reactions || { fire: [], eyes: [], skull: [], lightning: [] },
            },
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
            type: 'presence',
            key: row.id as string,
            payload: {
              venueId: row.id,
              pulseScore: row.pulse_score,
              scoreVelocity: row.score_velocity,
              lastPulseAt: row.last_pulse_at,
            },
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
        { event: '*', schema: 'public', table: 'crew_tonight' },
        (payload) => {
          const row = (payload.new ?? payload.old) as { venue_id?: unknown } | null
          const venueId = typeof row?.venue_id === 'string' ? row.venue_id : null
          void queryClient.invalidateQueries({ queryKey: ['crew-tonight'] })
          void queryClient.invalidateQueries({
            queryKey: venueId ? ['crew-im-here', venueId] : ['crew-im-here'],
          })
          trackPerformance('realtime_crew_tonight', 1)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'venue_headings' },
        (payload) => {
          const row = (payload.new ?? payload.old) as { venue_id?: unknown } | null
          const venueId = typeof row?.venue_id === 'string' ? row.venue_id : null
          void queryClient.invalidateQueries({ queryKey: ['crew-tonight'] })
          void queryClient.invalidateQueries({
            queryKey: venueId ? ['venue-headings', venueId] : ['venue-headings'],
          })
          trackPerformance('realtime_venue_heading', 1)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'presence' },
        (payload) => {
          const row = (payload.new ?? payload.old) as { venue_id?: unknown } | null
          const venueId = typeof row?.venue_id === 'string' ? row.venue_id : null
          void queryClient.invalidateQueries({ queryKey: ['crew-tonight'] })
          void queryClient.invalidateQueries({
            queryKey: venueId ? ['crew-im-here', venueId] : ['crew-im-here'],
          })
          void queryClient.invalidateQueries({
            queryKey: venueId ? ['here-now', venueId] : ['here-now'],
          })
          trackPerformance('realtime_crew_presence', 1)
        }
      )
      .subscribe()

    channelRef.current = channel

    return () => {
      pulseBatcher.stop()
      reactionBatcher.stop()
      presenceBatcher.stop()
      channel.unsubscribe()
      channelRef.current = null
    }
  }, [enabled])
}
