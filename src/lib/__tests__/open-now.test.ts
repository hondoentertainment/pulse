import { describe, expect, it } from 'vitest'
import { isOpenNow, openNowChip, openStatus, venueHasHours } from '../open-now'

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

  it('evaluates open-now in each venue’s IANA timezone across Eastern, Central, Mountain, Arizona, and Pacific', () => {
    const hours = { monday: '5:00 PM - 10:00 PM' }
    // 2026-07-14T02:30:00Z = Monday 10:30 PM EDT (NY closed), 9:30 PM CDT (Chicago open),
    // 8:30 PM MDT (Denver open), 7:30 PM MST (Phoenix open), 7:30 PM PDT (Seattle open)
    const julyNight = new Date('2026-07-14T02:30:00.000Z')
    expect(isOpenNow({ city: 'New York', hours }, julyNight)).toBe(false)
    expect(openNowChip({ city: 'New York', hours }, julyNight)).toBeNull()
    expect(isOpenNow({ city: 'Chicago', hours }, julyNight)).toBe(true)
    expect(openNowChip({ city: 'Chicago', hours }, julyNight)).toBe('Open now')
    expect(isOpenNow({ city: 'Denver', hours }, julyNight)).toBe(true)
    expect(isOpenNow({ city: 'Phoenix', hours }, julyNight)).toBe(true)
    expect(isOpenNow({ city: 'Seattle', hours }, julyNight)).toBe(true)

    // 2026-07-14T04:30:00Z = Monday 10:30 PM MDT (Denver closed) vs 9:30 PM MST (Phoenix open, no DST)
    const denverVsPhoenix = new Date('2026-07-14T04:30:00.000Z')
    expect(isOpenNow({ city: 'Denver', hours }, denverVsPhoenix)).toBe(false)
    expect(isOpenNow({ city: 'Phoenix', hours }, denverVsPhoenix)).toBe(true)
  })
})
