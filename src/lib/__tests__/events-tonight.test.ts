import { describe, expect, it } from 'vitest'
import { catalogEventsToVenueEvents, eventIsTonight, EVENTS_TONIGHT_EMPTY, listEventsTonight, mapEventRow } from '../events-tonight'

describe('events tonight', () => {
  it('maps existing events table rows and never invents a show', () => {
    expect(mapEventRow({ id: '', venue_id: 'v', title: 'Nope' })).toBeNull()
    expect(mapEventRow({ id: 'e1', venue_id: 'neumos', title: 'DJ' })?.title).toBe('DJ')
    expect(EVENTS_TONIGHT_EMPTY).toMatch(/No events/)
  })

  it('keeps only tonight’s real rows', () => {
    const now = new Date('2026-09-14T03:00:00.000Z')
    const rows = [
      { id: 'e1', venueId: 'neumos', title: 'Tonight', startsAt: '2026-09-14T02:00:00.000Z', endsAt: null, date: null },
      { id: 'e2', venueId: 'neumos', title: 'Tomorrow', startsAt: '2026-09-16T02:00:00.000Z', endsAt: null, date: null },
    ]
    expect(eventIsTonight(rows[0], now)).toBe(true)
    expect(listEventsTonight(rows, now).map((row) => row.id)).toEqual(['e1'])
  })

  it('keeps a listed end time and does not invent a duration', () => {
    const [withEnd, withoutEnd] = catalogEventsToVenueEvents([
      { id: 'e1', venueId: 'neumos', title: 'Late set', startsAt: '2026-09-14T04:00:00.000Z', endsAt: '2026-09-14T06:00:00.000Z', date: null },
      { id: 'e2', venueId: 'neumos', title: 'Open jam', startsAt: '2026-09-14T05:00:00.000Z', endsAt: null, date: null },
    ])
    expect(withEnd.endTime).toBe('2026-09-14T06:00:00.000Z')
    expect(withoutEnd.endTime).toBe('2026-09-14T05:00:00.000Z')
  })

  it('respects the active market’s local midnight boundary', () => {
    // 2026-09-14T04:30:00Z = 2026-09-14 00:30 EDT in New York, 2026-09-13 21:30 PDT in Seattle
    const now = new Date('2026-09-14T04:30:00.000Z')
    const rows = [
      { id: 'sep13', venueId: 'v1', title: 'Sunday Show', startsAt: null, endsAt: null, date: '2026-09-13' },
      { id: 'sep14', venueId: 'v1', title: 'Monday Show', startsAt: null, endsAt: null, date: '2026-09-14' },
    ]
    expect(listEventsTonight(rows, now, 'America/New_York').map((r) => r.id)).toEqual(['sep14'])
    expect(listEventsTonight(rows, now, 'America/Los_Angeles').map((r) => r.id)).toEqual(['sep13'])
  })
})
