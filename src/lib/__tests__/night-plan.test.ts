import { describe, expect, it } from 'vitest'
import { rankCity } from '../discovery'
import { nightCalendar } from '../night-calendar'
import { legLabel, milesBetween, orderStops, planNight, routeHref, scheduleNight } from '../night-plan'
import { walkableCounts } from '../walkable'
import type { Pulse, Venue } from '../types'

// Friday 9:15 PM in Seattle.
const now = new Date('2026-12-12T05:15:00Z')
const TZ = 'America/Los_Angeles'
const noTaste = { favoriteCategories: [], preferredTimes: [] }

function venue(id: string, name: string, lat: number, friday?: string, category = 'Bar'): Venue {
  return {
    id,
    name,
    category,
    location: { lat, lng: -122.32, address: `${id} Pike St` },
    pulseScore: 0,
    ...(friday ? { hours: { friday } } : {}),
  }
}
const rank = (venues: Venue[], pulses: Pulse[] = []) => rankCity(venues, pulses, [], now, TZ, noTaste, [])

describe('ranking without crowd reports', () => {
  it('puts open places first and closed places last instead of sorting by name', () => {
    const rows = rank([
      venue('a', 'Aardvark', 47.61, 'Closed'),
      venue('b', 'Middle', 47.7),
      venue('c', 'Zebra', 47.8, '5:00 PM - 2:00 AM'),
    ])
    expect(rows.map((r) => r.v.name)).toEqual(['Zebra', 'Middle', 'Aardvark'])
  })

  it('lets one fresh lively report outrank an open place in a busy block', () => {
    const block = Array.from({ length: 30 }, (_, i) =>
      venue('b' + i, 'Block ' + i, 47.61 + i / 10000, '5:00 PM - 2:00 AM'),
    )
    const report = {
      userId: 'u',
      venueId: 'live',
      createdAt: new Date(+now - 60000).toISOString(),
      expiresAt: new Date(+now + 60 * 60000).toISOString(),
      energyRating: 'electric',
    } as Pulse
    expect(rank([...block, venue('live', 'Live room', 47.9)], [report])[0].v.id).toBe('live')
  })

  it('counts only places within a ten-minute walk', () => {
    const counts = walkableCounts([venue('a', 'A', 47.61), venue('b', 'B', 47.612), venue('c', 'C', 47.7)])
    expect([counts.get('a'), counts.get('b'), counts.get('c')]).toEqual([1, 1, undefined])
  })
})

describe('planNight', () => {
  it('picks open places that are walkable from each other, earliest close first', () => {
    const plan = planNight(
      rank([
        venue('shut', 'Shut', 47.61, 'Closed'),
        venue('late', 'Late', 47.611, '5:00 PM - 2:00 AM'),
        venue('early', 'Early', 47.612, '5:00 PM - 11:00 PM', 'Lounge'),
        venue('mid', 'Mid', 47.613, '5:00 PM - 1:00 AM', 'Music Venue'),
        venue('far', 'Far', 47.75, '5:00 PM - 2:00 AM'),
      ]),
    )
    expect(plan.map((r) => r.v.id)).toEqual(['early', 'mid', 'late'])
    expect(milesBetween(plan[0].v.location, plan[2].v.location)).toBeLessThan(0.6)
  })

  it('skips places about to close and returns nothing when all are closed', () => {
    expect(planNight(rank([venue('a', 'A', 47.61, '5:00 PM - 9:45 PM')]))).toEqual([])
    expect(planNight(rank([venue('a', 'A', 47.61, 'Closed')]))).toEqual([])
    expect(planNight([])).toEqual([])
  })

  it('still suggests places when nothing is clustered', () => {
    expect(planNight(rank([venue('a', 'A', 47.5), venue('b', 'B', 47.6), venue('c', 'C', 47.7)]))).toHaveLength(3)
  })

  it('keeps a walkable pair instead of padding it with a distant stop', () => {
    const plan = planNight(rank([venue('a', 'A', 47.61), venue('b', 'B', 47.611), venue('far', 'Far', 47.8)]))
    expect(plan.map((r) => r.v.id).sort()).toEqual(['a', 'b'])
  })

  it('finds a cluster ranked below many isolated places', () => {
    const lone = Array.from({ length: 25 }, (_, i) =>
      venue('lone' + i, 'Lone ' + i, 40 + i / 10, '5:00 PM - 2:00 AM'),
    )
    const cluster = ['x', 'y', 'z'].map((id, i) => venue(id, id, 47.61 + i / 1000))
    expect(planNight(rank([...lone, ...cluster])).map((r) => r.v.id).sort()).toEqual(['x', 'y', 'z'])
  })

  it('labels legs and builds a walking route', () => {
    expect(legLabel({ lat: 47.61, lng: -122.32 }, { lat: 47.614, lng: -122.32 })).toBe('About 7 min walk')
    expect(legLabel({ lat: 47.61, lng: -122.32 }, { lat: 47.7, lng: -122.32 })).toBe('About 6.2 mi away')
    expect(routeHref([{ lat: 47.61, lng: -122.32 }, { lat: 47.7, lng: -122.32 }])).not.toContain('travelmode')
    const url = new URL(routeHref([{ lat: 1, lng: 2 }, { lat: 1.01, lng: 2 }, { lat: 1.02, lng: 2 }]))
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      origin: '1,2', waypoints: '1.01,2', destination: '1.02,2', travelmode: 'walking',
    })
  })
})

describe('a timed night', () => {
  const clock = (d: Date) => d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })

  it('starts where it is open and reaches a late opener after its doors open', () => {
    const plan = planNight(
      rank([
        venue('late', 'Late club', 47.611, '10:30 PM - 2:00 AM', 'Nightclub'),
        venue('bar', 'Bar', 47.61, '5:00 PM - 11:30 PM'),
      ]),
    )
    expect(plan.map((r) => r.v.id)).toEqual(['bar', 'late'])
    const stops = scheduleNight(plan, now, TZ)
    expect(stops.map((s) => clock(s.arrive))).toEqual(['9:15 PM', '10:35 PM'])
    expect(stops.every((s) => s.hours.state === 'open')).toBe(true)
  })

  it('does not add a stop that would be shut on arrival', () => {
    const plan = planNight(
      rank(['a', 'b', 'c'].map((id, i) => venue(id, id, 47.61 + i / 1000, '5:00 PM - 11:45 PM'))),
    )
    expect(plan).toHaveLength(2)
    expect(scheduleNight(plan, now, TZ).every((s) => s.hours.state === 'open')).toBe(true)
  })

  it('checks the arrival time it will show, for short walks and long rides', () => {
    // A one-minute walk arrives at 10:35 PM, five minutes before this one opens.
    const nearby = rank([
      venue('bar', 'Bar', 47.61, '5:00 PM - 11:30 PM'),
      venue('late', 'Late', 47.611, '10:40 PM - 2:00 AM'),
    ])
    expect(planNight(nearby).map((r) => r.v.id)).toEqual(['bar'])
    // A nine-mile ride arrives about 11:15 PM, half an hour before this one shuts.
    const far = rank([
      venue('a', 'A', 47.61, '5:00 PM - 10:30 PM'),
      venue('b', 'B', 47.74, '5:00 PM - 11:45 PM'),
    ])
    expect(orderStops(far)).toBeNull()
  })

  it('trusts a live report for the first stop only', () => {
    const report = {
      userId: 'u', venueId: 'live', energyRating: 'electric',
      createdAt: new Date(+now - 60000).toISOString(),
      expiresAt: new Date(+now + 3600000).toISOString(),
    } as Pulse
    const rows = rank([venue('live', 'Live', 47.61, 'Closed'), venue('bar', 'Bar', 47.611, '5:00 PM - 2:00 AM')], [report])
    expect(orderStops(rows)?.map((r) => r.v.id)).toEqual(['live', 'bar'])
    const shut = rank([venue('live', 'Live', 47.61, 'Closed'), venue('bar', 'Bar', 47.611, '5:00 PM - 10:00 PM')], [report])
    expect(orderStops(shut)).toBeNull()
  })

  it('reorders hand-picked stops, and gives up when no order works', () => {
    const early = venue('early', 'Early', 47.61, '5:00 PM - 10:30 PM')
    const late = venue('late', 'Late', 47.611, '5:00 PM - 2:00 AM')
    const rows = rank([late, early])
    const byId = (id: string) => rows.find((r) => r.v.id === id)!
    expect(scheduleNight([byId('late'), byId('early')], now, TZ)[1].hours.state).toBe('closed')
    expect(orderStops([byId('late'), byId('early')])?.map((r) => r.v.id)).toEqual(['early', 'late'])
    expect(orderStops([rank([venue('x', 'X', 47.6, 'Closed')])[0]])).toBeNull()
  })

  it('never suggests an adult venue, and does not lead the list with one', () => {
    const rows = rank([
      venue('a', 'Example Showgirls', 47.61, '5:00 PM - 2:00 AM'),
      venue('b', 'Zebra', 47.611, '5:00 PM - 2:00 AM'),
    ])
    expect(rows.map((r) => r.v.id)).toEqual(['b', 'a'])
    expect(planNight(rows).map((r) => r.v.id)).toEqual(['b'])
  })

  it('does not guess that a theatre without a show, or any place after 2 AM, is open', () => {
    const rows = (at: Date) =>
      rankCity(
        [venue('t', 'Grand Theatre', 47.61, undefined, 'Music Venue'), venue('b', 'B', 47.611), venue('c', 'C', 47.612)],
        [], [], at, TZ, noTaste, [], null, true,
      )
    expect(planNight(rows(now)).map((r) => r.v.id).sort()).toEqual(['b', 'c'])
    expect(planNight(rows(new Date('2026-12-12T09:00:00Z')))).toHaveLength(1) // 1 AM
    expect(planNight(rows(new Date('2026-12-12T10:30:00Z')))).toEqual([]) // 2:30 AM
  })

  it('ignores live reports when planning another night', () => {
    const v = venue('a', 'A', 47.61)
    const report = {
      userId: 'u', venueId: 'a', energyRating: 'electric',
      createdAt: new Date(+now - 60000).toISOString(),
      expiresAt: new Date(+now + 3600000).toISOString(),
    } as Pulse
    expect(rankCity([v], [report], [], now, TZ, noTaste, [], null, true)[0].info.score).toBeNull()
  })

  it('writes one escaped calendar event per stop', () => {
    const plan = rank([venue('a', 'Salt, Lime; Co', 47.61, '5:00 PM - 2:00 AM')])
    const ics = nightCalendar(plan, scheduleNight(plan, now, TZ), 'https://example.com/?' + 'x'.repeat(200), now)
    expect(ics).toContain('SUMMARY:Salt\\, Lime\\; Co\r\n')
    expect(ics).toContain('DTSTART:20261212T051500Z\r\n')
    expect(ics).toContain('DTEND:20261212T063000Z\r\n')
    expect(ics.split('\r\n').every((l) => l.length <= 75)).toBe(true)
  })
})
