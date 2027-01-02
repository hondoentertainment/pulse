/**
 * IndexedDB storage for offline-queued video and thumbnail blobs.
 *
 * Raw video blobs are never stored in localStorage because browser storage
 * quotas reject multi-megabyte strings. Each record is keyed by the
 * `VideoPublishJob.id` so `processVideoQueue` can retrieve, upload, and delete
 * blobs cleanly after publish succeeds.
 */

export interface StoredVideoJobBlobs {
  video: Blob;
  thumbnail: Blob | null;
}

export interface VideoBlobStoreAdapter {
  save(jobId: string, blobs: StoredVideoJobBlobs): Promise<void>;
  get(jobId: string): Promise<StoredVideoJobBlobs | null>;
  remove(jobId: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'pulse-video-offline-blobs';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

let customAdapter: VideoBlobStoreAdapter | null = null;

/** Test hook to inject a deterministic adapter in environments without IndexedDB. */
export function setVideoBlobStoreAdapter(adapter: VideoBlobStoreAdapter | null): void {
  customAdapter = adapter;
}

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open video blob IndexedDB'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openBlobDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      const req = run(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function saveVideoJobBlobs(jobId: string, blobs: StoredVideoJobBlobs): Promise<void> {
  if (customAdapter) {
    await customAdapter.save(jobId, blobs);
    return;
  }
  await withStore('readwrite', store => store.put(blobs, jobId));
}

export async function getVideoJobBlobs(jobId: string): Promise<StoredVideoJobBlobs | null> {
  if (customAdapter) {
    return customAdapter.get(jobId);
  }
  const result = await withStore<StoredVideoJobBlobs | undefined>('readonly', store =>
    store.get(jobId)
  );
  return result ?? null;
}

export async function deleteVideoJobBlobs(jobId: string): Promise<void> {
  if (customAdapter) {
    await customAdapter.remove(jobId);
    return;
  }
  await withStore('readwrite', store => store.delete(jobId));
}

export async function clearVideoJobBlobs(): Promise<void> {
  if (customAdapter) {
    await customAdapter.clear();
    return;
  }
  await withStore('readwrite', store => store.clear());
}
