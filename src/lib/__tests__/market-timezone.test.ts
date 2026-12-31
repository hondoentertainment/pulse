import { describe, expect, it } from 'vitest'
import { US_CITIES } from '../us-cities'
import {
  DEFAULT_MARKET_TIME_ZONE,
  localClock,
  localDateKey,
  localHour,
  localWeekdayIndex,
  localWeekdayName,
  normalizeTimeZone,
  resolveCityTimeZone,
  resolveMarketTimeZone,
  resolveNearestCityTimeZone,
  resolveVenueTimeZone,
} from '../market-timezone'

describe('market-timezone resolver', () => {
  it('resolves all 50 U.S. markets by key, city name, "City, ST", and coordinates', () => {
    expect(US_CITIES).toHaveLength(50)
    for (const market of US_CITIES) {
      expect(resolveCityTimeZone(market.key)).toBe(market.timeZone)
      expect(resolveCityTimeZone(market.city)).toBe(market.timeZone)
      expect(resolveCityTimeZone(`${market.city}, ${market.state}`)).toBe(market.timeZone)
      expect(resolveNearestCityTimeZone({ lat: market.lat, lng: market.lng })).toBe(market.timeZone)
      expect(resolveVenueTimeZone({ city: market.city, location: { lat: market.lat, lng: market.lng } })).toBe(market.timeZone)
    }
  })

  it('resolves common aliases and falls back safely for unknown locations', () => {
    expect(resolveCityTimeZone('NYC')).toBe('America/New_York')
    expect(resolveCityTimeZone('Washington DC')).toBe('America/New_York')
    expect(resolveCityTimeZone('SF')).toBe('America/Los_Angeles')
    expect(resolveCityTimeZone('unknown-city')).toBeNull()
    expect(resolveNearestCityTimeZone({ lat: 0, lng: 0 })).toBeNull()
    expect(resolveNearestCityTimeZone({ lat: Number.NaN, lng: -122 })).toBeNull()
    expect(resolveVenueTimeZone(null)).toBe(DEFAULT_MARKET_TIME_ZONE)
    expect(resolveVenueTimeZone({ city: 'Nowhere', location: { lat: 0, lng: 0 } })).toBe(DEFAULT_MARKET_TIME_ZONE)
    expect(normalizeTimeZone('Not/A_Real_Zone')).toBe(DEFAULT_MARKET_TIME_ZONE)
  })

  it('resolves market timezone from venue lists by majority', () => {
    const tz = resolveMarketTimeZone({
      venues: [
        { city: 'Chicago' },
        { city: 'Chicago' },
        { city: 'New York' },
      ],
    })
    expect(tz).toBe('America/Chicago')
  })

  it('handles DST transitions and Arizona non-DST (America/Phoenix)', () => {
    // January (Standard Time): 05:00 UTC
    // NY (EST, UTC-5) = 00:00, Chicago (CST, UTC-6) = 23:00 prev day,
    // Denver (MST, UTC-7) = 22:00 prev day, Phoenix (MST, UTC-7) = 22:00 prev day,
    // LA (PST, UTC-8) = 21:00 prev day
    const jan = new Date('2026-01-15T05:00:00.000Z')
    expect(localHour(jan, 'America/New_York')).toBe(0)
    expect(localDateKey(jan, 'America/New_York')).toBe('2026-01-15')
    expect(localHour(jan, 'America/Chicago')).toBe(23)
    expect(localDateKey(jan, 'America/Chicago')).toBe('2026-01-14')
    expect(localHour(jan, 'America/Denver')).toBe(22)
    expect(localHour(jan, 'America/Phoenix')).toBe(22)
    expect(localHour(jan, 'America/Los_Angeles')).toBe(21)

    // July (Daylight Saving Time): 04:00 UTC
    // NY (EDT, UTC-4) = 00:00, Chicago (CDT, UTC-5) = 23:00 prev day,
    // Denver (MDT, UTC-6) = 22:00 prev day, Phoenix (MST, UTC-7, NO DST) = 21:00 prev day,
    // LA (PDT, UTC-7) = 21:00 prev day
    const jul = new Date('2026-07-15T04:00:00.000Z')
    expect(localHour(jul, 'America/New_York')).toBe(0)
    expect(localDateKey(jul, 'America/New_York')).toBe('2026-07-15')
    expect(localHour(jul, 'America/Chicago')).toBe(23)
    expect(localHour(jul, 'America/Denver')).toBe(22)
    expect(localHour(jul, 'America/Phoenix')).toBe(21)
    expect(localHour(jul, 'America/Los_Angeles')).toBe(21)
  })

  it('computes consistent localClock and weekday across date boundaries', () => {
    // 2026-09-14T04:30:00Z = Monday 00:30 EDT in New York, Sunday 21:30 PDT in Seattle
    const boundary = new Date('2026-09-14T04:30:00.000Z')
    const ny = localClock(boundary, 'America/New_York')
    const sea = localClock(boundary, 'America/Los_Angeles')

    expect(ny.dateKey).toBe('2026-09-14')
    expect(ny.weekday).toBe('monday')
    expect(ny.weekdayIndex).toBe(1)
    expect(ny.hour).toBe(0)
    expect(ny.minute).toBe(30)
    expect(localWeekdayName(boundary, 'America/New_York')).toBe('Monday')
    expect(localWeekdayIndex(boundary, 'America/New_York')).toBe(1)

    expect(sea.dateKey).toBe('2026-09-13')
    expect(sea.weekday).toBe('sunday')
    expect(sea.weekdayIndex).toBe(0)
    expect(sea.hour).toBe(21)
    expect(sea.minute).toBe(30)
    expect(localWeekdayName(boundary, 'America/Los_Angeles')).toBe('Sunday')
    expect(localWeekdayIndex(boundary, 'America/Los_Angeles')).toBe(0)
  })
})
