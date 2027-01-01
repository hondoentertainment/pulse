import { describe, expect, it } from 'vitest'
import type { Pulse, Venue } from '../types'
import { LAST_NIGHT_EMPTY, lastNightDateKey, listLastNightRooms } from '../last-night'

function venue(id: string, name = id): Venue {
  return {
    id,
    name,
    location: { lat: 47.61, lng: -122.32, address: 'Pike' },
    pulseScore: 0,
  }
}

function pulse(overrides: Partial<Pulse> = {}): Pulse {
  return {
    id: 'p1',
    userId: 'me',
    venueId: 'neumos',
    photos: [],
    energyRating: 'chill',
    createdAt: '2026-09-14T04:00:00.000Z',
    expiresAt: '2026-09-14T05:30:00.000Z',
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    ...overrides,
  }
}

describe('last night', () => {
  it('recaps rooms the user pulsed, pinned, or was here — honest empty otherwise', () => {
    const now = new Date('2026-09-14T18:00:00.000Z')
    expect(lastNightDateKey(now)).toBe('2026-09-13')
    const rooms = listLastNightRooms({
      venues: [venue('neumos', 'Neumos'), venue('barrio', 'Barrio')],
      pulses: [pulse()],
      userId: 'me',
      pinnedVenueIds: ['barrio'],
      presence: [{
        venueId: 'neumos',
        userId: 'me',
        checkedInAt: '2026-09-14T04:30:00.000Z',
      }],
      now,
    })
    expect(rooms.map((row) => row.venue.id).sort()).toEqual(['barrio', 'neumos'])
    expect(rooms.find((row) => row.venue.id === 'neumos')?.reasons).toEqual(['pulsed', 'here'])
    expect(listLastNightRooms({
      venues: [venue('neumos')],
      pulses: [],
      userId: 'me',
      now,
    })).toEqual([])
    expect(LAST_NIGHT_EMPTY).toMatch(/No rooms/)
  })

  it('evaluates last-night date boundaries in the active market timezone', () => {
    // 2026-09-14T05:00:00Z = 2026-09-14 01:00 EDT in New York (last night = 2026-09-13)
    // and 2026-09-13 22:00 PDT in Seattle (last night = 2026-09-12)
    const now = new Date('2026-09-14T05:00:00.000Z')
    expect(lastNightDateKey(now, 'America/New_York')).toBe('2026-09-13')
    expect(lastNightDateKey(now, 'America/Los_Angeles')).toBe('2026-09-12')

    const nyVenue: Venue = {
      ...venue('ny-1', 'Elsewhere'),
      city: 'New York',
      location: { lat: 40.736, lng: -73.99, address: 'Brooklyn' },
    }
    const nyPulse = pulse({
      venueId: 'ny-1',
      createdAt: '2026-09-14T02:00:00.000Z', // 10 PM EDT on 2026-09-13
    })
    const nyRooms = listLastNightRooms({
      venues: [nyVenue],
      pulses: [nyPulse],
      userId: 'me',
      now,
    })
    expect(nyRooms.map((r) => r.venue.id)).toEqual(['ny-1'])
  })
})
