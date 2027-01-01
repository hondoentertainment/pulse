import type { EnergyRating, Pulse, Venue } from './types'

export const VERIFIED_SIGNAL_DECAY_MINUTES = 90
export const VERIFIED_SIGNAL_HIGH_CONFIDENCE_WINDOW_MINUTES = 15
export const VERIFIED_SIGNAL_STALE_CONFIDENCE_MINUTES = 45
export const VERIFIED_SIGNAL_CONFLICT_SPREAD = 50

export type VerifiedSignalConfidence = 'None' | 'Low' | 'Medium' | 'High'
export type VerifiedSignalTrend = 'Rising' | 'Falling' | 'Steady' | null

export interface VerifiedSignal {
  score: number | null
  label: 'Unknown' | 'Quiet' | 'Chill' | 'Buzzing' | 'Electric'
  minutes: number | null
  verified: number
  recentVerified: number
  conflicting: boolean
  confidence: VerifiedSignalConfidence
  trend: VerifiedSignalTrend
  count: number
  wait: number | null
  cover: number | null
  doorAge: number | null
  crowd: number | null
}

const ENERGY_WEIGHTS: Record<EnergyRating, number> = {
  dead: 0,
  chill: 35,
  buzzing: 65,
  electric: 100,
}

/**
 * Shared verified venue signal engine.
 *
 * Keeps the latest valid non-pending, non-hidden pulse per unique `userId`
 * within the decay window (default 90 minutes), weights GPS-verified pulses 2x,
 * detects rating conflicts, and gates High/Medium confidence on unique verified
 * reporters.
 */
export function computeVerifiedSignal(
  venue: Venue,
  pulses: readonly Pulse[],
  now: number,
  decayMinutes: number = VERIFIED_SIGNAL_DECAY_MINUTES,
): VerifiedSignal {
  const decayMs = decayMinutes * 60_000
  const valid = pulses
    .filter((p) => {
      const createdMs = Date.parse(p.createdAt)
      const age = now - createdMs
      const expiresMs = p.expiresAt ? Date.parse(p.expiresAt) : Number.POSITIVE_INFINITY
      return (
        p.venueId === venue.id &&
        !p.hiddenAt &&
        !p.uploadError &&
        !p.isPending &&
        age >= 0 &&
        age < decayMs &&
        expiresMs > now
      )
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  // One latest pulse per unique userId.
  const independent = [...new Map([...valid].reverse().map((p) => [p.userId, p])).values()]
  const verified = independent.filter((p) => p.locationVerified).length
  const recentVerified = independent.filter(
    (p) =>
      p.locationVerified &&
      now - Date.parse(p.createdAt) < VERIFIED_SIGNAL_HIGH_CONFIDENCE_WINDOW_MINUTES * 60_000,
  ).length

  let total = 0
  let weight = 0
  for (const p of independent) {
    const w = (p.locationVerified ? 2 : 1) * (1 - (now - Date.parse(p.createdAt)) / decayMs)
    total += ENERGY_WEIGHTS[p.energyRating] * w
    weight += w
  }

  const score = weight > 0 ? Math.round(total / weight) : null
  const label: VerifiedSignal['label'] =
    score === null
      ? 'Unknown'
      : score >= 83
        ? 'Electric'
        : score >= 50
          ? 'Buzzing'
          : score >= 18
            ? 'Chill'
            : 'Quiet'

  const minutes = valid.length ? Math.floor((now - Date.parse(valid[0].createdAt)) / 60_000) : null
  const spread = independent.map((p) => ENERGY_WEIGHTS[p.energyRating])
  const conflicting =
    spread.length >= 2 && Math.max(...spread) - Math.min(...spread) > VERIFIED_SIGNAL_CONFLICT_SPREAD

  const confidence: VerifiedSignalConfidence =
    minutes === null
      ? 'None'
      : minutes >= VERIFIED_SIGNAL_STALE_CONFIDENCE_MINUTES || conflicting
        ? 'Low'
        : recentVerified >= 3
          ? 'High'
          : independent.length >= 2 && verified >= 1
            ? 'Medium'
            : 'Low'

  const live = venue.liveSummary
  const age = now - Date.parse(live?.lastReportAt ?? '')
  const door = live && live.reportCount > 0 && age >= 0 && age < 30 * 60_000 ? live : null
  const trend: VerifiedSignalTrend =
    independent.length < 2 || venue.scoreVelocity == null
      ? null
      : venue.scoreVelocity > 1.2
        ? 'Rising'
        : venue.scoreVelocity < -1.2
          ? 'Falling'
          : 'Steady'

  return {
    score,
    label,
    minutes,
    verified,
    recentVerified,
    conflicting,
    confidence,
    trend,
    count: independent.length,
    wait: door?.waitTime ?? null,
    cover: door?.coverCharge ?? null,
    doorAge: door ? Math.floor(age / 60_000) : null,
    crowd: door && (door.hasCrowdMeasurement ?? door.crowdLevel > 0) ? door.crowdLevel : null,
  }
}

export function toLowerConfidence(confidence: VerifiedSignalConfidence): 'low' | 'medium' | 'high' {
  if (confidence === 'High') return 'high'
  if (confidence === 'Medium') return 'medium'
  return 'low'
}
