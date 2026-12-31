import { describe, expect, it } from 'vitest'
import {
  filterVenuesByLaunchedMarkets,
  getLaunchedMarketsFromEnv,
  isGeoGateEnabled,
  isPointInLaunchedMarket,
  isStagedMarketsOverrideEnabled,
  matchesLaunchedMarket,
  parseLaunchedCities,
} from '../geo-launch'
import { getLiveManifestMarkets } from '../market-rollout'

describe('parseLaunchedCities', () => {
  it('treats Seattle,WA as one market', () => {
    expect(parseLaunchedCities('Seattle,WA')).toEqual([
      { city: 'Seattle', state: 'WA', label: 'Seattle,WA' },
    ])
  })

  it('accepts a space after the comma', () => {
    expect(parseLaunchedCities('Seattle, WA')[0]).toMatchObject({ city: 'Seattle', state: 'WA' })
  })

  it('supports multiple markets separated by semicolons', () => {
    const markets = parseLaunchedCities('Seattle,WA;Portland,OR')
    expect(markets).toHaveLength(2)
    expect(markets[1]).toMatchObject({ city: 'Portland', state: 'OR' })
  })

  it('returns an empty allowlist when unset', () => {
    expect(parseLaunchedCities('')).toEqual([])
    expect(parseLaunchedCities(undefined)).toEqual([])
  })
})

describe('getLaunchedMarketsFromEnv (fail-closed manifest defaults)', () => {
  it('fails closed to live manifest markets when VITE_LAUNCHED_CITIES is empty or unset', () => {
    const live = getLiveManifestMarkets()
    expect(live).toHaveLength(10)
    expect(getLaunchedMarketsFromEnv('', { DEV: false })).toEqual(live)
    expect(getLaunchedMarketsFromEnv(undefined, { DEV: false })).toEqual(live)
  })

  it('ignores VITE_ALLOW_STAGED_MARKETS in production contexts', () => {
    expect(
      isStagedMarketsOverrideEnabled({
        VITE_ALLOW_STAGED_MARKETS: 'true',
        DEV: false,
        VITE_VISUAL_PREVIEW: 'false',
        VITE_E2E_AUTH_BYPASS: 'false',
      }),
    ).toBe(false)
    expect(
      getLaunchedMarketsFromEnv('', {
        VITE_ALLOW_STAGED_MARKETS: 'true',
        DEV: false,
      }),
    ).toHaveLength(10)
  })

  it('allows all 50 markets when VITE_ALLOW_STAGED_MARKETS=true in dev or preview', () => {
    const previewMarkets = getLaunchedMarketsFromEnv('', {
      VITE_ALLOW_STAGED_MARKETS: 'true',
      VITE_VISUAL_PREVIEW: 'true',
    })
    expect(previewMarkets).toHaveLength(50)
    expect(isGeoGateEnabled(previewMarkets)).toBe(false)

    const devMarkets = getLaunchedMarketsFromEnv('', {
      VITE_ALLOW_STAGED_MARKETS: 'true',
      DEV: true,
    })
    expect(devMarkets).toHaveLength(50)
  })
})

describe('matchesLaunchedMarket', () => {
  const seattle = parseLaunchedCities('Seattle,WA')

  it('matches Seattle venues by city and state', () => {
    expect(matchesLaunchedMarket({ city: 'Seattle', state: 'WA' }, seattle)).toBe(true)
    expect(matchesLaunchedMarket({ city: 'Portland', state: 'OR' }, seattle)).toBe(false)
    expect(matchesLaunchedMarket({ city: 'WA' }, seattle)).toBe(false)
  })

  it('fails closed to live manifest markets when markets array is empty', () => {
    expect(matchesLaunchedMarket({ city: 'Seattle', state: 'WA' }, [])).toBe(true)
    expect(matchesLaunchedMarket({ city: 'Bakersfield', state: 'CA' }, [])).toBe(false)

    const venues = [
      { id: '1', city: 'Seattle', state: 'WA' },
      { id: '2', city: 'Bakersfield', state: 'CA' },
    ]
    expect(filterVenuesByLaunchedMarkets(venues, []).map((v) => v.id)).toEqual(['1'])
    expect(isPointInLaunchedMarket('Seattle, WA', [])).toBe(true)
    expect(isPointInLaunchedMarket('Bakersfield, CA', [])).toBe(false)
  })

  it('filters a mixed catalog down to launched markets only', () => {
    const venues = [
      { id: '1', city: 'Seattle', state: 'WA' },
      { id: '2', city: 'New York', state: 'NY' },
    ]
    expect(filterVenuesByLaunchedMarkets(venues, seattle).map((venue) => venue.id)).toEqual(['1'])
  })

  it('gates a user whose nearest city is outside the launch set', () => {
    expect(isPointInLaunchedMarket('Seattle, WA', seattle)).toBe(true)
    expect(isPointInLaunchedMarket('Austin, TX', seattle)).toBe(false)
  })
})
