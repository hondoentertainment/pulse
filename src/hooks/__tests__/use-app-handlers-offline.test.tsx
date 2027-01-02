// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { Pulse, User, Venue } from '@/lib/types';
import { clearQueue, getQueue } from '@/lib/offline-queue';

const mocks = vi.hoisted(() => ({
  uploadPulseToSupabase: vi.fn(),
  createCheckIn: vi.fn(),
  getUserIdOrNull: vi.fn(),
  navigate: vi.fn(),
  setPulses: vi.fn(),
  setQueuedPulseCount: vi.fn(),
  setCreateDialogOpen: vi.fn(),
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
  },
}));

const venue: Venue = {
  id: 'venue-1',
  name: 'The Crocodile',
  location: { lat: 47.61, lng: -122.33, address: '2505 1st Ave' },
  pulseScore: 50,
};

const currentUser: User = {
  id: 'user-1',
  username: 'nightowl',
  friends: [],
  createdAt: '2026-01-01T00:00:00.000Z',
};

let pulsesState: Pulse[] = [];

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('sonner', () => ({ toast: mocks.toast }));

vi.mock('@/lib/supabase-api', () => ({
  uploadPulseToSupabase: mocks.uploadPulseToSupabase,
  togglePulseReactionInSupabase: vi.fn(),
}));

vi.mock('@/lib/auth/require-auth', () => ({
  getUserIdOrNull: mocks.getUserIdOrNull,
}));

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: true,
  CheckInData: {
    createCheckIn: mocks.createCheckIn,
  },
  CrewTonightData: {},
  DoorPinData: {},
  FollowData: {},
  PulseAgreeData: {},
  PulseData: {},
  PulseReplyData: {},
  UserBlockData: {},
  VenueFollowData: {},
}));

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: { access_token: 'tok-123', user: { id: 'user-1' } },
    isPlaceholder: false,
    updateProfile: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-app-state', () => ({
  useAppState: () => ({
    venues: [venue],
    pulses: pulsesState,
    currentUser,
    userLocation: { lat: 47.61, lng: -122.33 },
    setActiveTab: vi.fn(),
    setSelectedVenue: vi.fn(),
    setPulses: (updater: ((prev: Pulse[] | undefined) => Pulse[]) | Pulse[]) => {
      pulsesState = typeof updater === 'function' ? updater(pulsesState) : updater;
      mocks.setPulses(pulsesState);
    },
    setVenues: vi.fn(),
    setNotifications: vi.fn(),
    setHashtags: vi.fn(),
    setStories: vi.fn(),
    setEvents: vi.fn(),
    setCrewCheckIns: vi.fn(),
    setPromotions: vi.fn(),
    setContentReports: vi.fn(),
    setUserBlocks: vi.fn(),
    venueForPulse: venue,
    setVenueForPulse: vi.fn(),
    setCreateDialogOpen: mocks.setCreateDialogOpen,
    setQueuedPulseCount: mocks.setQueuedPulseCount,
    notificationSettings: {},
    crewCheckIns: [],
    crews: [],
  }),
}));

import { useAppHandlers } from '@/hooks/use-app-handlers';

function wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

describe('handleSubmitPulse offline queue and rate-limit behavior', () => {
  beforeEach(() => {
    localStorage.clear();
    clearQueue();
    pulsesState = [];
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    mocks.getUserIdOrNull.mockReset().mockResolvedValue('user-1');
    mocks.uploadPulseToSupabase.mockReset().mockResolvedValue(true);
    mocks.createCheckIn.mockReset().mockResolvedValue({ id: 'ci-1' });
    mocks.setPulses.mockClear();
    mocks.setQueuedPulseCount.mockClear();
    mocks.setCreateDialogOpen.mockClear();
    mocks.toast.error.mockClear();
    mocks.toast.message.mockClear();
    mocks.toast.success.mockClear();
  });

  afterEach(() => {
    clearQueue();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('enqueues pulse with full payload & check-in metadata when offline, keeps isPending=true, and increments queuedPulseCount', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    const { result } = renderHook(() => useAppHandlers(), { wrapper });
    await result.current.handleSubmitPulse({
      energyRating: 'buzzing',
      caption: 'Packed bar, zero cell signal',
      photos: [],
      kind: 'review',
    });

    expect(mocks.uploadPulseToSupabase).not.toHaveBeenCalled();
    expect(mocks.createCheckIn).not.toHaveBeenCalled();

    const queue = getQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].venueId).toBe('venue-1');
    expect(queue[0].pulse?.id).toBe(queue[0].id);
    expect(queue[0].checkIn).toMatchObject({ venueId: 'venue-1', source: 'geo' });
    expect(queue[0].notifyLive).toMatchObject({ venueId: 'venue-1', venueName: 'The Crocodile' });

    expect(pulsesState).toHaveLength(1);
    expect(pulsesState[0].isPending).toBe(true);
    expect(mocks.setQueuedPulseCount).toHaveBeenCalledWith(1);
    expect(mocks.toast.message).toHaveBeenCalledWith(expect.stringContaining('Saved offline'));
  });

  it('enqueues pulse when uploadPulseToSupabase fails with a network error and keeps isPending=true', async () => {
    mocks.uploadPulseToSupabase.mockRejectedValueOnce(new Error('Failed to fetch'));

    const { result } = renderHook(() => useAppHandlers(), { wrapper });
    await result.current.handleSubmitPulse({
      energyRating: 'electric',
      caption: 'Flaky venue wifi',
      photos: [],
      kind: 'review',
    });

    expect(getQueue()).toHaveLength(1);
    expect(pulsesState[0].isPending).toBe(true);
    expect(mocks.setQueuedPulseCount).toHaveBeenCalledWith(1);
  });

  it('fails immediately on server rate-limit rejection and never enqueues for retry', async () => {
    mocks.uploadPulseToSupabase.mockRejectedValueOnce(
      new Error('Wait 2 minutes before another pulse at this venue')
    );

    const { result } = renderHook(() => useAppHandlers(), { wrapper });
    const res = await result.current.handleSubmitPulse({
      energyRating: 'electric',
      caption: 'Too fast!',
      photos: [],
      kind: 'review',
    });

    expect(res).toEqual({ error: 'Wait 2 minutes before another pulse at this venue' });
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'Wait 2 minutes before another pulse at this venue'
    );
    expect(getQueue()).toHaveLength(0);
    expect(pulsesState).toHaveLength(0);
    expect(mocks.setQueuedPulseCount).not.toHaveBeenCalled();
  });

  it('clears isPending and persists check-in when online upload succeeds', async () => {
    const { result } = renderHook(() => useAppHandlers(), { wrapper });
    await result.current.handleSubmitPulse({
      energyRating: 'chill',
      caption: 'Great acoustic set',
      photos: [],
      kind: 'review',
    });

    expect(mocks.uploadPulseToSupabase).toHaveBeenCalledTimes(1);
    expect(mocks.createCheckIn).toHaveBeenCalledTimes(1);
    expect(getQueue()).toHaveLength(0);
    expect(pulsesState).toHaveLength(1);
    expect(pulsesState[0].isPending).toBe(false);
  });
});
