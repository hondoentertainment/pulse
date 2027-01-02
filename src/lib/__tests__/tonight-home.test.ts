import { describe, expect, it } from 'vitest';
import type { Pulse, Venue } from '../types';
import {
  buildTonightHome,
  compareTonightRank,
  listTonightFollowingFeed,
  listTonightFollowingVenues,
  listTonightNearVenues,
  resolveHomeNeighborhood,
  TONIGHT_CARD_LIMIT,
  TONIGHT_EMPTY_LOOP,
  timeOfDayBoost,
} from '../tonight-home';

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'neumos',
    name: 'Neumos',
    neighborhood: 'Capitol Hill',
    location: { lat: 47.614, lng: -122.32, address: '1 Pike' },
    pulseScore: 90,
    inventorySource: 'curated-seed',
    seeded: true,
    ...overrides,
  };
}

function makePulse(overrides: Partial<Pulse> = {}): Pulse {
  return {
    id: 'p1',
    userId: 'u1',
    venueId: 'neumos',
    photos: [],
    energyRating: 'electric',
    caption: 'Go now',
    kind: 'review',
    hasBody: true,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    ...overrides,
  };
}

describe('resolveHomeNeighborhood', () => {
  it('prefers a saved nearby venue neighborhood', () => {
    const venues = [
      makeVenue(),
      makeVenue({
        id: 'far',
        neighborhood: 'Ballard',
        location: { lat: 47.668, lng: -122.38, address: 'Ballard' },
      }),
    ];
    expect(resolveHomeNeighborhood(venues, { lat: 47.614, lng: -122.32 }, ['neumos'])).toBe(
      'Capitol Hill'
    );
  });

  it('does not keep a Seattle hood when the catalog is another coast city', () => {
    const pearl = makeVenue({
      id: 'pdx-crystal-ballroom',
      name: 'Crystal Ballroom',
      neighborhood: 'Pearl District',
      city: 'Portland',
      state: 'OR',
      location: { lat: 45.5229, lng: -122.6842, address: '1332 W Burnside St' },
    });
    expect(
      resolveHomeNeighborhood([pearl], { lat: 45.5231, lng: -122.6765 }, [], {
        savedNeighborhood: 'Capitol Hill',
        savedCity: 'Portland',
        persist: false,
      })
    ).toBe('Pearl District');
  });
});

describe('buildTonightHome', () => {
  it('titles Tonight · neighborhood and ranks start-here from live reviews', () => {
    const barrio = makeVenue({
      id: 'barrio',
      name: 'Barrio',
      pulseScore: 70,
    });
    const chop = makeVenue({
      id: 'chop',
      name: 'Chop Suey',
      pulseScore: 40,
    });
    const now = new Date('2026-09-11T04:40:00.000Z');
    const createdAt = new Date(now.getTime() - 8 * 60 * 1000).toISOString();
    const home = buildTonightHome({
      venues: [makeVenue(), barrio, chop],
      pulses: [
        makePulse({ createdAt }),
        makePulse({ id: 'p2', venueId: 'barrio', energyRating: 'buzzing', createdAt }),
        makePulse({ id: 'p3', venueId: 'chop', energyRating: 'chill', createdAt }),
      ],
      userLocation: { lat: 47.614, lng: -122.32 },
      savedVenueIds: ['neumos'],
      now,
    });
    expect(home.title).toBe('Tonight · Capitol Hill');
    expect(home.subtitle).toContain('based on time + saves');
    expect(home.startHere?.venue.name).toBeTruthy();
    expect(home.startHere?.headline).toMatch(/is \w+ right now/);
    expect(home.heatingUp.length).toBeGreaterThan(0);
    expect(home.empty).toBeNull();
  });

  it('teaches the loop when nothing is surging and still suggests a catalog start', () => {
    const home = buildTonightHome({
      venues: [makeVenue({ pulseScore: 0 })],
      pulses: [],
      userLocation: null,
      locationDenied: true,
      savedCity: 'Seattle',
      now: new Date('2026-09-11T04:40:00.000Z'),
    });
    expect(home.title).toContain('Tonight ·');
    expect(home.subtitle).toContain('Launch 33 fallback');
    expect(home.subtitle).toContain('Seattle');
    expect(home.empty?.headline).toBe(TONIGHT_EMPTY_LOOP.headline);
    expect(home.startHere?.suggested).toBe(true);
    expect(home.startHere?.headline).toMatch(/^Start at /);
  });

  it('still starts at a catalog venue that has no neighborhood tag', () => {
    const home = buildTonightHome({
      venues: [makeVenue({ neighborhood: undefined, pulseScore: 10 })],
      pulses: [],
      userLocation: { lat: 47.614, lng: -122.32 },
      now: new Date('2026-09-11T04:40:00.000Z'),
    });
    expect(home.empty?.headline).toBe(TONIGHT_EMPTY_LOOP.headline);
    expect(home.startHere?.venue.name).toBe('Neumos');
    expect(home.startHere?.suggested).toBe(true);
  });

  it('teaches map → venue → pulse when the catalog is empty', () => {
    const home = buildTonightHome({
      venues: [],
      pulses: [],
      userLocation: null,
      locationDenied: true,
      now: new Date('2026-09-11T04:40:00.000Z'),
    });
    expect(home.startHere).toBeNull();
    expect(home.empty?.headline).toBe(TONIGHT_EMPTY_LOOP.headline);
  });
});

describe('listTonightFollowingVenues', () => {
  it('is honestly empty without saves or follows', () => {
    expect(listTonightFollowingVenues([makeVenue()], [], [])).toEqual([]);
  });

  it('returns saved venues without inventing a friends graph', () => {
    const saved = makeVenue({ id: 'saved', name: 'Barrio' });
    expect(listTonightFollowingVenues([makeVenue(), saved], ['saved'], []).map(v => v.id)).toEqual([
      'saved',
    ]);
  });
});

describe('listTonightFollowingFeed', () => {
  it('lists only persisted follows (follows.target_venue_id) plus the latest live pulse', () => {
    const followed = makeVenue({ id: 'followed', name: 'Barrio' });
    const other = makeVenue();
    const older: Pulse = {
      id: 'old',
      userId: 'u1',
      venueId: 'followed',
      photos: [],
      energyRating: 'chill',
      caption: 'Earlier',
      kind: 'review',
      createdAt: '2026-09-12T01:00:00.000Z',
      expiresAt: '2026-09-12T02:30:00.000Z',
      reactions: { fire: [], eyes: [], skull: [], lightning: [] },
      views: 0,
    };
    const latest: Pulse = {
      ...older,
      id: 'new',
      caption: 'Room is packed',
      createdAt: '2026-09-12T01:40:00.000Z',
    };
    const feed = listTonightFollowingFeed([other, followed], [older, latest], ['followed']);
    expect(feed).toHaveLength(1);
    expect(feed[0]?.venue.id).toBe('followed');
    expect(feed[0]?.latestPulse?.caption).toBe('Room is packed');
  });

  it('stays empty when the user follows nobody', () => {
    expect(listTonightFollowingFeed([makeVenue()], [], [])).toEqual([]);
  });
});

describe('listTonightNearVenues', () => {
  it('falls back to Launch 33 when location is off', () => {
    const near = listTonightNearVenues(
      [
        makeVenue(),
        makeVenue({
          id: 'osm',
          name: 'Random OSM',
          inventorySource: 'osm',
          seeded: false,
        }),
      ],
      null
    );
    expect(near.usedLaunch33Fallback).toBe(true);
    expect(near.venues.map(venue => venue.id)).toEqual(['neumos']);
  });

  it('uses the rankable catalog when nothing is marked Launch 33', () => {
    const near = listTonightNearVenues(
      [
        makeVenue({
          inventorySource: 'osm',
          seeded: false,
        }),
      ],
      null
    );
    expect(near.usedLaunch33Fallback).toBe(true);
    expect(near.venues.map(venue => venue.id)).toEqual(['neumos']);
  });

  it('sorts by geo when a pin is available', () => {
    const far = makeVenue({
      id: 'far',
      name: 'Far Bar',
      location: { lat: 47.668, lng: -122.38, address: 'Ballard' },
    });
    const near = listTonightNearVenues([makeVenue(), far], { lat: 47.614, lng: -122.32 });
    expect(near.usedLaunch33Fallback).toBe(false);
    expect(near.venues[0]?.id).toBe('neumos');
  });
});

describe('compareTonightRank', () => {
  it('prefers curated over OSM when energy is tied', () => {
    const now = new Date('2026-09-11T04:40:00.000Z');
    const curated = makeVenue({ id: 'curated', name: 'Neumos', inventorySource: 'curated-seed' });
    const osm = makeVenue({
      id: 'osm',
      name: 'Nearby Bar',
      inventorySource: 'osm',
      seeded: false,
    });
    expect(compareTonightRank(curated, osm, [], now, { lat: 47.614, lng: -122.32 })).toBeLessThan(
      0
    );
  });

  it('prefers a location-verified pulse over an unverified one when otherwise tied', () => {
    const now = new Date('2026-09-11T04:40:00.000Z');
    const createdAt = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const verified = makeVenue({ id: 'verified', name: 'Verified Room' });
    const remote = makeVenue({ id: 'remote', name: 'Remote Room' });
    const pulses = [
      makePulse({
        venueId: 'verified',
        locationVerified: true,
        createdAt,
        energyRating: 'buzzing',
      }),
      makePulse({
        id: 'p2',
        venueId: 'remote',
        locationVerified: false,
        createdAt,
        energyRating: 'buzzing',
      }),
    ];
    const here = { lat: 47.614, lng: -122.32 };
    expect(compareTonightRank(verified, remote, pulses, now, here)).toBeLessThan(0);
    expect(compareTonightRank(remote, verified, pulses, now, here)).toBeGreaterThan(0);
  });

  it('floats a followed nearby venue that pulsed in the last 90 minutes', () => {
    const now = new Date('2026-09-11T04:40:00.000Z');
    const createdAt = new Date(now.getTime() - 20 * 60 * 1000).toISOString();
    const followed = makeVenue({ id: 'followed', name: 'Followed Room' });
    const hotter = makeVenue({
      id: 'hotter',
      name: 'Hotter Room',
      location: { lat: 47.63, lng: -122.35, address: 'Farther' },
    });
    const pulses = [
      makePulse({
        venueId: 'followed',
        energyRating: 'buzzing',
        createdAt,
        locationVerified: false,
      }),
      makePulse({
        id: 'p2',
        venueId: 'hotter',
        energyRating: 'electric',
        createdAt,
        locationVerified: false,
      }),
    ];
    const here = { lat: 47.614, lng: -122.32 };
    expect(
      compareTonightRank(followed, hotter, pulses, now, here, {
        followedVenueIds: ['followed'],
      })
    ).toBeLessThan(0);
    expect(
      compareTonightRank(followed, hotter, pulses, now, null, {
        followedVenueIds: ['followed'],
      })
    ).toBeGreaterThan(0);
  });
});

describe('buildTonightHome ranking cap', () => {
  it('returns at most 8 ranked cards and uses Capitol Hill focus copy when quiet', () => {
    const now = new Date('2026-09-11T04:40:00.000Z');
    const createdAt = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
    const venues = Array.from({ length: 12 }, (_, index) =>
      makeVenue({
        id: `v${index}`,
        name: `Room ${index}`,
        location: { lat: 47.614 + index * 0.001, lng: -122.32, address: 'Pike' },
      })
    );
    const pulses = venues.map((venue, index) =>
      makePulse({
        id: `p${index}`,
        venueId: venue.id,
        createdAt,
        energyRating: 'electric',
      })
    );
    const home = buildTonightHome({
      venues,
      pulses,
      userLocation: { lat: 47.614, lng: -122.32 },
      now,
    });
    const cards = [home.startHere, ...home.heatingUp, ...home.surging].filter(Boolean);
    expect(cards.length).toBeLessThanOrEqual(TONIGHT_CARD_LIMIT);
    expect(cards.length).toBe(TONIGHT_CARD_LIMIT);
    expect(home.empty).toBeNull();

    const quiet = buildTonightHome({
      venues: [makeVenue()],
      pulses: [],
      userLocation: { lat: 47.614, lng: -122.32 },
      savedNeighborhood: 'Capitol Hill',
      now,
    });
    expect(quiet.empty?.body).toMatch(/focus hood/);
    expect(quiet.title).toBe('Tonight · Capitol Hill');
  });
});

describe('timeOfDayBoost', () => {
  it('boosts music venues at night without inventing energy', () => {
    expect(timeOfDayBoost('Music Venue', 22)).toBeGreaterThan(timeOfDayBoost('Cafe', 22));
    expect(timeOfDayBoost('Restaurant', 17)).toBeGreaterThan(0);
  });
});
