// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@/lib/types';
import { enqueuePulse, markFailed } from '@/lib/offline-queue';
import { enqueueVideoPublish } from '@/lib/video-offline-queue';
import { clearAllOfflineQueues, getCombinedPendingCount } from '@/lib/offline-sync';
import { setVideoBlobStoreAdapter } from '@/lib/video-blob-store';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
  },
}));

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: false,
}));

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({
    unitSystem: 'imperial',
    setUnitSystem: vi.fn(),
    isImperial: true,
  }),
}));

vi.mock('@/hooks/use-notification-settings', () => ({
  useNotificationSettings: () => ({
    settings: {
      friendPulses: true,
      friendNearbyVenues: true,
      trendingVenues: true,
      pulseReactions: true,
      weeklyDigest: false,
    },
    updateSetting: vi.fn(),
  }),
}));

import { SettingsPage } from '@/components/SettingsPage';

const testUser: User = {
  id: 'u-1',
  username: 'nightowl',
  friends: [],
  favoriteVenues: [],
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('SettingsPage offline queue panel', () => {
  beforeEach(() => {
    localStorage.clear();
    setVideoBlobStoreAdapter({
      save: async () => undefined,
      get: async () => null,
      remove: async () => undefined,
      clear: async () => undefined,
    });
  });

  afterEach(() => {
    clearAllOfflineQueues();
    setVideoBlobStoreAdapter(null);
    vi.restoreAllMocks();
  });

  it('displays combined pending count across pulse and video queues, retry ETA, and clears both queues', () => {
    enqueuePulse({ id: 'p-1', venueId: 'v-1', energyRating: 'buzzing', photos: [] });
    markFailed('p-1');
    enqueueVideoPublish({
      id: 'vid-1',
      payload: {
        venueId: 'v-1',
        caption: 'Offline clip',
        hashtags: [],
        videoStorageKey: 'pending/clip.webm',
        durationMs: 5000,
        width: 720,
        height: 1280,
        thumbnailStorageKey: null,
        mime: 'video/webm',
        bytes: 1024,
        venueLat: 47.61,
        venueLng: -122.33,
      },
    });

    render(
      <SettingsPage
        currentUser={testUser}
        onBack={() => undefined}
        onUpdateUser={() => undefined}
      />
    );

    expect(screen.getByText('2 pending')).toBeInTheDocument();
    expect(screen.getByText(/Next retry ETA:/i)).toBeInTheDocument();
    expect(screen.getByText(/1 failed item/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear Queue/i }));
    expect(getCombinedPendingCount()).toBe(0);
    expect(screen.getByText('0 pending')).toBeInTheDocument();
  });
});
