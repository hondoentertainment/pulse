import { describe, expect, it } from 'vitest'
import {
  COAST_CITIES,
  COAST_LAUNCH_CITIES_ENV,
  filterCoastCities,
  findNearestCoastCity,
  listSelectableCoastCities,
  partitionPopularCoastCities,
  resolveSelectedCoastCity,
} from '../coast-cities'
import { parseLaunchedCities } from '../geo-launch'

describe('coast index', () => {
  it('defaults to Seattle and lists the 50 largest cities', () => {
    expect(resolveSelectedCoastCity(null).key).toBe('seattle')
    expect(resolveSelectedCoastCity('miami').key).toBe('miami')
    expect(resolveSelectedCoastCity('sf').key).toBe('san-francisco')
    const open = listSelectableCoastCities([])
    expect(open.map((city) => city.key)).toEqual(expect.arrayContaining(['seattle', 'portland', 'san-francisco']))
    expect(open.some((city) => city.city === 'Los Angeles' || city.city === 'San Diego')).toBe(true)
    expect(COAST_CITIES).toHaveLength(50)
  })

  it('keeps an empty gate as no gate and wires Portland,OR and San Francisco,CA', () => {
    expect(listSelectableCoastCities(parseLaunchedCities(''))).toHaveLength(50)
    expect(listSelectableCoastCities(parseLaunchedCities(undefined))).toHaveLength(50)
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

describe('coast-cities helpers', () => {
  describe('findNearestCoastCity', () => {
    it('resolves nearest supported market using Haversine distance', () => {
      expect(findNearestCoastCity(30.2672, -97.7431)?.key).toBe('austin')
      expect(findNearestCoastCity(25.7907, -80.13)?.key).toBe('miami')
      expect(findNearestCoastCity(42.0451, -87.6877)?.key).toBe('chicago')
      expect(findNearestCoastCity(47.6101, -122.2015)?.key).toBe('seattle')
    })

    it('returns null for empty list or non-finite coordinates', () => {
      expect(findNearestCoastCity(30.2672, -97.7431, [])).toBeNull()
      expect(findNearestCoastCity(Number.NaN, -97.7431)).toBeNull()
      expect(findNearestCoastCity(30.2672, Number.POSITIVE_INFINITY)).toBeNull()
    })
  })

  describe('filterCoastCities', () => {
    it('returns all 50 cities when query is empty', () => {
      expect(filterCoastCities(COAST_CITIES, '')).toHaveLength(50)
      expect(filterCoastCities(COAST_CITIES, '   ')).toHaveLength(50)
    })

    it('filters by partial city name and prioritizes prefix matches', () => {
      const miamiMatches = filterCoastCities(COAST_CITIES, 'Mia')
      expect(miamiMatches[0]?.key).toBe('miami')
      expect(miamiMatches.some((c) => c.key === 'miami')).toBe(true)
    })

    it('filters by two-letter state abbreviation case-insensitively', () => {
      const txCities = filterCoastCities(COAST_CITIES, 'tx')
      const keys = txCities.map((c) => c.key)
      expect(keys).toContain('austin')
      expect(keys).toContain('houston')
      expect(keys).toContain('dallas')
      expect(keys).not.toContain('seattle')
    })
  })

  describe('partitionPopularCoastCities', () => {
    it('highlights top cities by rank without duplicating cities', () => {
      const { popular, other } = partitionPopularCoastCities(COAST_CITIES, 8)
      expect(popular).toHaveLength(8)
      expect(popular[0]?.key).toBe('new-york')
      expect(popular[1]?.key).toBe('los-angeles')
      expect(popular[2]?.key).toBe('chicago')
      expect(popular.length + other.length).toBe(COAST_CITIES.length)
      const uniqueKeys = new Set([...popular, ...other].map((c) => c.key))
      expect(uniqueKeys.size).toBe(COAST_CITIES.length)
    })
  })
})
