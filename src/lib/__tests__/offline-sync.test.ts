import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import type { Pulse } from '@/lib/types';
import {
  clearQueue,
  enqueuePulse,
  getPendingCount,
  getQueue,
  markFailed,
  processQueue,
} from '@/lib/offline-queue';
import {
  clearVideoQueue,
  enqueueVideoPublish,
  getPendingVideoPublishCount,
  getVideoQueue,
  markVideoPublishFailed,
  processVideoQueue,
} from '@/lib/video-offline-queue';
import {
  getVideoJobBlobs,
  saveVideoJobBlobs,
  setVideoBlobStoreAdapter,
  type StoredVideoJobBlobs,
} from '@/lib/video-blob-store';

const mocks = vi.hoisted(() => ({
  uploadPulseToSupabase: vi.fn(),
  createCheckIn: vi.fn(),
  requestUploadUrl: vi.fn(),
  uploadVideo: vi.fn(),
  publishVideoPulse: vi.fn(),
}));

vi.mock('@/lib/supabase-api', () => ({
  uploadPulseToSupabase: mocks.uploadPulseToSupabase,
}));

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: true,
  CheckInData: {
    createCheckIn: mocks.createCheckIn,
  },
}));

vi.mock('@/lib/video-client', () => ({
  requestUploadUrl: mocks.requestUploadUrl,
  uploadVideo: mocks.uploadVideo,
}));

vi.mock('@/lib/data/video-pulses', () => ({
  publishVideoPulse: mocks.publishVideoPulse,
}));

import {
  clearAllOfflineQueues,
  drainOfflineQueues,
  getCombinedPendingCount,
  getCombinedQueueRetryInfo,
  getCombinedQueueSyncStatus,
  hasActiveSupabaseSession,
} from '@/lib/offline-sync';

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    access_token: 'valid-token-123',
    refresh_token: 'refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: 'user-1',
      aud: 'authenticated',
      created_at: '2026-01-01T00:00:00Z',
      app_metadata: {},
      user_metadata: {},
    },
    ...overrides,
  } as Session;
}

function makePulse(id: string): Pulse {
  return {
    id,
    userId: 'user-1',
    venueId: 'venue-1',
    photos: [],
    energyRating: 'buzzing',
    caption: 'Live band starting now',
    hashtags: ['live'],
    createdAt: '2026-01-01T01:00:00.000Z',
    expiresAt: '2026-01-01T02:30:00.000Z',
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    isPending: true,
    kind: 'review',
    locationVerified: true,
    hasBody: true,
  };
}

describe('offline-sync orchestration', () => {
  const blobStore = new Map<string, StoredVideoJobBlobs>();
  const fetchSpy = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    blobStore.clear();
    setVideoBlobStoreAdapter({
      save: async (id, blobs) => {
        blobStore.set(id, blobs);
      },
      get: async id => blobStore.get(id) ?? null,
      remove: async id => {
        blobStore.delete(id);
      },
      clear: async () => {
        blobStore.clear();
      },
    });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockResolvedValue({ ok: true });
    mocks.uploadPulseToSupabase.mockReset().mockResolvedValue(true);
    mocks.createCheckIn.mockReset().mockResolvedValue({ id: 'ci-1' });
    mocks.requestUploadUrl.mockReset().mockResolvedValue({
      ok: true,
      data: {
        bucket: 'videos',
        path: 'u1/pulse-1.webm',
        signedUrl: 'https://storage.example/upload',
        mime: 'video/webm',
        maxBytes: 25_000_000,
        expiresAt: '2026-01-01T02:00:00Z',
      },
    });
    mocks.uploadVideo.mockReset().mockResolvedValue({ ok: true, data: { uploaded: true } });
    mocks.publishVideoPulse
      .mockReset()
      .mockResolvedValue({ ok: true, data: { pulse: { id: 'vp-1' } } });
  });

  afterEach(() => {
    clearAllOfflineQueues();
    setVideoBlobStoreAdapter(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('drains queued pulse with UUID preserved, replays check-in & notify-live, and updates count to 0', async () => {
    const pulseUuid = '550e8400-e29b-41d4-a716-446655440000';
    const pulse = makePulse(pulseUuid);
    enqueuePulse({
      id: pulseUuid,
      venueId: 'venue-1',
      energyRating: 'buzzing',
      caption: pulse.caption,
      photos: [],
      pulse,
      checkIn: {
        venueId: 'venue-1',
        lat: 47.61,
        lng: -122.33,
        distanceFromVenueMi: 0.05,
        source: 'geo',
      },
      notifyLive: {
        venueId: 'venue-1',
        venueName: 'The Crocodile',
        caption: 'Live band starting now',
        energyRating: 'buzzing',
        lat: 47.61,
        lng: -122.33,
      },
    });

    expect(getCombinedPendingCount()).toBe(1);

    const syncedIds: string[] = [];
    const result = await drainOfflineQueues({
      session: makeSession(),
      onPulseSynced: id => syncedIds.push(id),
    });

    expect(result.pulses).toEqual({ synced: 1, failed: 0 });
    expect(result.totalSynced).toBe(1);
    expect(syncedIds).toEqual([pulseUuid]);
    expect(mocks.uploadPulseToSupabase).toHaveBeenCalledWith(
      expect.objectContaining({ id: pulseUuid, venueId: 'venue-1' })
    );
    expect(mocks.createCheckIn).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: 'venue-1', source: 'geo' })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/push/notify-live',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer valid-token-123',
        }),
      })
    );
    expect(getCombinedPendingCount()).toBe(0);
    expect(getQueue()).toHaveLength(0);
  });

  it('drains queued video job using IndexedDB blobs, uploads video + thumbnail, publishes, and deletes blobs', async () => {
    const jobId = 'vid-job-1';
    const videoBlob = new Blob(['fake-video-bytes'], { type: 'video/webm' });
    const thumbBlob = new Blob(['fake-thumb-bytes'], { type: 'image/jpeg' });
    await saveVideoJobBlobs(jobId, { video: videoBlob, thumbnail: thumbBlob });

    enqueueVideoPublish({
      id: jobId,
      payload: {
        venueId: 'venue-1',
        caption: 'Packed dance floor',
        hashtags: [],
        videoStorageKey: 'pending/pulse-1.webm',
        durationMs: 8000,
        width: 720,
        height: 1280,
        thumbnailStorageKey: null,
        mime: 'video/webm',
        bytes: videoBlob.size,
        venueLat: 47.61,
        venueLng: -122.33,
      },
    });

    mocks.requestUploadUrl
      .mockResolvedValueOnce({
        ok: true,
        data: {
          bucket: 'videos',
          path: 'u1/uploaded-video.webm',
          signedUrl: 'https://storage.example/video-put',
          mime: 'video/webm',
          maxBytes: 25_000_000,
          expiresAt: '2026-01-01T02:00:00Z',
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          bucket: 'videos',
          path: 'u1/uploaded-thumb.jpg',
          signedUrl: 'https://storage.example/thumb-put',
          mime: 'video/mp4',
          maxBytes: 5_000_000,
          expiresAt: '2026-01-01T02:00:00Z',
        },
      });

    expect(getCombinedPendingCount()).toBe(1);

    const result = await drainOfflineQueues({ session: makeSession() });

    expect(result.videos).toEqual({ synced: 1, failed: 0 });
    expect(mocks.requestUploadUrl).toHaveBeenCalledTimes(2);
    expect(mocks.uploadVideo).toHaveBeenNthCalledWith(
      1,
      'https://storage.example/video-put',
      videoBlob,
      'video/webm'
    );
    expect(mocks.uploadVideo).toHaveBeenNthCalledWith(
      2,
      'https://storage.example/thumb-put',
      thumbBlob,
      'image/jpeg'
    );
    expect(mocks.publishVideoPulse).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: 'venue-1',
        videoStorageKey: 'u1/uploaded-video.webm',
        thumbnailStorageKey: 'u1/uploaded-thumb.jpg',
      }),
      'valid-token-123'
    );
    expect(getVideoQueue()).toHaveLength(0);
    expect(await getVideoJobBlobs(jobId)).toBeNull();
    expect(getCombinedPendingCount()).toBe(0);
  });

  it('pauses drain when session is missing or expired and resumes when authenticated', async () => {
    enqueuePulse({
      id: '550e8400-e29b-41d4-a716-446655440001',
      venueId: 'venue-1',
      energyRating: 'chill',
      photos: [],
      pulse: makePulse('550e8400-e29b-41d4-a716-446655440001'),
    });

    expect(hasActiveSupabaseSession(null)).toBe(false);
    const expiredSession = makeSession({ expires_at: Math.floor(Date.now() / 1000) - 60 });
    expect(hasActiveSupabaseSession(expiredSession)).toBe(false);

    const r1 = await drainOfflineQueues({ session: null });
    expect(r1.skippedReason).toBe('unauthenticated');
    expect(mocks.uploadPulseToSupabase).not.toHaveBeenCalled();

    const r2 = await drainOfflineQueues({ session: expiredSession });
    expect(r2.skippedReason).toBe('unauthenticated');
    expect(mocks.uploadPulseToSupabase).not.toHaveBeenCalled();
    expect(getPendingCount()).toBe(1);

    const r3 = await drainOfflineQueues({ session: makeSession() });
    expect(r3.skippedReason).toBeUndefined();
    expect(r3.totalSynced).toBe(1);
    expect(getPendingCount()).toBe(0);
  });

  it('guards concurrent drain calls with an in-flight lock so rapid online events never double-submit', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440002';
    enqueuePulse({
      id,
      venueId: 'venue-1',
      energyRating: 'electric',
      photos: [],
      pulse: makePulse(id),
    });
    // Deduplication on enqueue
    enqueuePulse({
      id,
      venueId: 'venue-1',
      energyRating: 'electric',
      photos: [],
      pulse: makePulse(id),
    });
    expect(getQueue()).toHaveLength(1);

    let releaseUpload!: () => void;
    mocks.uploadPulseToSupabase.mockImplementation(
      () =>
        new Promise<boolean>(resolve => {
          releaseUpload = () => resolve(true);
        })
    );

    const session = makeSession();
    const p1 = drainOfflineQueues({ session });
    const p2 = drainOfflineQueues({ session });
    const p3 = processQueue(async () => true);

    releaseUpload();
    const [res1, res2, res3] = await Promise.all([p1, p2, p3]);

    expect(mocks.uploadPulseToSupabase).toHaveBeenCalledTimes(1);
    expect(res1.totalSynced).toBe(1);
    expect(res2.totalSynced).toBe(1);
    expect(res3.synced).toBe(1);
  });

  it('guards concurrent processVideoQueue calls and enforces max 5 retries with blob cleanup', async () => {
    const jobId = 'vid-retry-1';
    const blob = new Blob(['video'], { type: 'video/webm' });
    await saveVideoJobBlobs(jobId, { video: blob, thumbnail: null });

    enqueueVideoPublish({
      id: jobId,
      payload: {
        venueId: 'venue-1',
        caption: 'Retry test',
        hashtags: [],
        videoStorageKey: 'pending/retry.webm',
        durationMs: 4000,
        width: 720,
        height: 1280,
        thumbnailStorageKey: null,
        mime: 'video/webm',
        bytes: blob.size,
        venueLat: 47.61,
        venueLng: -122.33,
      },
    });
    // Dedupe on enqueue
    enqueueVideoPublish({
      id: jobId,
      payload: {
        venueId: 'venue-1',
        caption: 'Retry test',
        hashtags: [],
        videoStorageKey: 'pending/retry.webm',
        durationMs: 4000,
        width: 720,
        height: 1280,
        thumbnailStorageKey: null,
        mime: 'video/webm',
        bytes: blob.size,
        venueLat: 47.61,
        venueLng: -122.33,
      },
    });
    expect(getVideoQueue()).toHaveLength(1);

    let resolveSubmit!: (ok: boolean) => void;
    const submit = vi.fn().mockImplementation(
      () =>
        new Promise<boolean>(resolve => {
          resolveSubmit = resolve;
        })
    );
    const c1 = processVideoQueue(submit);
    const c2 = processVideoQueue(submit);
    resolveSubmit(false);
    await Promise.all([c1, c2]);
    expect(submit).toHaveBeenCalledTimes(1);

    const retryInfo = getCombinedQueueRetryInfo();
    expect(retryInfo.failedCount).toBe(1);
    expect(retryInfo.nextRetryInMs).not.toBeNull();

    const status = getCombinedQueueSyncStatus();
    expect(status.lastFailedCount).toBe(1);
    expect(status.lastAttemptAt).toBeDefined();

    // Exceed max retry ceiling (5 attempts -> 6th failure drops item & deletes blob)
    for (let i = 0; i < 5; i++) {
      markVideoPublishFailed(jobId);
    }
    expect(getPendingVideoPublishCount()).toBe(0);
    // Wait a microtask for async blob deletion
    await Promise.resolve();
    expect(await getVideoJobBlobs(jobId)).toBeNull();
  });

  it('combines retry info and pending counts across pulse and video queues', () => {
    enqueuePulse({ id: 'p-1', venueId: 'v-1', energyRating: 'chill', photos: [] });
    markFailed('p-1');
    enqueueVideoPublish({
      id: 'v-1',
      payload: {
        venueId: 'v-1',
        caption: 'clip',
        hashtags: [],
        videoStorageKey: 'pending/clip.webm',
        durationMs: 3000,
        width: 720,
        height: 1280,
        thumbnailStorageKey: null,
        mime: 'video/webm',
        bytes: 123,
        venueLat: 47.6,
        venueLng: -122.3,
      },
    });
    markVideoPublishFailed('v-1');

    expect(getCombinedPendingCount()).toBe(2);
    expect(getCombinedQueueRetryInfo().failedCount).toBe(2);

    clearQueue();
    clearVideoQueue();
    expect(getCombinedPendingCount()).toBe(0);
  });
});
