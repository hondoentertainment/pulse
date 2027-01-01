/**
 * Versioned VenueSignal engine (P0-5).
 *
 * Unifies pulse reports and live intel into one decayed, confidence-weighted
 * signal. Every output carries `model_configuration.version` so clients can
 * reject stale models. Computation is synchronous so a 30s poll / realtime
 * fan-out stays inside the propagation SLA.
 */

import { getEnergyLabel } from './pulse-engine'
import type { LiveReport, VenueLiveData } from './live-intelligence'
import { getVenueLiveDataFromReports } from './live-intelligence'
import type { Pulse, Venue } from './types'
import { computeVerifiedSignal, toLowerConfidence, type VerifiedSignal } from './verified-signal'

export const VENUE_SIGNAL_MODEL_VERSION = 'venue-signal.v2'
export const SIGNAL_PROPAGATION_SLA_MS = 30_000

export type VenueSignalConfidence = 'low' | 'medium' | 'high'
export type VenueSignalTrend = 'rising' | 'steady' | 'falling' | 'unknown'
export type VenueSignalSource = 'pulse' | 'live_intel' | 'curated_seed'

export interface VenueSignalModelConfiguration {
  version: string
  pulseDecayMinutes: number
  liveIntelDecayMinutes: number
  propagationSlaMs: number
  pulseWeight: number
  liveIntelWeight: number
  risingVelocityThreshold: number
  fallingVelocityThreshold: number
}

export const DEFAULT_VENUE_SIGNAL_MODEL: VenueSignalModelConfiguration = {
  version: VENUE_SIGNAL_MODEL_VERSION,
  pulseDecayMinutes: 90,
  liveIntelDecayMinutes: 30,
  propagationSlaMs: SIGNAL_PROPAGATION_SLA_MS,
  pulseWeight: 0.62,
  liveIntelWeight: 0.38,
  risingVelocityThreshold: 1.2,
  fallingVelocityThreshold: -1.2,
}

export interface VenueSignalSourceMix {
  pulses: number
  liveReports: number
  curatedSeed: boolean
  sources: VenueSignalSource[]
}

export interface VenueSignal {
  venueId: string
  model_configuration: VenueSignalModelConfiguration
  energyScore: number
  energyLabel: string
  confidence: VenueSignalConfidence
  trend: VenueSignalTrend
  freshnessMinutes: number | null
  sourceMix: VenueSignalSourceMix
  friction: {
    waitMinutes: number | null
    lineStatus: VenueLiveData['doorMode']['lineStatus'] | null
    coverCharge: number | null
    label: string
  }
  computedAt: string
  withinPropagationSla: boolean
  /** Count of GPS-verified unique pulse reporters in the active window. */
  verifiedReporters?: number
  /** Underlying unified verified signal output for consumers like VenuePage. */
  verifiedSignal?: VerifiedSignal
}

export type ComputedVenueSignal = VenueSignal & {
  verifiedReporters: number
  verifiedSignal: VerifiedSignal
}

export interface ComputeVenueSignalInput {
  venue: Venue
  pulses?: Pulse[]
  liveReports?: LiveReport[]
  liveData?: VenueLiveData | null
  now?: Date
  model?: VenueSignalModelConfiguration
  ingestedAt?: Date
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function minutesSince(timestamp: string | undefined | null, nowMs: number): number | null {
  if (!timestamp) return null
  const time = new Date(timestamp).getTime()
  if (!Number.isFinite(time)) return null
  return Math.max(0, (nowMs - time) / 60_000)
}

function decayFactor(ageMinutes: number | null, decayMinutes: number): number {
  if (ageMinutes === null) return 1
  if (ageMinutes >= decayMinutes) return 0
  return 1 - ageMinutes / decayMinutes
}

function liveIntelScore(liveData: VenueLiveData | null): number {
  if (!liveData) return 0
  const crowd = liveData.crowdLevel || 0
  const waitPenalty =
    liveData.waitTime === null ? 0 : liveData.waitTime <= 5 ? 8 : liveData.waitTime <= 15 ? 0 : -12
  return clamp(crowd + waitPenalty, 0, 100)
}

function uniqueLiveReportCount(reports: LiveReport[], nowMs: number, decayMinutes: number): number {
  const cutoff = nowMs - decayMinutes * 60_000
  const seen = new Set<string>()
  let anonymous = 0
  for (const report of reports) {
    const createdMs = Date.parse(report.createdAt)
    if (!Number.isFinite(createdMs) || createdMs < cutoff || createdMs > nowMs) continue
    if (report.userId) {
      seen.add(`${report.userId}:${report.type}`)
    } else {
      anonymous++
    }
  }
  return seen.size + anonymous
}

function computeTrend(venue: Venue, verifiedSignal: VerifiedSignal, pulses: Pulse[], nowMs: number): VenueSignalTrend {
  if (verifiedSignal.trend === 'Rising') return 'rising'
  if (verifiedSignal.trend === 'Falling') return 'falling'
  if (verifiedSignal.trend === 'Steady') return 'steady'

  if (typeof venue.scoreVelocity === 'number') {
    if (venue.scoreVelocity >= DEFAULT_VENUE_SIGNAL_MODEL.risingVelocityThreshold) return 'rising'
    if (venue.scoreVelocity <= DEFAULT_VENUE_SIGNAL_MODEL.fallingVelocityThreshold) return 'falling'
    if (verifiedSignal.count > 0 || venue.scoreVelocity !== 0) return 'steady'
  }

  const recent = pulses
    .map((pulse) => new Date(pulse.createdAt).getTime())
    .filter((time) => Number.isFinite(time) && nowMs - time <= 90 * 60_000)
    .sort((a, b) => a - b)

  if (recent.length < 2) return 'unknown'
  const midpoint = recent[0] + (recent[recent.length - 1] - recent[0]) / 2
  const firstHalf = recent.filter((time) => time <= midpoint).length
  const secondHalf = recent.length - firstHalf
  if (secondHalf >= firstHalf + 2) return 'rising'
  if (firstHalf >= secondHalf + 2) return 'falling'
  return 'steady'
}

function inferLineStatus(waitMinutes: number | null): VenueSignal['friction']['lineStatus'] {
  if (waitMinutes === null) return null
  if (waitMinutes <= 5) return 'walk-right-in'
  if (waitMinutes <= 15) return 'moving'
  if (waitMinutes <= 30) return 'slow'
  return 'door-risk'
}

function frictionLabel(
  liveData: VenueLiveData | null,
  summary?: Venue['liveSummary'],
): VenueSignal['friction'] {
  const wait = liveData?.waitTime ?? summary?.waitTime ?? null
  const cover = liveData?.coverCharge ?? summary?.coverCharge ?? null
  if (wait === null && cover === null) {
    return { waitMinutes: null, lineStatus: null, coverCharge: null, label: 'Door friction unknown' }
  }

  const parts: string[] = []
  if (wait === 0) parts.push('No wait')
  else if (wait !== null) parts.push(`~${wait} min door`)
  if (cover === 0) parts.push('No cover')
  else if (cover !== null) parts.push(`$${cover} cover`)

  return {
    waitMinutes: wait,
    lineStatus: liveData?.doorMode.lineStatus ?? inferLineStatus(wait),
    coverCharge: cover,
    label: parts.join(' · ') || 'Door friction unknown',
  }
}

export function computeVenueSignal(input: ComputeVenueSignalInput): ComputedVenueSignal {
  const model = input.model ?? DEFAULT_VENUE_SIGNAL_MODEL
  const now = input.now ?? new Date()
  const nowMs = now.getTime()
  const pulses = (input.pulses ?? []).filter((pulse) => pulse.venueId === input.venue.id)
  const liveReports = (input.liveReports ?? []).filter((report) => report.venueId === input.venue.id)
  const liveData = input.liveData ?? (liveReports.length > 0 ? getVenueLiveDataFromReports(input.venue.id, liveReports) : null)

  const verifiedSignal = computeVerifiedSignal(input.venue, pulses, nowMs, model.pulseDecayMinutes)
  const dedupedLiveReportCount = uniqueLiveReportCount(liveReports, nowMs, model.liveIntelDecayMinutes)

  const intelScore = liveIntelScore(liveData) * decayFactor(
    minutesSince(
      input.venue.liveSummary?.lastReportAt ?? input.venue.liveSummary?.updatedAt ?? liveData?.lastUpdated,
      nowMs,
    ),
    model.liveIntelDecayMinutes,
  )

  const energyScore = verifiedSignal.score !== null
    ? clamp(verifiedSignal.score, 0, 100)
    : dedupedLiveReportCount > 0
      ? clamp(Math.round(intelScore), 0, 100)
      : 0

  const energyLabel = verifiedSignal.score !== null
    ? verifiedSignal.label
    : energyScore > 0
      ? getEnergyLabel(energyScore)
      : 'Unknown'

  const pulseFreshness = verifiedSignal.minutes ?? minutesSince(input.venue.lastPulseAt, nowMs)
  const liveFreshness = minutesSince(
    input.venue.liveSummary?.lastReportAt ?? input.venue.liveSummary?.updatedAt ?? liveData?.lastUpdated,
    nowMs,
  )
  const freshnessMinutes = [pulseFreshness, liveFreshness]
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b)[0] ?? null

  const curatedSeed = input.venue.seeded === true || input.venue.inventorySource === 'curated-seed'
  const sources: VenueSignalSource[] = []
  if (verifiedSignal.count > 0) sources.push('pulse')
  if (liveReports.length > 0 || (liveData?.crowdLevel ?? 0) > 0 || (liveData?.waitTime !== null && liveData?.waitTime !== undefined)) {
    if (liveReports.length > 0 || (input.venue.liveSummary?.reportCount ?? 0) > 0) sources.push('live_intel')
  }
  if (sources.length === 0 && curatedSeed) sources.push('curated_seed')

  const computedAt = now.toISOString()
  const ingestedAt = input.ingestedAt?.getTime() ?? nowMs

  return {
    venueId: input.venue.id,
    model_configuration: model,
    energyScore,
    energyLabel,
    confidence: toLowerConfidence(verifiedSignal.confidence),
    trend: computeTrend(input.venue, verifiedSignal, pulses, nowMs),
    freshnessMinutes: freshnessMinutes === null ? null : Math.round(freshnessMinutes),
    sourceMix: {
      pulses: verifiedSignal.count,
      liveReports: dedupedLiveReportCount,
      curatedSeed,
      sources,
    },
    friction: frictionLabel(liveData, input.venue.liveSummary),
    computedAt,
    withinPropagationSla: nowMs - ingestedAt <= model.propagationSlaMs,
    verifiedReporters: verifiedSignal.verified,
    verifiedSignal,
  }
}

export function isSignalWithinPropagationSla(
  computedAt: string,
  ingestedAt: string,
  slaMs: number = SIGNAL_PROPAGATION_SLA_MS,
): boolean {
  return new Date(computedAt).getTime() - new Date(ingestedAt).getTime() <= slaMs
}
