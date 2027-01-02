import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pulse, Venue } from '../types';
import {
  IOS_WIDGET_TRENDING_KEY,
  buildIosWidgetTrendingPayload,
  syncIosWidgetTrending,
} from '../ios-widget-bridge';
import { Platform } from '../platform';

function makeVenue(id: string, name: string): Venue {
  return {
    id,
    name,
    location: { lat: 47.6145, lng: -122.3205, address: 'Seattle, WA' },
    pulseScore: 0,
  };
}

function makePulse(
  id: string,
  venueId: string,
  energyRating: Pulse['energyRating'],
  createdAt: string
): Pulse {
  return {
    id,
    userId: 'u1',
    venueId,
    photos: [],
    energyRating,
    createdAt,
    expiresAt: new Date(Date.parse(createdAt) + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
  };
}

describe('ios widget bridge', () => {
  const originalCap = (globalThis as unknown as { Capacitor?: unknown }).Capacitor;

  beforeEach(() => {
    delete (globalThis as unknown as { Capacitor?: unknown }).Capacitor;
  });

  afterEach(() => {
    (globalThis as unknown as { Capacitor?: unknown }).Capacitor = originalCap;
    vi.restoreAllMocks();
  });

  it('returns an empty list when no fresh live pulses exist (never invents crowds)', () => {
    const now = Date.parse('2026-12-21T05:00:00.000Z');
    const stale = new Date(now - 95 * 60 * 1000).toISOString();
    const payload = buildIosWidgetTrendingPayload({
      city: 'Seattle',
      venues: [makeVenue('v1', 'Neumos')],
      pulses: [makePulse('p1', 'v1', 'electric', stale)],
      now,
    });

    expect(payload.city).toBe('Seattle');
    expect(payload.venues).toEqual([]);
  });

  it('ranks up to 3 venues with real live pulses inside the 90-minute window', () => {
    const now = Date.parse('2026-12-21T05:00:00.000Z');
    const fresh = new Date(now - 15 * 60 * 1000).toISOString();
    const payload = buildIosWidgetTrendingPayload({
      city: 'New York',
      venues: [
        makeVenue('v1', 'Dead Rabbit'),
        makeVenue('v2', 'Attaboy'),
        makeVenue('v3', 'Employees Only'),
        makeVenue('v4', 'Dante'),
      ],
      pulses: [
        makePulse('p1', 'v1', 'electric', fresh),
        makePulse('p2', 'v2', 'chill', fresh),
        makePulse('p3', 'v3', 'buzzing', fresh),
        makePulse('p4', 'v4', 'dead', fresh),
      ],
      now,
    });

    expect(payload.venues).toEqual([
      { id: 'v1', name: 'Dead Rabbit', score: 90, label: 'Electric' },
      { id: 'v3', name: 'Employees Only', score: 65, label: 'Buzzing' },
      { id: 'v2', name: 'Attaboy', score: 35, label: 'Chill' },
    ]);
  });

  it('no-ops on web and writes widget:trending on native iOS', async () => {
    const spy = vi.spyOn(Platform.preferences, 'set').mockResolvedValue(true);
    const payload = buildIosWidgetTrendingPayload({
      city: 'Seattle',
      venues: [],
      pulses: [],
      now: Date.parse('2026-12-21T05:00:00.000Z'),
    });

    expect(await syncIosWidgetTrending(payload)).toBe(false);
    expect(spy).not.toHaveBeenCalled();

    (globalThis as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };

    expect(await syncIosWidgetTrending(payload)).toBe(true);
    expect(spy).toHaveBeenCalledWith(IOS_WIDGET_TRENDING_KEY, JSON.stringify(payload));
  });
});
