/**
 * Versioned market rollout manifest helpers.
 *
 * Single source of truth for which of the 50 U.S. markets in `us-cities.ts`
 * are `staged`, `beta`, or `live`.
 */
import manifestData from './market-rollout-manifest.json' with { type: 'json' }

export type MarketLifecycleState = 'staged' | 'beta' | 'live'

export interface MarketReadinessBaseline {
  totalVenues: number
  rankableVenues: number
  hoursCoveragePct: number
  streetAddressCoveragePct: number
  wrongStateVenues: number
}

export interface MarketRolloutEntry {
  key: string
  city: string
  state: string
  status: MarketLifecycleState
  baseline: MarketReadinessBaseline
}

export interface MarketReadinessThresholds {
  minRankableVenues: number
  minHoursCoveragePct: number
  minStreetAddressCoveragePct: number
  maxWrongStateVenues: number
}

export interface MarketRolloutManifest {
  version: number
  thresholds: MarketReadinessThresholds
  markets: MarketRolloutEntry[]
}

export interface ManifestMarketRef {
  city: string
  state: string
  label: string
}

export const MARKET_ROLLOUT_MANIFEST = manifestData as MarketRolloutManifest

function toMarketRef(entry: MarketRolloutEntry): ManifestMarketRef {
  return {
    city: entry.city,
    state: entry.state,
    label: `${entry.city},${entry.state}`,
  }
}

export function getLiveManifestMarkets(): ManifestMarketRef[] {
  return MARKET_ROLLOUT_MANIFEST.markets
    .filter((entry) => entry.status === 'live')
    .map(toMarketRef)
}

export function getAllManifestMarkets(): ManifestMarketRef[] {
  return MARKET_ROLLOUT_MANIFEST.markets.map(toMarketRef)
}

export function getManifestMarketByKey(key: string | null | undefined): MarketRolloutEntry | null {
  const normalized = (key ?? '').trim().toLowerCase()
  if (!normalized) return null
  return MARKET_ROLLOUT_MANIFEST.markets.find((entry) => entry.key === normalized) ?? null
}

export function isManifestMarketLive(key: string | null | undefined): boolean {
  return getManifestMarketByKey(key)?.status === 'live'
}
