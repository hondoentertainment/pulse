/**
 * Video-specific offline queue.
 *
 * Reuses the same connectivity/backoff primitives as `offline-queue.ts`
 * without widening the `QueuedPulse` shape (which is narrow by design — it
 * only holds the fields the pulse-creation endpoint needs).
 *
 * Storage layout mirrors the existing queue: a single localStorage key holds
 * a JSON array. When the user publishes a video while offline we push a
 * `VideoPublishJob`; the sync layer drains it when connectivity returns.
 */

import type { PublishVideoPulseInput } from '@/lib/video-client';
import {
  isOnline,
  MAX_QUEUE_RETRIES,
  notifyOfflineQueueChanged,
  type QueueSyncStatus,
} from '@/lib/offline-queue';
import { clearVideoJobBlobs, deleteVideoJobBlobs } from '@/lib/video-blob-store';

const QUEUE_KEY = 'pulse_video_publish_queue';
const VIDEO_SYNC_STATUS_KEY = 'pulse_video_queue_sync_status';

export interface VideoPublishJob {
  /** Client-generated id for idempotency. */
  id: string;
  /** Discriminator so the drainer can route entries. */
  type: 'video-publish';
  /** The publish payload the Edge Function expects. */
  payload: PublishVideoPulseInput;
  /** Optional preview URL for offline rendering — never uploaded. */
  localPreviewUrl?: string;
  queuedAt: string;
  lastFailedAt?: string;
  retryCount: number;
  status: 'pending' | 'syncing' | 'failed';
}

let activeVideoProcessPromise: Promise<{ synced: number; failed: number }> | null = null;

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function readQueue(): VideoPublishJob[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as VideoPublishJob[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: VideoPublishJob[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Storage full — drop failed items first, then any over-quota tail.
    const filtered = queue.filter(q => q.status !== 'failed');
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(filtered));
    } catch {
      /* give up — next attempt will retry */
    }
  }
}

export function enqueueVideoPublish(
  job: Omit<VideoPublishJob, 'queuedAt' | 'retryCount' | 'status' | 'type'>
): VideoPublishJob {
  const queue = readQueue();
  const existing = queue.find(q => q.id === job.id);
  if (existing) return existing;

  const queued: VideoPublishJob = {
    ...job,
    type: 'video-publish',
    queuedAt: new Date().toISOString(),
    retryCount: 0,
    status: 'pending',
  };
  queue.push(queued);
  writeQueue(queue);
  notifyOfflineQueueChanged();
  return queued;
}

export function getVideoQueue(): VideoPublishJob[] {
  return readQueue();
}

export function getPendingVideoPublishCount(): number {
  return readQueue().filter(q => q.status === 'pending' || q.status === 'failed').length;
}

export function dequeueVideoPublish(id: string): void {
  writeQueue(readQueue().filter(q => q.id !== id));
  notifyOfflineQueueChanged();
}

export function markVideoPublishSyncing(id: string): void {
  writeQueue(readQueue().map(q => (q.id === id ? { ...q, status: 'syncing' as const } : q)));
  notifyOfflineQueueChanged();
}

export function recoverStaleSyncingVideos(): void {
  if (activeVideoProcessPromise) return;
  const queue = readQueue();
  if (!queue.some(q => q.status === 'syncing')) return;
  writeQueue(queue.map(q => (q.status === 'syncing' ? { ...q, status: 'pending' as const } : q)));
  notifyOfflineQueueChanged();
}

export function markVideoPublishFailed(id: string): void {
  const nowIso = new Date().toISOString();
  const updated = readQueue().map(q =>
    q.id === id
      ? { ...q, status: 'failed' as const, retryCount: q.retryCount + 1, lastFailedAt: nowIso }
      : q
  );
  const dropped = updated.filter(q => q.retryCount > MAX_QUEUE_RETRIES);
  // Drop items that have exceeded the retry ceiling so the queue doesn't
  // grow unboundedly.
  writeQueue(updated.filter(q => q.retryCount <= MAX_QUEUE_RETRIES));
  for (const job of dropped) {
    void deleteVideoJobBlobs(job.id).catch(() => undefined);
  }
  notifyOfflineQueueChanged();
}

export function getVideoQueueRetryInfo(): { failedCount: number; nextRetryInMs: number | null } {
  const failedItems = readQueue()
    .filter(item => item.status === 'failed')
    .sort((left, right) => {
      const leftTs = new Date(left.lastFailedAt ?? left.queuedAt).getTime();
      const rightTs = new Date(right.lastFailedAt ?? right.queuedAt).getTime();
      return leftTs - rightTs;
    });

  if (failedItems.length === 0) {
    return { failedCount: 0, nextRetryInMs: null };
  }

  const nextCandidate = failedItems[0];
  const backoffMs = Math.min(30000, 1000 * Math.pow(2, nextCandidate.retryCount));
  const anchorMs = new Date(nextCandidate.lastFailedAt ?? nextCandidate.queuedAt).getTime();
  const sinceAnchorMs = Date.now() - anchorMs;
  return {
    failedCount: failedItems.length,
    nextRetryInMs: Math.max(0, backoffMs - sinceAnchorMs),
  };
}

export function getLastVideoQueueSyncStatus(): QueueSyncStatus {
  try {
    const raw = localStorage.getItem(VIDEO_SYNC_STATUS_KEY);
    if (!raw) return { lastSyncedCount: 0, lastFailedCount: 0 };
    const parsed = JSON.parse(raw) as QueueSyncStatus;
    return {
      lastAttemptAt: parsed.lastAttemptAt,
      lastSuccessAt: parsed.lastSuccessAt,
      lastFailureAt: parsed.lastFailureAt,
      lastSyncedCount: parsed.lastSyncedCount ?? 0,
      lastFailedCount: parsed.lastFailedCount ?? 0,
      lastBatchDurationMs: parsed.lastBatchDurationMs,
    };
  } catch {
    return { lastSyncedCount: 0, lastFailedCount: 0 };
  }
}

export function clearVideoQueue(): void {
  try {
    localStorage.removeItem(QUEUE_KEY);
  } catch {
    /* noop */
  }
  void clearVideoJobBlobs().catch(() => undefined);
  notifyOfflineQueueChanged();
}

/**
 * Drain the queue with exponential backoff and an in-flight lock.
 * The caller supplies the submit function; this module owns local queue state.
 */
export async function processVideoQueue(
  submit: (job: VideoPublishJob) => Promise<boolean>
): Promise<{ synced: number; failed: number }> {
  if (!isOnline()) return { synced: 0, failed: 0 };
  if (activeVideoProcessPromise) return activeVideoProcessPromise;

  activeVideoProcessPromise = (async () => {
    const pending = readQueue().filter(q => q.status === 'pending' || q.status === 'failed');
    let synced = 0;
    let failed = 0;
    const batchStart = Date.now();

    for (const job of pending) {
      if (!isOnline()) break;

      if (job.retryCount > 0) {
        const retryDelayMs = Math.min(30000, 1000 * Math.pow(2, job.retryCount));
        await wait(retryDelayMs);
        if (!isOnline()) break;
      }

      markVideoPublishSyncing(job.id);
      try {
        const ok = await submit(job);
        if (ok) {
          dequeueVideoPublish(job.id);
          synced++;
        } else {
          markVideoPublishFailed(job.id);
          failed++;
        }
      } catch {
        markVideoPublishFailed(job.id);
        failed++;
      }
    }

    if (pending.length > 0) {
      const elapsedMs = Date.now() - batchStart;
      const nowIso = new Date().toISOString();
      const currentStatus = getLastVideoQueueSyncStatus();
      const nextStatus: QueueSyncStatus = {
        ...currentStatus,
        lastAttemptAt: nowIso,
        lastSyncedCount: synced,
        lastFailedCount: failed,
        lastBatchDurationMs: elapsedMs,
      };
      if (synced > 0) nextStatus.lastSuccessAt = nowIso;
      if (failed > 0) nextStatus.lastFailureAt = nowIso;
      try {
        localStorage.setItem(VIDEO_SYNC_STATUS_KEY, JSON.stringify(nextStatus));
      } catch {
        /* noop */
      }
      notifyOfflineQueueChanged();
    }

    return { synced, failed };
  })();

  try {
    return await activeVideoProcessPromise;
  } finally {
    activeVideoProcessPromise = null;
  }
}
