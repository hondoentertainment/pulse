import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getInstallState } from '../pwa';
import { isAppleMapsPlatform } from '../venue-maps';

describe('iOS platform detection & Universal Links', () => {
  const originalCap = (globalThis as unknown as { Capacitor?: unknown }).Capacitor;
  const originalUa = navigator.userAgent;
  const originalTouch = navigator.maxTouchPoints;

  beforeEach(() => {
    delete (globalThis as unknown as { Capacitor?: unknown }).Capacitor;
  });

  afterEach(() => {
    (globalThis as unknown as { Capacitor?: unknown }).Capacitor = originalCap;
    Object.defineProperty(navigator, 'userAgent', { value: originalUa, configurable: true });
    Object.defineProperty(navigator, 'maxTouchPoints', {
      value: originalTouch,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('treats native Capacitor iOS as installed so web home-screen banner stays hidden', () => {
    (globalThis as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    const state = getInstallState();
    expect(state.isInstalled).toBe(true);
    expect(state.canInstall).toBe(false);
    expect(state.platform).toBe('ios');
    expect(isAppleMapsPlatform()).toBe(true);
  });

  it('detects iPadOS desktop-class Safari UA via maxTouchPoints', () => {
    const ipadUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    Object.defineProperty(navigator, 'userAgent', { value: ipadUa, configurable: true });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });

    expect(getInstallState().platform).toBe('ios');
    expect(isAppleMapsPlatform(ipadUa, 5)).toBe(true);
    expect(isAppleMapsPlatform(ipadUa, 0)).toBe(false);
  });

  it('ships valid apple-app-site-association JSON with venue and neighborhood components', () => {
    const raw = readFileSync(
      resolve(process.cwd(), 'public/.well-known/apple-app-site-association'),
      'utf8'
    );
    const parsed = JSON.parse(raw) as {
      applinks?: { details?: Array<{ appIDs?: string[]; components?: Array<{ '/'?: string }> }> };
    };
    const detail = parsed.applinks?.details?.[0];
    expect(detail?.appIDs?.[0]).toContain('com.pulse.nightlife');
    const paths = (detail?.components ?? []).map(c => c['/']);
    expect(paths).toContain('/venue/*');
    expect(paths).toContain('/n/*');
  });
});
