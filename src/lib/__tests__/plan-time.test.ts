import { describe, expect, it } from 'vitest'
import { defaultAt, eveningAhead, hourOptions, nightOptions, readNight } from '../plan-time'

const TZ = 'America/Los_Angeles'
const night = (at: string, now: string, tz = TZ) => {
  const value = readNight(at, new Date(now), tz)
  return value && value !== 'passed' ? value.start.toISOString() : value
}

describe('planned nights', () => {
  const fridayNoon = new Date('2027-01-08T20:00:00Z')

  it('reads the hour in the city, not on the device', () => {
    expect(night('2027-01-08T20', '2027-01-08T20:00:00Z')).toBe('2027-01-09T04:00:00.000Z')
    expect(night('2027-01-08T20', '2027-01-08T20:00:00Z', 'America/New_York')).toBe('2027-01-09T01:00:00.000Z')
  })

  it('treats hours past midnight as the same night', () => {
    expect(night('2027-01-08T25', '2027-01-08T20:00:00Z')).toBe('2027-01-09T09:00:00.000Z')
  })

  it('keeps the hour right on both clock-change nights', () => {
    expect(night('2027-03-14T20', '2027-03-13T20:00:00Z')).toBe('2027-03-15T03:00:00.000Z')
    expect(night('2027-11-06T25', '2027-11-06T20:00:00Z')).toMatch(/^2027-11-07T0[89]:00:00.000Z$/)
    expect(night('2027-11-07T20', '2027-11-06T20:00:00Z')).toBe('2027-11-08T04:00:00.000Z')
  })

  it('keeps a shared plan until the night ends, then says it has passed', () => {
    expect(night('2027-01-08T20', '2027-01-09T11:00:00Z')).toBe('2027-01-09T04:00:00.000Z')
    expect(night('2027-01-08T20', '2027-01-09T12:00:00Z')).toBe('passed')
  })

  it('ignores malformed and far-off values', () => {
    for (const at of ['', 'x', '2027-02-30T20', '2027-01-08T03', '2027-01-08T26', '2099-01-01T20'])
      expect(readNight(at, fridayNoon, TZ)).toBeNull()
  })

  it('offers seven nights and only the hours that are left', () => {
    const options = nightOptions(fridayNoon, TZ)
    expect(options.map((o) => o.label)).toEqual([
      'Tonight', 'Tomorrow', 'Sun, Jan 10', 'Mon, Jan 11', 'Tue, Jan 12', 'Wed, Jan 13', 'Thu, Jan 14',
    ])
    const late = new Date('2027-01-09T06:30:00Z') // Friday 10:30 PM
    expect(defaultAt('2027-01-08', late, TZ)).toBe('2027-01-08T23')
    const chosen = readNight('2027-01-08T23', late, TZ)
    if (!chosen || chosen === 'passed') throw new Error('expected a night')
    expect(hourOptions(chosen, late, TZ).map((o) => o.label)).toEqual(['11 PM', 'Midnight', '1 AM'])
  })

  it('drops tonight once no hours are left', () => {
    expect(nightOptions(new Date('2027-01-09T10:00:00Z'), TZ)[0].label).toBe('Tomorrow')
    expect(defaultAt('2027-01-08', new Date('2027-01-09T10:00:00Z'), TZ)).toBeNull()
  })

  it('plans the evening by day and the present by night', () => {
    expect(eveningAhead(fridayNoon, TZ)?.at).toBe('2027-01-08T20')
    expect(eveningAhead(new Date('2027-01-09T04:00:00Z'), TZ)).toBeNull()
    expect(eveningAhead(new Date('2027-01-09T09:00:00Z'), TZ)).toBeNull()
  })
})
