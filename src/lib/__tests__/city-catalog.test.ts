import { describe, expect, it } from 'vitest'
import type { Venue } from '../types'
import {
  cityColdStartSplit,
  coastCityKeyForVenueId,
  findWritableVenue,
  loadCityCatalog,
  loadCityCuratedCatalog,
  mergeCuratedWithServer,
} from '../city-catalog'
import { indexedLaunchUuid, PORTLAND_LAUNCH_UUID_PREFIX, SAN_FRANCISCO_LAUNCH_UUID_PREFIX } from '../coast-venue-ids'
import { getPortlandLaunchVenues } from '../portland-launch-venues'
import { getSanFranciscoLaunchVenues } from '../san-francisco-launch-venues'
import { getSeattleLaunchVenues } from '../seattle-launch-venues'

function venue(partial: Partial<Venue> & Pick<Venue, 'id' | 'name' | 'city' | 'state'>): Venue {
  return {
    location: { lat: 0, lng: 0, address: '' },
    pulseScore: 0,
    ...partial,
  }
}

describe('loadCityCatalog', () => {
  it('loads Seattle launch rooms plus the OSM directory when the server is absent', async () => {
    const rows = await loadCityCuratedCatalog('seattle')
    const launch = getSeattleLaunchVenues()
    expect(rows.slice(0, launch.length).map((row) => row.id)).toEqual(launch.map((row) => row.id))
    expect(rows.length).toBeGreaterThanOrEqual(launch.length + 400)
    expect(rows.some((row) => row.inventorySource === 'osm')).toBe(true)
    expect(rows.every((row) => row.city === 'Seattle' && row.pulseScore === 0)).toBe(true)
  })

  it('opens on Seattle curated rooms and does not ask for Portland or San Francisco', async () => {
    const seen: string[] = []
    const result = await loadCityCatalog('seattle', {
      hasServer: true,
      loadCurated: async (key) => {
        seen.push(key)
        return key === 'seattle' ? getSeattleLaunchVenues() : []
      },
      fetchSeattle: async () => [],
      fetchCity: async () => {
        throw new Error('other city fetch')
      },
    })
    expect(seen).toEqual(['seattle'])
    expect(result.usedFallback).toBe(true)
    expect(result.venues.every((row) => row.city === 'Seattle')).toBe(true)
    expect(cityColdStartSplit(result.venues).deferred).toEqual([])
  })

  it('returns no unseeded local rooms for Portland when Supabase is configured and returns empty', async () => {
    const seen: string[] = []
    let seattleFetched = false
    let cityQuery: string | null = null
    const result = await loadCityCatalog('portland', {
      hasServer: true,
      loadCurated: async (key) => {
        seen.push(key)
        return key === 'portland' ? getPortlandLaunchVenues() : []
      },
      fetchSeattle: async () => {
        seattleFetched = true
        return getSeattleLaunchVenues()
      },
      fetchCity: async (city, state) => {
        cityQuery = `${city},${state}`
        return []
      },
    })
    expect(seen).toEqual([])
    expect(seattleFetched).toBe(false)
    expect(cityQuery).toBe('Portland,OR')
    expect(result.usedFallback).toBe(false)
    expect(result.venues).toEqual([])
  })

  it('returns only server-backed San Francisco rooms without appending unseeded local fixtures and preserves cold-start split', async () => {
    const curated = getSanFranciscoLaunchVenues()
    const serverCurated = curated[0]
    const osm = venue({
      id: 'sf-osm-1',
      name: 'Uncurated Room',
      city: 'San Francisco',
      state: 'CA',
      inventorySource: 'osm',
      seeded: true,
    })
    let curatedLoaded = false
    const result = await loadCityCatalog('san-francisco', {
      hasServer: true,
      loadCurated: async () => {
        curatedLoaded = true
        return curated
      },
      fetchSeattle: async () => {
        throw new Error('seattle fetch')
      },
      fetchCity: async () => [serverCurated, osm, venue({
        id: 'pdx-stray',
        name: 'Stray',
        city: 'Portland',
        state: 'OR',
      })],
    })
    expect(curatedLoaded).toBe(false)
    expect(result.venues.map((row) => row.id)).toEqual([serverCurated.id, 'sf-osm-1'])
    expect(result.venues.every((row) => row.city === 'San Francisco')).toBe(true)
    const split = cityColdStartSplit(result.venues)
    expect(split.launch.map((row) => row.id)).toEqual([serverCurated.id])
    expect(split.deferred.map((row) => row.id)).toEqual(['sf-osm-1'])
  })

  it('omits unseeded local national-directory fixtures when Supabase returns a partial city subset or null', async () => {
    const seededServerVenue = venue({
      id: 'f55a2bdc-b302-5e80-83f1-977de9bda7d1',
      name: '1 2 3 Burger Shot Beer',
      city: 'New York',
      state: 'NY',
      inventorySource: 'osm',
      seeded: true,
      location: { lat: 40.764845, lng: -73.991463, address: '738 10th Avenue, New York, NY' },
    })
    let curatedLoaded = false
    const partial = await loadCityCatalog('new-york', {
      hasServer: true,
      loadCurated: async () => {
        curatedLoaded = true
        return [
          seededServerVenue,
          venue({ id: 'f55a2bdc-ghost', name: 'Unseeded Ghost Bar', city: 'New York', state: 'NY' }),
        ]
      },
      fetchCity: async () => [seededServerVenue],
    })
    expect(curatedLoaded).toBe(false)
    expect(partial.venues.map((row) => row.id)).toEqual([seededServerVenue.id])
    expect(partial.usedFallback).toBe(false)

    const serverError = await loadCityCatalog('new-york', {
      hasServer: true,
      loadCurated: async () => {
        curatedLoaded = true
        return [seededServerVenue]
      },
      fetchCity: async () => null,
    })
    expect(curatedLoaded).toBe(false)
    expect(serverError.venues).toEqual([])
    expect(serverError.usedFallback).toBe(false)
  })

  it('loads local national-directory JSON fixtures when Supabase is not configured', async () => {
    let fetchCityCalled = false
    const result = await loadCityCatalog('el-paso', {
      hasServer: false,
      fetchCity: async () => {
        fetchCityCalled = true
        return []
      },
    })
    expect(fetchCityCalled).toBe(false)
    expect(result.usedFallback).toBe(false)
    expect(result.venues.length).toBeGreaterThan(0)
    expect(result.venues.every((row) => row.city === 'El Paso' && row.state === 'TX')).toBe(true)
  })

  it('keeps Seattle server rows and still partitions curated ahead of OSM', async () => {
    const curated = getSeattleLaunchVenues().slice(0, 1)
    const server = [
      ...curated,
      venue({
        id: 'osm-1',
        name: 'OSM Bar',
        city: 'Seattle',
        state: 'WA',
        inventorySource: 'osm',
        seeded: true,
      }),
      venue({
        id: 'pdx-1',
        name: 'Crystal Ballroom',
        city: 'Portland',
        state: 'OR',
        inventorySource: 'curated-seed',
        seeded: true,
      }),
    ]
    const result = await loadCityCatalog('seattle', {
      hasServer: true,
      loadCurated: async () => curated,
      fetchSeattle: async () => server,
    })
    expect(result.venues.map((row) => row.id)).toEqual([curated[0].id, 'osm-1'])
    const split = cityColdStartSplit(result.venues)
    expect(split.launch.map((row) => row.id)).toEqual([curated[0].id])
    expect(split.deferred.map((row) => row.id)).toEqual(['osm-1'])
  })

  it('resolves a shared venue id to one city', () => {
    expect(coastCityKeyForVenueId('pdx-crystal-ballroom')).toBe('portland')
    expect(coastCityKeyForVenueId('sf-chapel')).toBe('san-francisco')
    expect(coastCityKeyForVenueId(indexedLaunchUuid(PORTLAND_LAUNCH_UUID_PREFIX, 0))).toBe('portland')
    expect(coastCityKeyForVenueId(indexedLaunchUuid(SAN_FRANCISCO_LAUNCH_UUID_PREFIX, 0))).toBe('san-francisco')
    expect(coastCityKeyForVenueId('venue-1')).toBe('seattle')
    expect(coastCityKeyForVenueId('la-exchange')).toBeNull()
    const crystal = getPortlandLaunchVenues()[0]
    expect(findWritableVenue([crystal], 'pdx-crystal-ballroom')?.id).toBe(crystal.id)
    expect(findWritableVenue([crystal], crystal.id)?.catalogSlug).toBe('pdx-crystal-ballroom')
    expect(mergeCuratedWithServer(
      [venue({ id: 'a', name: 'Crystal Ballroom', city: 'Portland', state: 'OR' })],
      [venue({ id: 'b', name: 'Crystal Ballroom', city: 'Portland', state: 'OR', pulseScore: 4 })],
    ).map((row) => row.id)).toEqual(['b'])
  })

  it('fills missing server hours from the catalog, but never guesses between branches', () => {
    const hours = { friday: '5:00 PM - 2:00 AM' }
    const row = (id: string, name: string, extra = {}) =>
      venue({ id, name, city: 'Portland', state: 'OR', ...extra })
    const merged = mergeCuratedWithServer(
      [row('a', 'Solo', { hours }), row('b', 'Chain', { hours }), row('c', 'Chain'), row('d', 'Kept', { hours })],
      [row('x', 'Solo'), row('y', 'Chain'), row('z', 'Kept', { hours: { friday: 'Closed' } })],
    )
    expect(merged.map((r) => [r.id, r.hours?.friday])).toEqual([
      ['x', '5:00 PM - 2:00 AM'], ['y', undefined], ['z', 'Closed'],
    ])
  })
})
