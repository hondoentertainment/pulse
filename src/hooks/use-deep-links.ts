/**
 * use-deep-links — handle `pulse://` custom-scheme opens and iOS Universal Links.
 *
 * Web is a no-op. On native, checks cold-start `getLaunchUrl()` and listens to
 * Capacitor's `appUrlOpen` event, routing via react-router.
 *
 * Supported paths:
 *   pulse://venue/:id          → /venue/:id
 *   pulse://n/:slug            → /n/:slug
 *   pulse://city/:key          → /?city=:key
 *   pulse://pulse/:id          → /?pulse=:id
 *   pulse://crew/:id           → /crews?crew=:id
 *   pulse://event/:id          → /events?event=:id
 *   pulse://safety/session/:id → /?safety=:id
 *   https://<host>/venue/:id   → /venue/:id (Universal Links)
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Platform, isNative } from '@/lib/platform';

export function useDeepLinks(): void {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isNative()) return;

    let cleanup: (() => void) | null = null;
    let cancelled = false;

    (async () => {
      try {
        const launchUrl = await Platform.app.getLaunchUrl();
        if (!cancelled && launchUrl) {
          const initialTarget = resolveDeepLink(launchUrl);
          if (initialTarget) navigate(initialTarget, { replace: false });
        }

        const unsub = await Platform.app.addUrlOpenListener(url => {
          const target = resolveDeepLink(url);
          if (target) navigate(target, { replace: false });
        });
        if (cancelled) {
          unsub();
          return;
        }
        cleanup = unsub;
      } catch (err) {
        console.warn('[deep-links] listener setup failed', err);
      }
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [navigate]);
}

/**
 * Resolve a deep link URL to an internal router path.
 * Exposed for unit tests.
 */
export function resolveDeepLink(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const scheme = url.protocol.replace(':', '').toLowerCase();
    const host = url.hostname.toLowerCase();
    // pulse://venue/123  → URL parses host=venue, path=/123
    // pulse://safety/session/abc → host=safety, path=/session/abc
    // https://app.pulse.nightlife/venue/123 → host=app.pulse.nightlife, path=/venue/123
    const isCustomScheme = scheme === 'pulse';
    const segments = isCustomScheme
      ? [host, ...url.pathname.split('/').filter(Boolean)]
      : url.pathname.split('/').filter(Boolean);

    if (!isCustomScheme && segments.length === 0) {
      const city = url.searchParams.get('city');
      if (city) return `/?city=${encodeURIComponent(city)}`;
      return null;
    }

    const [root, ...rest] = segments;
    switch (root) {
      case 'venue': {
        const id = rest[0];
        if (!id) return null;
        return `/venue/${encodeURIComponent(id)}`;
      }
      case 'n': {
        const slug = rest[0];
        if (!slug) return null;
        return `/n/${encodeURIComponent(slug)}`;
      }
      case 'city': {
        const key = rest[0];
        if (!key) return null;
        return `/?city=${encodeURIComponent(key)}`;
      }
      case 'pulse': {
        const id = rest[0];
        if (!id) return null;
        return `/?pulse=${encodeURIComponent(id)}`;
      }
      case 'crew':
      case 'crews': {
        const id = rest[0];
        return id ? `/crews?crew=${encodeURIComponent(id)}` : '/crews';
      }
      case 'event':
      case 'events': {
        const id = rest[0];
        return id ? `/events?event=${encodeURIComponent(id)}` : '/events';
      }
      case 'safety': {
        if (rest[0] !== 'session' || !rest[1]) return null;
        return `/?safety=${encodeURIComponent(rest[1])}`;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * Resolve an APNs / FCM push notification data payload into a route path.
 */
export function resolvePushNotificationPath(
  data: Record<string, unknown> | null | undefined
): string | null {
  if (!data || typeof data !== 'object') return null;
  if (typeof data.url === 'string' && data.url) {
    const resolved = resolveDeepLink(data.url);
    if (resolved) return resolved;
  }
  if (typeof data.path === 'string' && data.path.startsWith('/')) {
    return data.path;
  }
  if (typeof data.venueId === 'string' && data.venueId) {
    return `/venue/${encodeURIComponent(data.venueId)}`;
  }
  if (typeof data.venue_id === 'string' && data.venue_id) {
    return `/venue/${encodeURIComponent(data.venue_id)}`;
  }
  if (typeof data.eventId === 'string' && data.eventId) {
    return `/events?event=${encodeURIComponent(data.eventId)}`;
  }
  if (typeof data.crewId === 'string' && data.crewId) {
    return `/crews?crew=${encodeURIComponent(data.crewId)}`;
  }
  return null;
}
