/**
 * First-session cold start — Launch 33 first, All Seattle tip, fast map.
 */

import { isCuratedVenue } from '@/lib/map-filters';
import type { Venue } from '@/lib/types';

export const COLD_START_TIP_STORAGE_KEY = 'pulse_cold_start_tip_v1';
export const COLD_START_HEADLINE = 'Where the energy is';
export const COLD_START_SUBLINE = 'Find music, dancing, sports and places to meet.';
export const ALL_SEATTLE_TIP = 'Browse without sharing your location.';
export const START_EXPLORING_LABEL = 'Start Exploring';

export function shouldShowColdStartTip(
  store: Storage | null = typeof window === 'undefined' ? null : window.localStorage
): boolean {
  if (!store) return true;
  try {
    return store.getItem(COLD_START_TIP_STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function dismissColdStartTip(
  store: Storage | null = typeof window === 'undefined' ? null : window.localStorage
): void {
  try {
    store?.setItem(COLD_START_TIP_STORAGE_KEY, '1');
  } catch {
    /* ignore quota */
  }
}

/**
 * Cold-start measurement helper.
 *
 * How to measure (DevTools or `?debug=coldstart`):
 * 1. Hard reload `/` with Launch 33 default (All Seattle OSM stays filtered out).
 * 2. Look for Performance marks:
 *    - `pulse_nav_start` (or Navigation Timing `startTime`)
 *    - `pulse_map_interactive` when the map canvas first paints
 * 3. `measureColdStartMs()` returns that delta. Target: under ~2000ms feel
 *    on a mid phone. Heavy work (All Seattle clustering, surging rail) is
 *    deferred until after this mark.
 */
export const MAP_INTERACTIVE_MARK = 'pulse_map_interactive';
export const NAV_START_MARK = 'pulse_nav_start';
export const COLD_START_MEASURE = 'pulse_cold_start';

type ColdStartPerf = {
  mark(name: string): unknown;
  measure(name: string, startMark?: string, endMark?: string): unknown;
  getEntriesByName(name: string): Array<{ name: string; duration?: number }>;
};

export function markNavigationStart(
  perf: ColdStartPerf | null = typeof performance === 'undefined' ? null : performance
): void {
  try {
    perf?.mark(NAV_START_MARK);
  } catch {
    /* ignore */
  }
}

export function markMapInteractive(
  perf: ColdStartPerf | null = typeof performance === 'undefined' ? null : performance
): number | null {
  if (!perf) return null;
  try {
    if (perf.getEntriesByName(MAP_INTERACTIVE_MARK).length > 0) {
      return readColdStartMs(perf);
    }
    perf.mark(MAP_INTERACTIVE_MARK);
    try {
      perf.measure(COLD_START_MEASURE, NAV_START_MARK, MAP_INTERACTIVE_MARK);
    } catch {
      try {
        perf.measure(COLD_START_MEASURE);
      } catch {
        /* Navigation Timing startTime is implicit */
      }
    }
    return readColdStartMs(perf);
  } catch {
    return null;
  }
}

export function readColdStartMs(
  perf: Pick<ColdStartPerf, 'getEntriesByName'> | null = typeof performance === 'undefined'
    ? null
    : performance
): number | null {
  const measures = perf?.getEntriesByName(COLD_START_MEASURE) ?? [];
  const last = measures[measures.length - 1];
  const duration = last?.duration;
  return duration !== undefined && Number.isFinite(duration) ? Math.round(duration) : null;
}

export function formatColdStartDebug(ms: number | null): string {
  if (ms === null) return 'Cold start not measured';
  return `Map interactive in ${ms}ms (target <2000ms, Launch 33 default)`;
}

/** Mid-phone budget for `pulse_map_interactive` on a hard reload of `/`. */
export const COLD_START_BUDGET_MS = 2000;

export function coldStartWithinBudget(
  ms: number | null,
  budgetMs: number = COLD_START_BUDGET_MS
): boolean {
  return ms !== null && ms >= 0 && ms <= budgetMs;
}

/**
 * Launch 33 (curated) paints first. OSM / All Seattle stays out of the
 * first map pass and is released after idle.
 */
export function partitionColdStartCatalog<T extends Pick<Venue, 'inventorySource' | 'seeded'>>(
  venues: readonly T[]
): { launch: T[]; deferred: T[] } {
  const launch: T[] = [];
  const deferred: T[] = [];
  for (const venue of venues) {
    if (isCuratedVenue(venue)) launch.push(venue);
    else deferred.push(venue);
  }
  return { launch, deferred };
}

/**
 * Release All Seattle after the first frame, on idle, so the map mark
 * can land near the 2s budget on a mid phone.
 */
export function scheduleAllSeattleRelease(onReady: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let cancelled = false;
  let idleId = 0;
  const frame = window.requestAnimationFrame(() => {
    const ric = window.requestIdleCallback?.bind(window);
    const run = () => {
      if (!cancelled) onReady();
    };
    if (ric) idleId = ric(run, { timeout: 1600 });
    else idleId = window.setTimeout(run, 1200);
  });
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(frame);
    if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
    else window.clearTimeout(idleId);
  };
}
