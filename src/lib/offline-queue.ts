import type { EnergyRating, Pulse } from './types';
import type { CreateCheckInInput } from './data/check-ins';

/**
 * Offline-First Pulse Queue
 *
 * Queues pulse submissions when offline and syncs when connectivity returns.
 * Uses localStorage for lightweight pulse metadata persistence.
 */

const QUEUE_KEY = 'pulse_offline_queue';
const SYNC_STATUS_KEY = 'pulse_queue_sync_status';
export const OFFLINE_QUEUE_CHANGED_EVENT = 'pulse:offline-queue-changed';
export const MAX_QUEUE_RETRIES = 5;

export interface QueuedNotifyLivePayload {
  venueId: string;
  venueName: string;
  caption: string;
  energyRating: EnergyRating;
  lat: number;
  lng: number;
}

export interface QueuedPulse {
  id: string;
  venueId: string;
  energyRating: EnergyRating;
  caption?: string;
  photos: string[];
  hashtags?: string[];
  /** Full client-generated pulse payload (preserving UUID for idempotency). */
  pulse?: Pulse;
  /** Check-in metadata replayed after pulse upload succeeds. */
  checkIn?: CreateCheckInInput;
  /** Push notification metadata replayed after pulse upload succeeds. */
  notifyLive?: QueuedNotifyLivePayload;
  queuedAt: string;
  lastFailedAt?: string;
  retryCount: number;
  status: 'pending' | 'syncing' | 'failed';
}

export interface QueueProcessOptions {
  onItemAttempt?: (pulse: QueuedPulse) => void;
  onItemResult?: (pulse: QueuedPulse, success: boolean, elapsedMs: number) => void;
  onBatchComplete?: (summary: {
    synced: number;
    failed: number;
    total: number;
    elapsedMs: number;
  }) => void;
}

export interface QueueSyncStatus {
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastSyncedCount: number;
  lastFailedCount: number;
  lastBatchDurationMs?: number;
}

const queueChangeListeners = new Set<() => void>();
let activeProcessPromise: Promise<{ synced: number; failed: number }> | null = null;

export function notifyOfflineQueueChanged(): void {
  for (const listener of queueChangeListeners) {
    try {
      listener();
    } catch {
      /* isolate subscriber errors */
    }
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof Event !== 'undefined'
  ) {
    try {
      window.dispatchEvent(new Event(OFFLINE_QUEUE_CHANGED_EVENT));
    } catch {
      /* noop */
    }
  }
}

export function subscribeOfflineQueueChanges(listener: () => void): () => void {
  queueChangeListeners.add(listener);
  return () => {
    queueChangeListeners.delete(listener);
  };
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Add a pulse to the offline queue (deduplicated by pulse ID).
 */
export function enqueuePulse(
  pulse: Omit<QueuedPulse, 'queuedAt' | 'retryCount' | 'status'>
): QueuedPulse {
  const queue = getQueue();
  const existing = queue.find(q => q.id === pulse.id);
  if (existing) {
    return existing;
  }
  const queued: QueuedPulse = {
    ...pulse,
    queuedAt: new Date().toISOString(),
    retryCount: 0,
    status: 'pending',
  };
  queue.push(queued);
  saveQueue(queue);
  notifyOfflineQueueChanged();
  return queued;
}

/**
 * Get all queued pulses.
 */
export function getQueue(): QueuedPulse[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Save queue to storage.
 */
function saveQueue(queue: QueuedPulse[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Storage full — drop oldest failed items
    const filtered = queue.filter(q => q.status !== 'failed');
    localStorage.setItem(QUEUE_KEY, JSON.stringify(filtered));
  }
}

/**
 * Remove a pulse from the queue after successful sync.
 */
export function dequeuePulse(id: string): void {
  const queue = getQueue().filter(q => q.id !== id);
  saveQueue(queue);
  notifyOfflineQueueChanged();
}

/**
 * Mark a queued pulse as syncing.
 */
export function markSyncing(id: string): void {
  const queue = getQueue().map(q => (q.id === id ? { ...q, status: 'syncing' as const } : q));
  saveQueue(queue);
  notifyOfflineQueueChanged();
}

/**
 * Reset any orphaned `syncing` items (e.g. from a crashed/closed tab) back to `pending`.
 */
export function recoverStaleSyncingPulses(): void {
  if (activeProcessPromise) return;
  const queue = getQueue();
  if (!queue.some(q => q.status === 'syncing')) return;
  saveQueue(queue.map(q => (q.status === 'syncing' ? { ...q, status: 'pending' as const } : q)));
  notifyOfflineQueueChanged();
}

/**
 * Mark a queued pulse as failed and increment retry count.
 */
export function markFailed(id: string): void {
  const nowIso = new Date().toISOString();
  const queue = getQueue().map(q =>
    q.id === id
      ? { ...q, status: 'failed' as const, retryCount: q.retryCount + 1, lastFailedAt: nowIso }
      : q
  );
  // Drop items that have failed too many times
  saveQueue(queue.filter(q => q.retryCount <= MAX_QUEUE_RETRIES));
  notifyOfflineQueueChanged();
}

/**
 * Get count of pending items in the queue.
 */
export function getPendingCount(): number {
  return getQueue().filter(q => q.status === 'pending' || q.status === 'failed').length;
}

export function getQueueRetryInfo(): { failedCount: number; nextRetryInMs: number | null } {
  const failedItems = getQueue()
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

/**
 * Clear the entire queue.
 */
export function clearQueue(): void {
  localStorage.removeItem(QUEUE_KEY);
  notifyOfflineQueueChanged();
}

export function getLastQueueSyncStatus(): QueueSyncStatus {
  try {
    const raw = localStorage.getItem(SYNC_STATUS_KEY);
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

/**
 * Check if the browser is online.
 */
export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

/**
 * Client-side connectivity listeners own offline replay.
 * Kept as a no-op export for backward compatibility with existing callers.
 */
export function requestBackgroundSync(): void {
  // Intentionally a no-op: offline replay is owned by registerConnectivityListeners + processQueue.
}

/**
 * Register online/offline event listeners.
 * Returns a cleanup function.
 */
export function registerConnectivityListeners(
  onOnline: () => void,
  onOffline: () => void
): () => void {
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}

/**
 * Process the offline queue — attempt to sync all pending items.
 * Guarded with an in-flight lock so concurrent reconnect events do not double-submit.
 */
export async function processQueue(
  submitFn: (pulse: QueuedPulse) => Promise<boolean>,
  options?: QueueProcessOptions
): Promise<{ synced: number; failed: number }> {
  if (!isOnline()) return { synced: 0, failed: 0 };
  if (activeProcessPromise) return activeProcessPromise;

  activeProcessPromise = (async () => {
    const queue = getQueue();
    const pending = queue.filter(q => q.status === 'pending' || q.status === 'failed');
    let synced = 0;
    let failed = 0;
    const batchStart = Date.now();

    for (const item of pending) {
      if (!isOnline()) break;

      // Exponential backoff for retried failures to reduce rapid retry loops.
      if (item.retryCount > 0) {
        const retryDelayMs = Math.min(30000, 1000 * Math.pow(2, item.retryCount));
        await wait(retryDelayMs);
        if (!isOnline()) break;
      }

      options?.onItemAttempt?.(item);
      markSyncing(item.id);
      const attemptStart = Date.now();
      try {
        const success = await submitFn(item);
        if (success) {
          dequeuePulse(item.id);
          synced++;
          options?.onItemResult?.(item, true, Date.now() - attemptStart);
        } else {
          markFailed(item.id);
          failed++;
          options?.onItemResult?.(item, false, Date.now() - attemptStart);
        }
      } catch {
        markFailed(item.id);
        failed++;
        options?.onItemResult?.(item, false, Date.now() - attemptStart);
      }
    }

    const elapsedMs = Date.now() - batchStart;
    options?.onBatchComplete?.({
      synced,
      failed,
      total: pending.length,
      elapsedMs,
    });

    if (pending.length > 0) {
      const nowIso = new Date().toISOString();
      const currentStatus = getLastQueueSyncStatus();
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
        localStorage.setItem(SYNC_STATUS_KEY, JSON.stringify(nextStatus));
      } catch {
        /* ignore storage quota errors for status metadata */
      }
      notifyOfflineQueueChanged();
    }

    return { synced, failed };
  })();

  try {
    return await activeProcessPromise;
  } finally {
    activeProcessPromise = null;
  }
}
