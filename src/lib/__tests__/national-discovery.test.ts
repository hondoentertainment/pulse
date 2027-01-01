import { describe, it, expect } from 'vitest'
import { clock, signal, rankCity } from '../discovery'
import { loadCityCuratedCatalog, coastCityKeyForVenueId } from '../city-catalog'
import { hasValidCatalogCoords } from '../catalog-quality'
import { COAST_CITIES } from '../coast-cities'
import { isOpenNow } from '../open-now'
import type { Pulse, Venue } from '../types'

const now = new Date('2026-12-12T05:15:00Z')
const v: Venue = {
  id: 'a',
  name: 'Music Hall',
  city: 'Seattle',
  state: 'WA',
  location: { lat: 47.6, lng: -122.3, address: 'A' },
  pulseScore: 99,
}
function report(by: string, age: number, rating: Pulse['energyRating'] = 'electric'): Pulse {
  return {
    userId: by,
    venueId: 'a',
    createdAt: new Date(+now - age * 60000).toISOString(),
    expiresAt: new Date(+now + (90 - age) * 60000).toISOString(),
    locationVerified: true,
    energyRating: rating,
  } as Pulse
}
describe('national discovery', () => {
  it('loads every city offline with resolvable stable IDs and no claimed live energy', async () => {
    const ids = new Set<string>()
    for (const city of COAST_CITIES) {
      const rows = await loadCityCuratedCatalog(city.key)
      expect(rows.length).toBeGreaterThanOrEqual(3)
      if (city.key === 'seattle') {
        expect(rows.length).toBeGreaterThanOrEqual(400)
      } else {
        expect(rows.length).toBeGreaterThanOrEqual(15)
      }
      for (const row of rows) {
        expect(row.city).toBe(city.city)
        expect(row.state).toBe(city.state)
        expect(ids.has(row.id)).toBe(false)
        ids.add(row.id)
        if (!['seattle', 'san-francisco', 'portland'].includes(city.key)) {
          expect(coastCityKeyForVenueId(row.id)).toBe(city.key)
          expect(row.pulseScore).toBe(0)
        }
        expect(signal(row, [], +now).score).toBeNull()
      }
    }
    expect(COAST_CITIES.map((c) => c.rank)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
    expect(COAST_CITIES[49]?.name).toBe('Aurora, CO')
  }, 20000)
  it('never treats stale, pending, hidden or future evidence as quiet', () => {
    expect(
      signal(
        v,
        [
          report('1', 90),
          report('2', -2),
          { ...report('3', 1), isPending: true },
          { ...report('4', 1), hiddenAt: now.toISOString() },
          { ...report('5', 2), expiresAt: now.toISOString() },
        ],
        +now,
      ),
    ).toMatchObject({ score: null, label: 'Unknown', count: 0, confidence: 'None' })
    expect(signal(v, [report('a', 5, 'dead')], +now)).toMatchObject({
      score: 0,
      label: 'Quiet',
      confidence: 'Low',
    })
  })
  it('counts each reporter once and reduces confidence on conflict', () => {
    const reports = [report('1', 2), report('2', 4), report('3', 5), report('3', 10, 'dead')]
    expect(signal(v, reports, +now)).toMatchObject({ score: 100, verified: 3, confidence: 'High' })
    expect(signal(v, [...reports, report('4', 5, 'dead')], +now).confidence).toBe('Low')
  })
  it('respects city hours across midnight and zone boundaries', () => {
    const club = { hours: { friday: '5pm-2am' } }
    expect(isOpenNow(club, now, 'America/New_York')).toBe(true)
    expect(isOpenNow(club, new Date(+now + 7200000), 'America/New_York')).toBe(false)
    expect(isOpenNow(club, new Date(+now + 7200000), 'America/Los_Angeles')).toBe(true)
    expect(clock(now, 'America/Phoenix').h).toBe(22)
  })
  it('prefers declared taste and keeps event evidence out of live ratings', () => {
    const rows = rankCity(
      [{ ...v, id: 'b', name: 'A Club', category: 'Nightclub' }, v],
      [],
      [{ id: 'event', title: 'Jazz', date: null, startsAt: now.toISOString(), endsAt: null, venueId: 'a' }],
      now,
      'America/Los_Angeles',
      { favoriteCategories: ['live-music'], preferredTimes: ['nightlife'] },
      [],
    )
    expect(rows[0]).toMatchObject({
      match: 'live-music',
      prediction: 'Show starts within an hour',
      info: { score: null },
    })
  })
  it('distinguishes free entry and no wait from missing data and expires them', () => {
    const venue = {
      ...v,
      liveSummary: { reportCount: 2, lastReportAt: now.toISOString(), coverCharge: 0, waitTime: 0 },
    } as Venue
    expect(signal(venue, [], +now)).toMatchObject({ cover: 0, wait: 0, score: null })
    expect(signal(venue, [], +now + 1800000)).toMatchObject({ cover: null, wait: null })
  })

  it('contains zero foreign venues and zero cross-city duplicates within 100m across all 49 national directories', async () => {
    const normalize = (value: string) =>
      value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/['’]/g, '')
        .replace(/^the\s+/, '')
        .replace(/\b(company|co|incorporated|inc|llc|ltd)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    const haversineM = (aLat: number, aLng: number, bLat: number, bLng: number) => {
      const toRad = (deg: number) => (deg * Math.PI) / 180
      const dLat = toRad(bLat - aLat)
      const dLng = toRad(bLng - aLng)
      const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
      return 6371000 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
    }

    const byName = new Map<string, Array<{ cityKey: string; id: string; lat: number; lng: number }>>()
    for (const city of COAST_CITIES) {
      if (city.key === 'seattle') continue
      const rows = await loadCityCuratedCatalog(city.key)
      for (const row of rows) {
        expect(hasValidCatalogCoords(row), `${city.key}:${row.name} (${row.location.lat}, ${row.location.lng})`).toBe(true)
        const key = normalize(row.name)
        const list = byName.get(key) ?? []
        list.push({ cityKey: city.key, id: row.id, lat: row.location.lat, lng: row.location.lng })
        byName.set(key, list)
      }
    }

    const crossCityDuplicates: string[] = []
    for (const [name, entries] of byName.entries()) {
      if (entries.length < 2) continue
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          if (entries[i].cityKey === entries[j].cityKey) continue
          if (haversineM(entries[i].lat, entries[i].lng, entries[j].lat, entries[j].lng) <= 100) {
            crossCityDuplicates.push(`${name}: ${entries[i].cityKey} vs ${entries[j].cityKey}`)
          }
        }
      }
    }
    expect(crossCityDuplicates).toEqual([])
  }, 20000)
})
