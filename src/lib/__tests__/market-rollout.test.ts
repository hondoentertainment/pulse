import { describe, expect, it } from 'vitest'
import {
  getAllManifestMarkets,
  getLiveManifestMarkets,
  getManifestMarketByKey,
  isManifestMarketLive,
  MARKET_ROLLOUT_MANIFEST,
} from '../market-rollout'
import { US_CITIES } from '../us-cities'

describe('market-rollout manifest', () => {
  it('tracks all 50 cities from us-cities.ts with valid lifecycle states', () => {
    expect(MARKET_ROLLOUT_MANIFEST.version).toBe(1)
    expect(MARKET_ROLLOUT_MANIFEST.markets).toHaveLength(50)
    expect(getAllManifestMarkets()).toHaveLength(50)

    const manifestKeys = MARKET_ROLLOUT_MANIFEST.markets.map((m) => m.key)
    const usKeys = US_CITIES.map((c) => c.key)
    expect(manifestKeys).toEqual(usKeys)
  })

  it('marks the 10 ready markets as live and keeps sparse cities staged', () => {
    const live = getLiveManifestMarkets()
    expect(live.map((m) => m.city)).toEqual([
      'New York',
      'San Francisco',
      'Seattle',
      'Denver',
      'Washington',
      'Boston',
      'Portland',
      'Milwaukee',
      'Oakland',
      'Minneapolis',
    ])

    expect(isManifestMarketLive('seattle')).toBe(true)
    expect(isManifestMarketLive('bakersfield')).toBe(false)
    expect(getManifestMarketByKey('bakersfield')?.status).toBe('staged')
    expect(getManifestMarketByKey('bakersfield')?.baseline.rankableVenues).toBeLessThan(100)
  })
})
