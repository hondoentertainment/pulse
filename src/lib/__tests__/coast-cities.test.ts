import { describe, expect, it } from 'vitest'
import {
  COAST_CITIES,
  COAST_LAUNCH_CITIES_ENV,
  listSelectableCoastCities,
  resolveSelectedCoastCity,
} from '../coast-cities'
import { parseLaunchedCities } from '../geo-launch'
import { getAllManifestMarkets, getLiveManifestMarkets } from '../market-rollout'

describe('coast index', () => {
  it('defaults to Seattle and lists the 50 largest cities in COAST_CITIES', () => {
    expect(resolveSelectedCoastCity(null).key).toBe('seattle')
    expect(resolveSelectedCoastCity('miami').key).toBe('miami')
    expect(resolveSelectedCoastCity('sf').key).toBe('san-francisco')
    expect(COAST_CITIES).toHaveLength(50)

    const liveSelectable = listSelectableCoastCities([])
    expect(liveSelectable).toHaveLength(getLiveManifestMarkets().length)
    expect(liveSelectable.map((city) => city.key)).toEqual(
      expect.arrayContaining(['seattle', 'portland', 'san-francisco', 'new-york']),
    )
    expect(liveSelectable.some((city) => city.key === 'bakersfield')).toBe(false)
  })

  it('fails closed on an empty gate and wires Portland,OR and San Francisco,CA', () => {
    const expectedLiveCount = getLiveManifestMarkets().length
    expect(listSelectableCoastCities(parseLaunchedCities(''))).toHaveLength(expectedLiveCount)
    expect(listSelectableCoastCities(parseLaunchedCities(undefined))).toHaveLength(expectedLiveCount)
    expect(listSelectableCoastCities(getAllManifestMarkets())).toHaveLength(50)

    const launched = listSelectableCoastCities(parseLaunchedCities(COAST_LAUNCH_CITIES_ENV))
    expect(launched.map((city) => `${city.city},${city.state}`)).toEqual([
      'San Francisco,CA',
      'Seattle,WA',
      'Portland,OR',
    ])
    expect(listSelectableCoastCities(parseLaunchedCities('Seattle,WA')).map((city) => city.key)).toEqual(['seattle'])
    expect(parseLaunchedCities('Seattle,WA;Portland,OR;San Francisco,CA')[2]).toMatchObject({
      city: 'San Francisco',
      state: 'CA',
    })
  })
})
