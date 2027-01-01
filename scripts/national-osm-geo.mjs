/**
 * Shared U.S. border validation, foreign address rejection, and canonical owner-market
 * resolution for national OSM catalog build and enrichment scripts.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BORDER_EXCLUSIONS_PATH = resolve(ROOT, 'src/lib/us-border-exclusions.ts')

function loadBorderExclusions() {
  const source = readFileSync(BORDER_EXCLUSIONS_PATH, 'utf8')
  const match = source.match(/US_BORDER_EXCLUSIONS[^=]*=\s*(\{[\s\S]*?\})\s+as const/)
  if (!match) {
    throw new Error(`Could not parse US_BORDER_EXCLUSIONS from ${BORDER_EXCLUSIONS_PATH}`)
  }
  return JSON.parse(match[1])
}

export const US_BORDER_EXCLUSIONS = loadBorderExclusions()

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL',
  'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH',
  'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI',
  'WY',
])

const US_STATE_NAMES = new Map([
  ['ALABAMA', 'AL'], ['ALASKA', 'AK'], ['ARIZONA', 'AZ'], ['ARKANSAS', 'AR'],
  ['CALIFORNIA', 'CA'], ['COLORADO', 'CO'], ['CONNECTICUT', 'CT'], ['DELAWARE', 'DE'],
  ['DISTRICT OF COLUMBIA', 'DC'], ['FLORIDA', 'FL'], ['GEORGIA', 'GA'], ['HAWAII', 'HI'],
  ['IDAHO', 'ID'], ['ILLINOIS', 'IL'], ['INDIANA', 'IN'], ['IOWA', 'IA'],
  ['KANSAS', 'KS'], ['KENTUCKY', 'KY'], ['LOUISIANA', 'LA'], ['MAINE', 'ME'],
  ['MARYLAND', 'MD'], ['MASSACHUSETTS', 'MA'], ['MICHIGAN', 'MI'], ['MINNESOTA', 'MN'],
  ['MISSISSIPPI', 'MS'], ['MISSOURI', 'MO'], ['MONTANA', 'MT'], ['NEBRASKA', 'NE'],
  ['NEVADA', 'NV'], ['NEW HAMPSHIRE', 'NH'], ['NEW JERSEY', 'NJ'], ['NEW MEXICO', 'NM'],
  ['NEW YORK', 'NY'], ['NORTH CAROLINA', 'NC'], ['NORTH DAKOTA', 'ND'], ['OHIO', 'OH'],
  ['OKLAHOMA', 'OK'], ['OREGON', 'OR'], ['PENNSYLVANIA', 'PA'], ['RHODE ISLAND', 'RI'],
  ['SOUTH CAROLINA', 'SC'], ['SOUTH DAKOTA', 'SD'], ['TENNESSEE', 'TN'], ['TEXAS', 'TX'],
  ['UTAH', 'UT'], ['VERMONT', 'VT'], ['VIRGINIA', 'VA'], ['WASHINGTON', 'WA'],
  ['WEST VIRGINIA', 'WV'], ['WISCONSIN', 'WI'], ['WYOMING', 'WY'],
])

const FOREIGN_CITY_NAMES = new Set([
  'windsor',
  'lasalle',
  'tecumseh',
  'amherstburg',
  'ciudad juarez',
  'juarez',
  'tijuana',
  'tecate',
  'rosarito',
  'playas de rosarito',
  'mexicali',
  'nogales',
  'nuevo laredo',
  'reynosa',
  'matamoros',
  'surrey',
  'vancouver',
  'white rock',
])

const FOREIGN_FULL_ADDRESS_RE = /\b(canada|ontario|mexico|chihuahua|baja california|ciudad ju[aá]rez|tijuana)\b|,\s*(ON|BC|QC|AB|CHIH|CHH|BCN)\b/i

export function haversineM(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

export function isPointInPolygon(lng, lat, polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0]
    const yi = polygon[i][1]
    const xj = polygon[j][0]
    const yj = polygon[j][1]
    const intersects = (yi > lat) !== (yj > lat)
      && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

export function isDomesticCoord(lat, lng, cityKey) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  if (lat === 0 && lng === 0) return false
  if (lat < 18 || lat > 72 || lng < -180 || lng > -65) return false
  if (cityKey && US_BORDER_EXCLUSIONS[cityKey]) {
    if (isPointInPolygon(lng, lat, US_BORDER_EXCLUSIONS[cityKey])) return false
  } else {
    for (const poly of Object.values(US_BORDER_EXCLUSIONS)) {
      if (isPointInPolygon(lng, lat, poly)) return false
    }
  }
  return true
}

function normalizeCityToken(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

export function normalizeUsState(value) {
  const raw = String(value ?? '').trim().toUpperCase()
  if (!raw) return ''
  if (US_STATE_CODES.has(raw)) return raw
  return US_STATE_NAMES.get(raw) ?? ''
}

export function hasForeignAddressTags(tags) {
  if (!tags || typeof tags !== 'object') return false
  const country = String(tags['addr:country'] ?? '').trim().toUpperCase()
  if (country && !['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA'].includes(country)) {
    return true
  }
  if (String(tags['addr:province'] ?? '').trim()) {
    return true
  }
  const rawState = String(tags['addr:state'] ?? '').trim()
  if (rawState && !normalizeUsState(rawState)) {
    return true
  }
  const rawCity = normalizeCityToken(tags['addr:city'])
  if (rawCity && FOREIGN_CITY_NAMES.has(rawCity)) {
    return true
  }
  const full = String(tags['addr:full'] ?? '').trim()
  if (full && FOREIGN_FULL_ADDRESS_RE.test(full)) {
    return true
  }
  return false
}

/**
 * Resolve one canonical non-Seattle market from US_CITIES.
 * Matches addr:city to US_CITIES first (within 40 miles), then falls back to nearest market center.
 */
export function resolveOwnerMarket(lat, lng, addrCity, addrState, cities) {
  const markets = cities.filter((c) => c.key !== 'seattle')
  const normalizedAddrCity = normalizeCityToken(addrCity)
  const normalizedAddrState = normalizeUsState(addrState)
  if (normalizedAddrCity) {
    const matched = markets.find((c) => {
      if (normalizeCityToken(c.city) !== normalizedAddrCity) return false
      if (normalizedAddrState && c.state !== normalizedAddrState) return false
      return true
    })
    if (matched && haversineM(lat, lng, matched.lat, matched.lng) <= 65_000) {
      return matched
    }
  }
  let best = markets[0]
  let bestDist = Infinity
  for (const city of markets) {
    const dist = haversineM(lat, lng, city.lat, city.lng)
    if (dist < bestDist) {
      bestDist = dist
      best = city
    }
  }
  return best
}

/**
 * Format a domestic address from OSM tags without stamping foreign or cross-market venues
 * with hub city.city / city.state defaults.
 * Returns null if the element carries foreign address tags or belongs to a different market.
 */
export function formatDomesticAddress(tags, city, { cities = [], coords = null, allowCityOnlyFallback = true } = {}) {
  if (hasForeignAddressTags(tags)) return null
  if (coords && !isDomesticCoord(coords.lat, coords.lng, city?.key)) return null

  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim()
  const rawCity = String(tags['addr:city'] ?? '').trim()
  const stateCode = normalizeUsState(tags['addr:state'])

  // Determine if the element is actually owned by `city` when coordinates are available
  let isCrossMarket = false
  if (coords && cities.length > 0 && city) {
    const owner = resolveOwnerMarket(coords.lat, coords.lng, rawCity, stateCode, cities)
    if (owner && owner.key !== city.key) {
      isCrossMarket = true
    }
  }

  if (street) {
    if (rawCity && stateCode) {
      return `${street}, ${rawCity}, ${stateCode}`
    }
    if (rawCity) {
      const matchedCity = cities.find((c) => normalizeCityToken(c.city) === normalizeCityToken(rawCity))
      if (matchedCity) {
        return `${street}, ${matchedCity.city}, ${matchedCity.state}`
      }
      if (!isCrossMarket && city && city.state !== 'DC') {
        return `${street}, ${rawCity}, ${city.state}`
      }
      return `${street}, ${rawCity}`
    }
    if (stateCode) {
      if (!isCrossMarket && city && stateCode === city.state) {
        return `${street}, ${city.city}, ${stateCode}`
      }
      return `${street}, ${stateCode}`
    }
    if (!isCrossMarket && city) {
      return `${street}, ${city.city}, ${city.state}`
    }
    return street
  }

  const full = String(tags['addr:full'] ?? '').trim()
  if (full && /\d/.test(full)) return full

  if (allowCityOnlyFallback && !isCrossMarket && city) {
    if (rawCity && stateCode) return `${rawCity}, ${stateCode}`
    if (rawCity) {
      const matchedCity = cities.find((c) => normalizeCityToken(c.city) === normalizeCityToken(rawCity))
      if (matchedCity) return `${matchedCity.city}, ${matchedCity.state}`
      return city.state !== 'DC' ? `${rawCity}, ${city.state}` : rawCity
    }
    return `${city.city}, ${city.state}`
  }

  return null
}

/**
 * Extract locality (city) and state from an existing formatted address string like
 * "123 Main St, Denver, CO" or "Denver, CO".
 */
export function parseCityStateFromAddress(address) {
  const parts = String(address ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 2) {
    const state = normalizeUsState(parts[parts.length - 1])
    const city = parts[parts.length - 2]
    if (state && city) return { city, state }
  }
  return { city: '', state: '' }
}
