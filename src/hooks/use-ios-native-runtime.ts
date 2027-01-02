/**
 * use-ios-native-runtime — coordinates all Capacitor native integrations for
 * the live VenueApp shell without statically importing any `@capacitor/*` pkg:
 *   1. StatusBar + SplashScreen chrome
 *   2. Cold-start & warm `pulse://` + Universal Link routing
 *   3. APNs / FCM push token registration for signed-in users
 *   4. Foreground-resume query refresh & push-tap navigation
 *   5. iOS WidgetKit App Group payload sync (honest live pulses only)
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { queryClient } from '@/lib/query-client';
import { trackPerformance } from '@/lib/analytics';
import { Platform, getPlatformName, isNative } from '@/lib/platform';
import { buildIosWidgetTrendingPayload, syncIosWidgetTrending } from '@/lib/ios-widget-bridge';
import type { Pulse, Venue } from '@/lib/types';
import { useNativeChrome } from './use-native-chrome';
import { resolvePushNotificationPath, useDeepLinks } from './use-deep-links';
import { usePushRegistration } from './use-push-registration';

export interface UseIosNativeRuntimeOptions {
  userId?: string | null;
  city: string;
  venues?: Venue[] | null;
  pulses?: Pulse[] | null;
}

export function useIosNativeRuntime(opts: UseIosNativeRuntimeOptions): void {
  const navigate = useNavigate();

  useNativeChrome();
  useDeepLinks();
  usePushRegistration({ userId: opts.userId });

  // Foreground resume & push notification tap handling
  useEffect(() => {
    if (!isNative()) return;

    let cancelled = false;
    let cleanupAppState: (() => void) | null = null;
    let cleanupPushTap: (() => void) | null = null;

    (async () => {
      const unsubState = await Platform.app.addStateChangeListener(({ isActive }) => {
        if (!isActive) return;
        queryClient.invalidateQueries({ queryKey: ['city-catalog'] }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['venues'] }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['pulses'] }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['events'] }).catch(() => {});
        trackPerformance('native_app_resume', 1, 'count');
      });

      const unsubPush = await Platform.push.addNotificationActionListener(({ data }) => {
        queryClient.invalidateQueries({ queryKey: ['pulses'] }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['events'] }).catch(() => {});
        trackPerformance('native_push_open', 1, 'count');
        const target = resolvePushNotificationPath(data);
        if (target) navigate(target);
      });

      if (cancelled) {
        unsubState();
        unsubPush();
        return;
      }
      cleanupAppState = unsubState;
      cleanupPushTap = unsubPush;
    })();

    return () => {
      cancelled = true;
      cleanupAppState?.();
      cleanupPushTap?.();
    };
  }, [navigate]);

  // Sync honest live-only trending snapshot to iOS WidgetKit App Group
  useEffect(() => {
    if (!isNative() || getPlatformName() !== 'ios') return;
    if (!opts.venues || !opts.pulses) return;

    const payload = buildIosWidgetTrendingPayload({
      city: opts.city,
      venues: opts.venues,
      pulses: opts.pulses,
    });
    void syncIosWidgetTrending(payload);
  }, [opts.city, opts.venues, opts.pulses]);
}
