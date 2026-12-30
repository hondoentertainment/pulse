import { describe, expect, it, vi } from 'vitest'
import { isOpenNow, marketClock, openNowChip, openStatus, venueHasHours } from '../open-now'
import { rankCity } from '../discovery'
import type { Venue } from '../types'

describe('open now', () => {
  it('omits the chip when hours are null or missing', () => {
    expect(venueHasHours({ hours: undefined })).toBe(false)
    expect(openNowChip({ hours: undefined })).toBeNull()
    expect(openNowChip({ hours: null as unknown as undefined })).toBeNull()
    expect(openNowChip({})).toBeNull()
    expect(isOpenNow({ hours: {} })).toBe(false)
  })

  it('never invents open when today’s hours are missing or closed', () => {
    expect(openNowChip({
      hours: { monday: 'Closed' },
    }, new Date('2026-09-14T20:00:00.000Z'))).toBeNull()
  })

  // 2026-09-14 is a Monday. Times below are UTC for a UTC market.
  const at = (time: string) => new Date(`2026-09-14T${time}:00.000Z`)
  const label = (hours: Record<string, string>, time: string) => {
    const status = openStatus({ hours }, at(time), 'UTC')
    return status.state === 'unknown' ? 'unknown' : status.label
  }

  it('reads split ranges and joins hours that continue past midnight', () => {
    const split = {
      monday: '12:00 AM - 2:00 AM, 7:00 AM - 11:59 PM',
      tuesday: '12:00 AM - 2:00 AM, 7:00 AM - 11:59 PM',
    }
    expect(label(split, '01:00')).toBe('Open until 2 AM')
    expect(label(split, '03:00')).toBe('Closed tonight')
    expect(label(split, '05:00')).toBe('Opens at 7 AM')
    expect(label(split, '21:00')).toBe('Open until 2 AM')
    expect(label({ monday: '5:00 PM - 11:59 PM' }, '21:00')).toBe('Open until midnight')
  })

  it('reports later openings, closed days, all-day places and unreadable hours', () => {
    expect(label({ monday: '8:30 PM - 2:00 AM' }, '18:00')).toBe('Opens at 8:30 PM')
    expect(label({ tuesday: '10:00 AM - 2:00 PM' }, '18:00')).toBe('Closed tonight')
    expect(label({ sunday: '8:00 PM - 2:00 AM' }, '01:00')).toBe('Open until 2 AM')
    const day = '12:00 AM - 11:59 PM'
    const everyDay = Object.fromEntries(
      ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, day]),
    )
    expect(label(everyDay, '21:00')).toBe('Open 24 hours')
    expect(label({ monday: day, tuesday: day }, '21:00')).toBe('Open until Tuesday midnight')
    expect(label({ ...everyDay, thursday: '12:00 AM - 3:00 AM' }, '21:00')).toBe('Open until Thursday 3 AM')
    expect(label({ monday: day, tuesday: day, wednesday: '12:00 AM - 2:00 AM' }, '21:00')).toBe(
      'Open until Wednesday 2 AM',
    )
    expect(label({ monday: '10:00 AM - 2:00 PM, 6pm til late' }, '21:00')).toBe('unknown')
    expect(label({ monday: '10:00 AM - 2:00 PM, 6pm til late' }, '11:00')).toBe('Open until 2 PM')
    // A listing typo, not a 24-hour bar. Midnight to midnight is a real all-day entry.
    expect(label({ monday: '11:00 AM - 11:00 AM' }, '21:00')).toBe('unknown')
    expect(label({ monday: '12:00 AM - 12:00 AM' }, '21:00')).toBe('Open until midnight')
    expect(label({ monday: 'call ahead' }, '21:00')).toBe('unknown')
  })

  it('produces identical OpenStatus with a precomputed MarketClock across states, time zones, overnight, and 24-hour inputs', () => {
    const day = '12:00 AM - 11:59 PM'
    const allWeek = Object.fromEntries(
      ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, day]),
    )
    const cases: Array<{
      name: string
      hours: Record<string, string> | undefined
      now: Date
      timeZone: string
      expectedState: 'open' | 'later' | 'closed' | 'unknown'
    }> = [
      {
        name: 'open overnight across midnight in New York',
        hours: { friday: '5:00 PM - 2:00 AM' },
        now: new Date('2026-12-12T05:15:00.000Z'), // Saturday 12:15 AM EST
        timeZone: 'America/New_York',
        expectedState: 'open',
      },
      {
        name: 'later opening same evening in Los Angeles',
        hours: { friday: '10:00 PM - 2:00 AM' },
        now: new Date('2026-12-12T05:15:00.000Z'), // Friday 9:15 PM PST
        timeZone: 'America/Los_Angeles',
        expectedState: 'later',
      },
      {
        name: 'closed tonight in Honolulu',
        hours: { friday: 'Closed', saturday: '5:00 PM - 11:00 PM' },
        now: new Date('2026-12-12T05:15:00.000Z'), // Friday 7:15 PM HST
        timeZone: 'Pacific/Honolulu',
        expectedState: 'closed',
      },
      {
        name: '24-hour venue in UTC',
        hours: allWeek,
        now: new Date('2026-09-14T21:00:00.000Z'),
        timeZone: 'UTC',
        expectedState: 'open',
      },
      {
        name: 'unparseable hours stay unknown',
        hours: { monday: 'by appointment only' },
        now: new Date('2026-09-14T21:00:00.000Z'),
        timeZone: 'UTC',
        expectedState: 'unknown',
      },
      {
        name: 'missing hours stay unknown',
        hours: undefined,
        now: new Date('2026-09-14T21:00:00.000Z'),
        timeZone: 'UTC',
        expectedState: 'unknown',
      },
    ]

    for (const tc of cases) {
      const direct = openStatus({ hours: tc.hours }, tc.now, tc.timeZone)
      const precomputed = openStatus({ hours: tc.hours }, tc.now, tc.timeZone, marketClock(tc.now, tc.timeZone))
      expect(direct, tc.name).toEqual(precomputed)
      expect(direct.state, tc.name).toBe(tc.expectedState)
    }
  })

  it('does not cache failed Intl.DateTimeFormat lookups for invalid time zones', () => {
    const now = new Date('2026-09-14T21:00:00.000Z')
    const venue = { hours: { monday: '5:00 PM - 11:00 PM' } }
    expect(() => marketClock(now, 'Invalid/Timezone')).toThrow(RangeError)
    expect(() => openStatus(venue, now, 'Invalid/Timezone')).toThrow(RangeError)
  })

  it('reflects mutated venue hours objects accurately', () => {
    const now = new Date('2026-09-14T21:00:00.000Z')
    const venue = { hours: { monday: '5:00 PM - 11:00 PM' } }
    expect(openStatus(venue, now, 'UTC')).toMatchObject({ state: 'open', label: 'Open until 11 PM' })
    venue.hours.monday = 'Closed'
    expect(openStatus(venue, now, 'UTC')).toEqual({ state: 'closed', label: 'Closed tonight' })
  })

  it('reuses cached Intl.DateTimeFormat instances across repeated openStatus and rankCity calls', () => {
    const now = new Date('2026-12-12T05:15:00.000Z')
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    try {
      const directZone = 'America/Chicago'
      const venues: Venue[] = Array.from({ length: 20 }, (_, i) => ({
        id: `v-${i}`,
        name: `Venue ${i}`,
        city: 'Chicago',
        state: 'IL',
        category: 'Bar',
        location: { lat: 41.88 + i * 0.001, lng: -87.63, address: `${100 + i} State St` },
        pulseScore: 0,
        hours: {
          friday: '5:00 PM - 2:00 AM',
          saturday: '5:00 PM - 2:00 AM',
        },
      }))

      for (const venue of venues) {
        expect(openStatus(venue, now, directZone).state).toBe('open')
      }
      expect(spy).toHaveBeenCalledTimes(1)

      spy.mockClear()
      const rankZone = 'America/Denver'
      const taste = { favoriteCategories: [], preferredTimes: [] }
      const firstPass = rankCity(venues, [], [], now, rankZone, taste, [])
      expect(firstPass).toHaveLength(venues.length)
      // At most 2 formatters created for a fresh timezone: one for clock(), one for marketClock().
      expect(spy.mock.calls.length).toBeLessThanOrEqual(2)

      spy.mockClear()
      const secondPass = rankCity(venues, [], [], now, rankZone, taste, [])
      expect(secondPass).toEqual(firstPass)
      expect(spy).toHaveBeenCalledTimes(0)
    } finally {
      spy.mockRestore()
    }
  })
})
