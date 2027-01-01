/**
 * Shared state-code and geographic boundary validation for national catalog scripts.
 * Deterministic and offline — no live network calls.
 */

export const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL',
  'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH',
  'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI',
  'WY',
])

const STATE_NAME_TO_CODE = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  'washington dc': 'DC',
  'washington d c': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
}

/**
 * Coarse outer bounding boxes for U.S. states represented in the 50-city catalog
 * (generous outer bounds so legitimate in-state venues are never excluded, while
 * clearly out-of-state coordinates are rejected).
 */
export const STATE_GEO_BOUNDS = {
  AZ: { minLat: 31.33, maxLat: 37.01, minLng: -114.82, maxLng: -109.04 },
  CA: { minLat: 32.53, maxLat: 42.01, minLng: -124.48, maxLng: -114.13 },
  CO: { minLat: 36.99, maxLat: 41.01, minLng: -109.06, maxLng: -102.04 },
  DC: { minLat: 38.79, maxLat: 39.0, minLng: -77.12, maxLng: -76.9 },
  FL: { minLat: 24.5, maxLat: 31.01, minLng: -87.64, maxLng: -80.02 },
  GA: { minLat: 30.35, maxLat: 35.01, minLng: -85.61, maxLng: -80.83 },
  IL: { minLat: 36.97, maxLat: 42.51, minLng: -91.52, maxLng: -87.01 },
  IN: { minLat: 37.77, maxLat: 41.77, minLng: -88.1, maxLng: -84.78 },
  KY: { minLat: 36.49, maxLat: 39.15, minLng: -89.58, maxLng: -81.96 },
  MA: { minLat: 41.23, maxLat: 42.89, minLng: -73.51, maxLng: -69.92 },
  MD: { minLat: 37.91, maxLat: 39.73, minLng: -79.49, maxLng: -75.04 },
  MI: { minLat: 41.69, maxLat: 48.31, minLng: -90.42, maxLng: -82.12 },
  MN: { minLat: 43.49, maxLat: 49.39, minLng: -97.24, maxLng: -89.48 },
  MO: { minLat: 35.99, maxLat: 40.62, minLng: -95.78, maxLng: -89.09 },
  NC: { minLat: 33.84, maxLat: 36.59, minLng: -84.33, maxLng: -75.45 },
  NE: { minLat: 39.99, maxLat: 43.01, minLng: -104.06, maxLng: -95.3 },
  NM: { minLat: 31.33, maxLat: 37.01, minLng: -109.06, maxLng: -103.0 },
  NV: { minLat: 35.0, maxLat: 42.01, minLng: -120.01, maxLng: -114.03 },
  NY: { minLat: 40.47, maxLat: 45.02, minLng: -79.77, maxLng: -71.85 },
  OH: { minLat: 38.4, maxLat: 42.33, minLng: -84.83, maxLng: -80.51 },
  OK: { minLat: 33.61, maxLat: 37.01, minLng: -103.01, maxLng: -94.43 },
  OR: { minLat: 41.99, maxLat: 46.29, minLng: -124.71, maxLng: -116.46 },
  PA: { minLat: 39.71, maxLat: 42.52, minLng: -80.52, maxLng: -74.68 },
  TN: { minLat: 34.98, maxLat: 36.68, minLng: -90.32, maxLng: -81.64 },
  TX: { minLat: 25.83, maxLat: 36.51, minLng: -106.65, maxLng: -93.5 },
  VA: { minLat: 36.54, maxLat: 39.47, minLng: -83.68, maxLng: -75.16 },
  WA: { minLat: 45.54, maxLat: 49.01, minLng: -124.85, maxLng: -116.91 },
  WI: { minLat: 42.49, maxLat: 47.08, minLng: -92.89, maxLng: -86.24 },
}

export const MAX_CITY_RADIUS_MILES = 30

export function haversineMiles(aLat, aLng, bLat, bLng) {
  const R = 3958.8
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

export function normalizeStateCode(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
  if (!cleaned) return null
  const upper = cleaned.toUpperCase()
  if (US_STATE_CODES.has(upper)) return upper
  const lower = cleaned.toLowerCase()
  return STATE_NAME_TO_CODE[lower] ?? null
}

/**
 * Extracts a 2-letter U.S. state/DC code from the trailing component of an address
 * such as "123 Main St, Newark, NJ" or "123 Main St, Arlington, VA 22201".
 */
export function extractStateCodeFromAddress(address) {
  const text = String(address ?? '').trim()
  if (!text) return null
  const match = text.match(/,\s*([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/)
  if (!match) return null
  const code = match[1].toUpperCase()
  return US_STATE_CODES.has(code) ? code : null
}

export function isWrongStateAddress(address, expectedState) {
  const expected = normalizeStateCode(expectedState)
  if (!expected) return false
  const found = extractStateCodeFromAddress(address)
  return Boolean(found && found !== expected)
}

export function isWrongStateTags(tags, expectedState) {
  if (!tags || typeof tags !== 'object') return false
  const expected = normalizeStateCode(expectedState)
  if (!expected) return false
  const rawState = tags['addr:state'] ?? tags.state
  if (!rawState) return false
  const found = normalizeStateCode(rawState)
  return Boolean(found && found !== expected)
}

export function isWithinCityGeoBounds(lat, lng, city) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  if (lat === 0 && lng === 0) return false
  if (lat < 24 || lat > 50 || lng < -125 || lng > -66) return false

  const stateBounds = STATE_GEO_BOUNDS[city.state]
  if (stateBounds) {
    if (
      lat < stateBounds.minLat ||
      lat > stateBounds.maxLat ||
      lng < stateBounds.minLng ||
      lng > stateBounds.maxLng
    ) {
      return false
    }
  }

  if (Number.isFinite(city.lat) && Number.isFinite(city.lng)) {
    const miles = haversineMiles(city.lat, city.lng, lat, lng)
    if (miles > MAX_CITY_RADIUS_MILES) return false
  }

  return true
}

/**
 * Validates that a national catalog venue belongs in the target city's state
 * and geographic boundary.
 */
export function validateNationalVenueLocation({ lat, lng, address, tags }, city) {
  if (isWrongStateTags(tags, city.state)) {
    return {
      valid: false,
      reason: `addr:state=${String(tags?.['addr:state'] ?? '')} != ${city.state}`,
    }
  }
  if (isWrongStateAddress(address, city.state)) {
    return {
      valid: false,
      reason: `address state=${extractStateCodeFromAddress(address)} != ${city.state}`,
    }
  }
  if (!isWithinCityGeoBounds(lat, lng, city)) {
    return {
      valid: false,
      reason: `coords (${lat}, ${lng}) outside ${city.city}, ${city.state} bounds`,
    }
  }
  return { valid: true, reason: null }
}
