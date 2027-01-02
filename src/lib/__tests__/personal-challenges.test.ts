import { describe, expect, it } from 'vitest';
import { listPersonalChallenges } from '../personal-challenges';
import type { Pulse, Venue } from '../types';

const venue: Venue = {
  id: 'v1',
  name: 'Neumos',
  location: { lat: 47.6, lng: -122.3, address: 'Pike' },
  pulseScore: 0,
};

function pulse(venueId: string, createdAt: string): Pulse {
  return {
    id: `p-${venueId}`,
    userId: 'u1',
    venueId,
    photos: [],
    createdAt,
    expiresAt: createdAt,
    energyRating: 'chill',
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
  };
}

describe('personal challenges', () => {
  it('starts empty and only counts the signed-in user activity', () => {
    const now = new Date('2026-12-20T22:00:00');
    const rows = listPersonalChallenges(
      'u1',
      [pulse('v1', '2026-12-20T21:00:00')],
      ['v1'],
      [venue],
      now
    );
    expect(rows.find(row => row.id === 'pulse-tonight')?.complete).toBe(true);
    expect(rows.find(row => row.id === 'follow-room')?.complete).toBe(true);
    expect(rows.find(row => row.id === 'three-rooms')?.progress).toBe(1);
  });
});
