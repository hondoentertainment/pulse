import { describe, expect, it } from 'vitest'
import { calculateRealisticPulseScore } from '../real-data-engine'
import { localHour } from '../market-timezone'
import { US_CITIES } from '../us-cities'
import type { Venue } from '../types'

function makeCityVenue(city: (typeof US_CITIES)[number], category = 'Nightclub'): Venue {
  return {
    id: `venue-${city.key}`,
    name: `${city.city} Club`,
    city: city.city,
    state: city.state,
    category,
    location: { lat: city.lat, lng: city.lng, address: `${city.city}, ${city.state}` },
    pulseScore: 0,
  }
}

describe('calculateRealisticPulseScore timezone awareness', () => {
  it('scores all 50 US markets using local IANA hours in both January (ST) and July (DST)', () => {
    // Compare a club's score at 11 PM local vs 10 AM local in both January and July
    const janBase = new Date('2026-01-17T00:00:00.000Z') // Saturday UTC
    const julBase = new Date('2026-07-18T00:00:00.000Z') // Saturday UTC

    const findUtcForLocalHour = (base: Date, timeZone: string, targetHour: number): Date => {
      for (let h = 0; h < 24; h += 1) {
        const candidate = new Date(base.getTime() + h * 60 * 60 * 1000)
        if (localHour(candidate, timeZone) === targetHour) return candidate
      }
      throw new Error(`Could not find local hour ${targetHour} in ${timeZone}`)
    }

    for (const city of US_CITIES) {
      const club = makeCityVenue(city, 'Nightclub')
      for (const base of [janBase, julBase]) {
        const peakNight = findUtcForLocalHour(base, city.timeZone, 23)
        const quietMorning = findUtcForLocalHour(base, city.timeZone, 10)
        const nightScore = calculateRealisticPulseScore(club, peakNight)
        const morningScore = calculateRealisticPulseScore(club, quietMorning)
        expect(nightScore).toBeGreaterThan(morningScore)
      }
    }
  })

  it('distinguishes Phoenix non-DST from Denver MDT in July', () => {
    const phoenixCity = US_CITIES.find((c) => c.key === 'phoenix')!
    const denverCity = US_CITIES.find((c) => c.key === 'denver')!
    const phoenixClub = makeCityVenue(phoenixCity, 'Nightclub')
    const denverClub = makeCityVenue(denverCity, 'Nightclub')

    // 2026-07-18T03:00:00Z = 9 PM MDT in Denver (shoulder hour 21) vs 8 PM MST in Phoenix (off-peak hour 20)
    const julyEvening = new Date('2026-07-18T03:00:00.000Z')
    expect(localHour(julyEvening, 'America/Denver')).toBe(21)
    expect(localHour(julyEvening, 'America/Phoenix')).toBe(20)
    expect(calculateRealisticPulseScore(denverClub, julyEvening)).toBeGreaterThan(
      calculateRealisticPulseScore(phoenixClub, julyEvening),
    )
  })
})
