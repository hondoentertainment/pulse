import { describe, it, expect } from 'vitest';
import { resolveDeepLink, resolvePushNotificationPath } from '@/hooks/use-deep-links';

describe('resolveDeepLink', () => {
  it('resolves pulse://venue/:id', () => {
    expect(resolveDeepLink('pulse://venue/abc-123')).toBe('/venue/abc-123');
  });

  it('resolves pulse://n/:slug and pulse://city/:key', () => {
    expect(resolveDeepLink('pulse://n/capitol-hill')).toBe('/n/capitol-hill');
    expect(resolveDeepLink('pulse://city/new-york')).toBe('/?city=new-york');
  });

  it('resolves pulse://pulse/:id', () => {
    expect(resolveDeepLink('pulse://pulse/p42')).toBe('/?pulse=p42');
  });

  it('resolves pulse://crew/:id and /crews', () => {
    expect(resolveDeepLink('pulse://crew/crew1')).toBe('/crews?crew=crew1');
    expect(resolveDeepLink('https://pulse-chi-nine.vercel.app/crews')).toBe('/crews');
  });

  it('resolves pulse://event/:id and /events', () => {
    expect(resolveDeepLink('pulse://event/evt9')).toBe('/events?event=evt9');
    expect(resolveDeepLink('https://pulse-chi-nine.vercel.app/events')).toBe('/events');
  });

  it('resolves pulse://safety/session/:id', () => {
    expect(resolveDeepLink('pulse://safety/session/s-xyz')).toBe('/?safety=s-xyz');
  });

  it('resolves Universal Link equivalents', () => {
    expect(resolveDeepLink('https://app.pulse.nightlife/venue/abc')).toBe('/venue/abc');
    expect(resolveDeepLink('https://app.pulse.nightlife/event/e1')).toBe('/events?event=e1');
    expect(resolveDeepLink('https://pulse-chi-nine.vercel.app/n/ballard')).toBe('/n/ballard');
    expect(resolveDeepLink('https://pulse-chi-nine.vercel.app/?city=el-paso')).toBe(
      '/?city=el-paso'
    );
  });

  it('returns null on unsupported paths', () => {
    expect(resolveDeepLink('pulse://unknown/thing')).toBeNull();
    expect(resolveDeepLink('not a url')).toBeNull();
    expect(resolveDeepLink('pulse://venue/')).toBeNull();
  });
});

describe('resolvePushNotificationPath', () => {
  it('routes push notification payloads to internal paths', () => {
    expect(resolvePushNotificationPath({ venueId: 'v-1' })).toBe('/venue/v-1');
    expect(resolvePushNotificationPath({ venue_id: 'v-2' })).toBe('/venue/v-2');
    expect(resolvePushNotificationPath({ url: 'pulse://venue/v-3' })).toBe('/venue/v-3');
    expect(resolvePushNotificationPath({ path: '/n/capitol-hill' })).toBe('/n/capitol-hill');
    expect(resolvePushNotificationPath({ eventId: 'e-7' })).toBe('/events?event=e-7');
    expect(resolvePushNotificationPath({ crewId: 'c-4' })).toBe('/crews?crew=c-4');
    expect(resolvePushNotificationPath({})).toBeNull();
  });
});
