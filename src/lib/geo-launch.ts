/**
 * Geo launch allowlist for venue discovery.
 *
 * `VITE_LAUNCHED_CITIES` accepts city+state pairs so a value like
 * `Seattle,WA` is one market, not two tokens. Multiple markets are
 * separated by `;` or `|`.
 *
 * Empty / unset = fail closed to `live` markets in `market-rollout-manifest.json`.
 * Non-production environments (dev or Playwright preview) can opt into all 50
 * markets via `VITE_ALLOW_STAGED_MARKETS=true`.
 */

import {
  getAllManifestMarkets,
  getLiveManifestMarkets,
  MARKET_ROLLOUT_MANIFEST,
} from './market-rollout.js'

export interface LaunchedMarket {
  city: string
  state?: string
  label: string
}

export interface StagedOverrideEnv {
  VITE_ALLOW_STAGED_MARKETS?: string
  VITE_VISUAL_PREVIEW?: string
  VITE_E2E_AUTH_BYPASS?: string
  DEV?: boolean
}

const STATE_RE = /^[a-z]{2}$/i

function readImportMetaEnv(): Record<string, unknown> {
  return (import.meta as { env?: Record<string, unknown> }).env ?? {}
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\./g, '')
}

function titleCaseCity(city: string): string {
  return city
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

export function isStagedMarketsOverrideEnabled(env?: StagedOverrideEnv): boolean {
  const source = env ?? (readImportMetaEnv() as StagedOverrideEnv)
  if (source.VITE_ALLOW_STAGED_MARKETS !== 'true') return false
  const isNonProdContext =
    Boolean(source.DEV) ||
    source.VITE_VISUAL_PREVIEW === 'true' ||
    source.VITE_E2E_AUTH_BYPASS === 'true'
  return isNonProdContext
}

export function parseLaunchedCities(raw: string | undefined | null): LaunchedMarket[] {
  if (!raw) return []

  const chunks = raw
    .split(/[;|]/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)

  const markets: LaunchedMarket[] = []

  for (const chunk of chunks) {
    const parts = chunk.split(',').map((part) => part.trim()).filter(Boolean)
    if (parts.length === 0) continue

    if (parts.length >= 2 && STATE_RE.test(parts[parts.length - 1])) {
      const state = parts[parts.length - 1].toUpperCase()
      const city = parts.slice(0, -1).join(' ')
      markets.push({
        city,
        state,
        label: `${titleCaseCity(city)},${state}`,
      })
      continue
    }

    markets.push({
      city: parts.join(' '),
      label: titleCaseCity(parts.join(' ')),
    })
  }

  return markets
}

export function getDefaultLaunchedMarkets(env?: StagedOverrideEnv): LaunchedMarket[] {
  if (isStagedMarketsOverrideEnabled(env)) {
    return getAllManifestMarkets()
  }
  return getLiveManifestMarkets()
}

export function getLaunchedMarketsFromEnv(
  raw: string | undefined | null = readImportMetaEnv().VITE_LAUNCHED_CITIES as string | undefined,
  env?: StagedOverrideEnv,
): LaunchedMarket[] {
  const parsed = parseLaunchedCities(raw)
  if (parsed.length > 0) return parsed
  return getDefaultLaunchedMarkets(env)
}

export function isGeoGateEnabled(markets: LaunchedMarket[] = getLaunchedMarketsFromEnv()): boolean {
  return markets.length > 0 && markets.length < MARKET_ROLLOUT_MANIFEST.markets.length
}

function resolveEffectiveMarkets(markets: readonly LaunchedMarket[]): readonly LaunchedMarket[] {
  return markets.length > 0 ? markets : getLiveManifestMarkets()
}

export function matchesLaunchedMarket(
  venue: { city?: string | null; state?: string | null },
  markets: readonly LaunchedMarket[],
): boolean {
  const effectiveMarkets = resolveEffectiveMarkets(markets)

  const city = normalizeToken(venue.city ?? '')
  const state = normalizeToken(venue.state ?? '')
  if (!city) return false

  return effectiveMarkets.some((market) => {
    const marketCity = normalizeToken(market.city)
    if (city !== marketCity) return false
    if (!market.state) return true
    return !state || state === normalizeToken(market.state)
  })
}

export function filterVenuesByLaunchedMarkets<T extends { city?: string | null; state?: string | null }>(
  venues: T[],
  markets: LaunchedMarket[],
): T[] {
  const effectiveMarkets = resolveEffectiveMarkets(markets)
  return venues.filter((venue) => matchesLaunchedMarket(venue, effectiveMarkets))
}

export function isPointInLaunchedMarket(
  nearestCityName: string | null | undefined,
  markets: LaunchedMarket[],
): boolean {
  const effectiveMarkets = resolveEffectiveMarkets(markets)
  if (!nearestCityName) return false

  const [city, state] = nearestCityName.split(',').map((part) => part.trim())
  return matchesLaunchedMarket({ city, state }, effectiveMarkets)
}
