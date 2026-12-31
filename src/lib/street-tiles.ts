/**
 * Street map tile URL resolution and production commercial provider enforcement.
 *
 * Local development and Playwright visual previews may fall back to public
 * OpenStreetMap tiles, but production builds must specify a commercial tile
 * provider via `VITE_STREET_TILES` and never use `tile.openstreetmap.org`.
 */

export const DEV_FALLBACK_STREET_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

const PUBLIC_OSM_TILE_HOST_RE = /(^|\.)tile\.openstreetmap\.org$/i

export interface StreetTileValidationResult {
  valid: boolean
  url?: string
  error?: string
}

export interface StreetTileResolutionOptions {
  isProd?: boolean
  allowDevFallback?: boolean
}

export function isPublicOsmTileUrl(raw: string | undefined | null): boolean {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return PUBLIC_OSM_TILE_HOST_RE.test(parsed.hostname)
  } catch {
    return PUBLIC_OSM_TILE_HOST_RE.test(trimmed)
  }
}

export function validateProductionStreetTiles(
  raw: string | undefined | null,
): StreetTileValidationResult {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) {
    return {
      valid: false,
      error: 'VITE_STREET_TILES must be set to a commercial map tile URL in production builds.',
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      valid: false,
      error: `VITE_STREET_TILES is not a valid URL: "${trimmed}"`,
    }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: `VITE_STREET_TILES must use https:// (received "${parsed.protocol}")`,
    }
  }

  if (PUBLIC_OSM_TILE_HOST_RE.test(parsed.hostname)) {
    return {
      valid: false,
      error: `VITE_STREET_TILES cannot use public OpenStreetMap tiles (${parsed.hostname}) in production.`,
    }
  }

  return { valid: true, url: trimmed }
}

export function resolveStreetTileUrl(
  raw: string | undefined | null = import.meta.env.VITE_STREET_TILES,
  options: StreetTileResolutionOptions = {},
): string {
  const isProd = options.isProd ?? Boolean(import.meta.env.PROD)
  const allowDevFallback =
    options.allowDevFallback ??
    (import.meta.env.VITE_VISUAL_PREVIEW === 'true' ||
      import.meta.env.VITE_E2E_AUTH_BYPASS === 'true' ||
      import.meta.env.VITE_ALLOW_DEV_TILE_FALLBACK === 'true')

  const trimmed = (raw ?? '').trim()

  if (!isProd || allowDevFallback) {
    return trimmed || DEV_FALLBACK_STREET_TILES
  }

  const check = validateProductionStreetTiles(trimmed)
  if (!check.valid || !check.url) {
    throw new Error(check.error ?? 'Invalid production VITE_STREET_TILES configuration.')
  }
  return check.url
}
