// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearVideoQueue, getVideoQueue } from '@/lib/video-offline-queue';
import {
  getVideoJobBlobs,
  setVideoBlobStoreAdapter,
  type StoredVideoJobBlobs,
} from '@/lib/video-blob-store';

const mocks = vi.hoisted(() => ({
  compressVideo: vi.fn(),
  requestUploadUrl: vi.fn(),
  uploadVideo: vi.fn(),
  publishVideoPulse: vi.fn(),
}));

vi.mock('@/lib/video-compression', () => ({
  compressVideo: mocks.compressVideo,
  formatFileSize: (n: number) => `${n} B`,
}));

vi.mock('@/lib/video-client', () => ({
  requestUploadUrl: mocks.requestUploadUrl,
  uploadVideo: mocks.uploadVideo,
}));

vi.mock('@/lib/data/video-pulses', () => ({
  publishVideoPulse: mocks.publishVideoPulse,
}));

import { VideoCaptureSheet } from '@/components/video/VideoCaptureSheet';

describe('VideoCaptureSheet offline persistence', () => {
  const blobStore = new Map<string, StoredVideoJobBlobs>();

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

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview-1');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    // Make <video> elements resolve metadata/data events immediately in jsdom.
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === 'video') {
        Object.defineProperty(el, 'videoWidth', { value: 720, configurable: true });
        Object.defineProperty(el, 'videoHeight', { value: 1280, configurable: true });
        Object.defineProperty(el, 'duration', { value: 6, configurable: true });
        queueMicrotask(() => {
          (el as HTMLVideoElement).onloadedmetadata?.(new Event('loadedmetadata'));
          (el as HTMLVideoElement).onloadeddata?.(new Event('loadeddata'));
        });
      }
      if (tagName === 'canvas') {
        (el as HTMLCanvasElement).getContext = vi.fn().mockReturnValue({
          drawImage: vi.fn(),
        });
        (el as HTMLCanvasElement).toBlob = (cb: BlobCallback) => {
          cb(new Blob(['thumb-jpg'], { type: 'image/jpeg' }));
        };
      }
      return el;
    });

    mocks.compressVideo
      .mockReset()
      .mockResolvedValue(new Blob(['compressed-video-data'], { type: 'video/webm' }));
    mocks.requestUploadUrl.mockReset();
    mocks.uploadVideo.mockReset();
    mocks.publishVideoPulse.mockReset();
  });

  afterEach(() => {
    clearVideoQueue();
    setVideoBlobStoreAdapter(null);
    vi.restoreAllMocks();
  });

  it('persists video and thumbnail blobs to IndexedDB and queues job when offline without storing blobs in localStorage', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    render(
      <VideoCaptureSheet
        open
        onClose={() => undefined}
        venueId="venue-1"
        venueLat={47.61}
        venueLng={-122.33}
      />
    );

    const fileInput = screen.getByTestId('video-capture-file') as HTMLInputElement;
    const file = new File(['raw-video'], 'clip.webm', { type: 'video/webm' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    const publishButton = await screen.findByTestId('video-capture-publish');
    fireEvent.change(screen.getByTestId('video-capture-caption'), {
      target: { value: 'Offline rooftop set' },
    });
    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(screen.getByText(/Saved offline/i)).toBeInTheDocument();
    });

    const jobs = getVideoQueue();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload.caption).toBe('Offline rooftop set');
    expect(jobs[0].payload.venueId).toBe('venue-1');
    expect(mocks.requestUploadUrl).not.toHaveBeenCalled();

    const stored = await getVideoJobBlobs(jobs[0].id);
    expect(stored).not.toBeNull();
    expect(stored?.video).toBeInstanceOf(Blob);
    expect(stored?.thumbnail).toBeInstanceOf(Blob);

    // Ensure raw video blob bytes are NOT persisted in localStorage
    const rawQueue = localStorage.getItem('pulse_video_publish_queue') ?? '';
    expect(rawQueue).not.toContain('compressed-video-data');
  });
});
