import type { Pulse, Venue } from './types';

export interface PersonalChallenge {
  id: string;
  title: string;
  description: string;
  progress: number;
  goal: number;
  complete: boolean;
}

function uniqueVenueCount(pulses: readonly Pulse[], userId: string): number {
  return new Set(pulses.filter(pulse => pulse.userId === userId).map(pulse => pulse.venueId)).size;
}

function pulsesTonight(pulses: readonly Pulse[], userId: string, now: Date): number {
  const start = new Date(now);
  start.setHours(17, 0, 0, 0);
  if (now.getHours() < 17) start.setDate(start.getDate() - 1);
  return pulses.filter(pulse => pulse.userId === userId && new Date(pulse.createdAt) >= start)
    .length;
}

export function listPersonalChallenges(
  userId: string,
  pulses: readonly Pulse[],
  followedVenueIds: readonly string[],
  venues: readonly Venue[],
  now: Date = new Date()
): PersonalChallenge[] {
  const unique = uniqueVenueCount(pulses, userId);
  const tonight = pulsesTonight(pulses, userId, now);
  const follows = followedVenueIds.filter(id => venues.some(venue => venue.id === id)).length;
  return [
    {
      id: 'pulse-tonight',
      title: 'Pulse tonight',
      description: 'Post one real pulse after 5 PM local time.',
      progress: Math.min(tonight, 1),
      goal: 1,
      complete: tonight >= 1,
    },
    {
      id: 'three-rooms',
      title: 'Three rooms',
      description: 'Pulse from three different venues.',
      progress: Math.min(unique, 3),
      goal: 3,
      complete: unique >= 3,
    },
    {
      id: 'follow-room',
      title: 'Follow a room',
      description: 'Follow one venue you want to track.',
      progress: Math.min(follows, 1),
      goal: 1,
      complete: follows >= 1,
    },
  ];
}
