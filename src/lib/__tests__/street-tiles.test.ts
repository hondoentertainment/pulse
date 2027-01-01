import { describe, expect, it } from 'vitest'
import {
  DEV_FALLBACK_STREET_TILES,
  isPublicOsmTileUrl,
  resolveStreetTileUrl,
  validateProductionStreetTiles,
} from '../street-tiles'

describe('street-tiles production enforcement', () => {
  it('detects public OpenStreetMap tile hosts including subdomains', () => {
    expect(isPublicOsmTileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe(true)
    expect(isPublicOsmTileUrl('https://a.tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe(true)
    expect(isPublicOsmTileUrl('https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}.png')).toBe(false)
  })

  it('rejects empty, invalid, and public OSM tile URLs in production', () => {
    expect(validateProductionStreetTiles('').valid).toBe(false)
    expect(validateProductionStreetTiles(undefined).valid).toBe(false)
    expect(validateProductionStreetTiles('not-a-url').valid).toBe(false)
    expect(validateProductionStreetTiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png').valid).toBe(false)
    expect(validateProductionStreetTiles('https://b.tile.openstreetmap.org/{z}/{x}/{y}.png').valid).toBe(false)
  })

  it('accepts commercial tile provider URLs in production', () => {
    const commercial = 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}.png?api_key=test'
    expect(validateProductionStreetTiles(commercial)).toEqual({
      valid: true,
      url: commercial,
    })
    expect(resolveStreetTileUrl(commercial, { isProd: true, allowDevFallback: false })).toBe(commercial)
  })

  it('throws in production when VITE_STREET_TILES is unset or uses OSM', () => {
    expect(() => resolveStreetTileUrl('', { isProd: true, allowDevFallback: false })).toThrow()
    expect(() =>
      resolveStreetTileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        isProd: true,
        allowDevFallback: false,
      }),
    ).toThrow()
  })

  it('allows documented OSM fallback in non-production environments', () => {
    expect(resolveStreetTileUrl('', { isProd: false, allowDevFallback: false })).toBe(
      DEV_FALLBACK_STREET_TILES,
    )
    expect(resolveStreetTileUrl(undefined, { isProd: true, allowDevFallback: true })).toBe(
      DEV_FALLBACK_STREET_TILES,
    )
  })
})
