import { describe, expect, it } from 'vitest';
import { rankCity } from '../discovery';
import { legLabel, milesBetween, planNight, routeHref } from '../night-plan';
import { walkableCounts } from '../walkable';
import type { Pulse, Venue } from '../types';

// Friday 9:15 PM in Seattle.
const now = new Date('2026-12-12T05:15:00Z');
const TZ = 'America/Los_Angeles';
const noTaste = { favoriteCategories: [], preferredTimes: [] };

function venue(id: string, name: string, lat: number, friday?: string, category = 'Bar'): Venue {
  return {
    id,
    name,
    category,
    location: { lat, lng: -122.32, address: `${id} Pike St` },
    pulseScore: 0,
    ...(friday ? { hours: { friday } } : {}),
  };
}
const rank = (venues: Venue[], pulses: Pulse[] = []) =>
  rankCity(venues, pulses, [], now, TZ, noTaste, []);

describe('ranking without crowd reports', () => {
  it('puts open places first and closed places last instead of sorting by name', () => {
    const rows = rank([
      venue('a', 'Aardvark', 47.61, 'Closed'),
      venue('b', 'Middle', 47.7),
      venue('c', 'Zebra', 47.8, '5:00 PM - 2:00 AM'),
    ]);
    expect(rows.map(r => r.v.name)).toEqual(['Zebra', 'Middle', 'Aardvark']);
  });

  it('lets one fresh lively report outrank an open place in a busy block', () => {
    const block = Array.from({ length: 30 }, (_, i) =>
      venue('b' + i, 'Block ' + i, 47.61 + i / 10000, '5:00 PM - 2:00 AM')
    );
    const report = {
      userId: 'u',
      venueId: 'live',
      createdAt: new Date(+now - 60000).toISOString(),
      expiresAt: new Date(+now + 60 * 60000).toISOString(),
      energyRating: 'electric',
    } as Pulse;
    expect(rank([...block, venue('live', 'Live room', 47.9)], [report])[0].v.id).toBe('live');
  });

  it('counts only places within a ten-minute walk', () => {
    const counts = walkableCounts([
      venue('a', 'A', 47.61),
      venue('b', 'B', 47.612),
      venue('c', 'C', 47.7),
    ]);
    expect([counts.get('a'), counts.get('b'), counts.get('c')]).toEqual([1, 1, undefined]);
  });
});

describe('planNight', () => {
  it('picks open places that are walkable from each other, earliest close first', () => {
    const plan = planNight(
      rank([
        venue('shut', 'Shut', 47.61, 'Closed'),
        venue('late', 'Late', 47.611, '5:00 PM - 2:00 AM'),
        venue('early', 'Early', 47.612, '5:00 PM - 11:00 PM', 'Lounge'),
        venue('mid', 'Mid', 47.613, '5:00 PM - 1:00 AM', 'Music Venue'),
        venue('far', 'Far', 47.75, '5:00 PM - 2:00 AM'),
      ])
    );
    expect(plan.map(r => r.v.id)).toEqual(['early', 'mid', 'late']);
    expect(milesBetween(plan[0].v.location, plan[2].v.location)).toBeLessThan(0.6);
  });

  it('skips places about to close and returns nothing when all are closed', () => {
    expect(planNight(rank([venue('a', 'A', 47.61, '5:00 PM - 9:45 PM')]))).toEqual([]);
    expect(planNight(rank([venue('a', 'A', 47.61, 'Closed')]))).toEqual([]);
    expect(planNight([])).toEqual([]);
  });

  it('still suggests places when nothing is clustered', () => {
    expect(
      planNight(rank([venue('a', 'A', 47.5), venue('b', 'B', 47.6), venue('c', 'C', 47.7)]))
    ).toHaveLength(3);
  });

  it('keeps a walkable pair instead of padding it with a distant stop', () => {
    const plan = planNight(
      rank([venue('a', 'A', 47.61), venue('b', 'B', 47.611), venue('far', 'Far', 47.8)])
    );
    expect(plan.map(r => r.v.id).sort()).toEqual(['a', 'b']);
  });

  it('finds a cluster ranked below many isolated places', () => {
    const lone = Array.from({ length: 25 }, (_, i) =>
      venue('lone' + i, 'Lone ' + i, 40 + i / 10, '5:00 PM - 2:00 AM')
    );
    const cluster = ['x', 'y', 'z'].map((id, i) => venue(id, id, 47.61 + i / 1000));
    expect(
      planNight(rank([...lone, ...cluster]))
        .map(r => r.v.id)
        .sort()
    ).toEqual(['x', 'y', 'z']);
  });

  it('labels legs and builds a walking route', () => {
    expect(legLabel({ lat: 47.61, lng: -122.32 }, { lat: 47.614, lng: -122.32 })).toBe(
      'About 7 min walk'
    );
    expect(legLabel({ lat: 47.61, lng: -122.32 }, { lat: 47.7, lng: -122.32 })).toBe(
      'About 6.2 mi away'
    );
    const url = new URL(
      routeHref([
        { lat: 1, lng: 2 },
        { lat: 3, lng: 4 },
        { lat: 5, lng: 6 },
      ])
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      origin: '1,2',
      waypoints: '3,4',
      destination: '5,6',
      travelmode: 'walking',
    });
  });
});
