/**
 * Catalog quality & national market readiness gate — deterministic, offline, no prod mutations.
 *
 * 1. Prints Seattle Launch 33 neighborhood coverage.
 * 2. Validates `src/lib/market-rollout-manifest.json` against all 50 cities in `src/lib/us-cities.ts`.
 * 3. Scores every city across four readiness rules:
 *    - >= 100 rankable venues
 *    - >= 50% parseable hours coverage (of rankable venues)
 *    - >= 70% street address coverage (of rankable venues)
 *    - 0 wrong-state / out-of-bounds venues
 * 4. Exits non-zero if manifest integrity fails or any `live` market fails any rule.
 *
 * Usage:
 *   node scripts/catalog-quality.mjs
 *   node scripts/catalog-quality.mjs --manifest path/to/manifest.json
 *   node scripts/catalog-quality.mjs --json
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  haversineMiles,
  validateNationalVenueLocation,
} from './national-geo-validation.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_MANIFEST_PATH = resolve(ROOT, 'src/lib/market-rollout-manifest.json')
const CITIES_PATH = resolve(ROOT, 'src/lib/us-cities.ts')
const SEATTLE_CURATED_PATH = resolve(ROOT, 'src/lib/seattle-launch-venues.ts')
const SEATTLE_OSM_PATH = resolve(ROOT, 'src/lib/seattle-osm-venues.json')
const NATIONAL_DIR = resolve(ROOT, 'src/lib/national-directory')
const NATIONAL_VENUES_PATH = resolve(ROOT, 'src/lib/national-venues.json')

const VALID_STATUSES = new Set(['staged', 'beta', 'live'])

export const DEFAULT_READINESS_THRESHOLDS = {
  minRankableVenues: 100,
  minHoursCoveragePct: 50,
  minStreetAddressCoveragePct: 70,
  maxWrongStateVenues: 0,
}

const GENERIC_NAMES = new Set([
  'bar',
  'pub',
  'club',
  'nightclub',
  'restaurant',
  'venue',
  'unnamed',
])

const CHAIN_NAME =
  /\b(applebee'?s|olive garden|chili'?s|ihop|denny'?s|buffalo wild wings|tgi friday'?s?|outback steakhouse|red lobster|applebee)\b/i
const NON_NIGHTLIFE_NAME =
  /\b(museum|aquarium|zoo|library|church|hospital|diner|pizza|fitness|yoga|pilates)\b/i
const DANCE_SCHOOL_NAME =
  /\b(dance school|school of dance|dance academy|dance studios?|dancing school|dance cent(?:er|re)|dancer'?s studio|dance conservatory|flamenco conservatory|conservatory of flamenco|academia de arte|dance company|dance project|dance directions|dance makers|dance with me|northwest dance|art of dance|vip dance|k&r dance|performing arts studio|performance arts studio|hula studio|studio of movemint|studio gaga|kast academy|balance dance|ballet)\b/i
const NIGHTLIFE_EXCEPTION =
  /\b(bar|saloon|pub|club|theatre|theater|ballroom|lounge|brewery|brewing|beer|disco|nightclub)\b/i
const DANCE_HALL_EXCEPTION =
  /\b(bar|saloon|pub|club|ballroom|lounge|brewery|brewing|beer|disco|nightclub|dancehall|dance hall|emporium|cabaret)\b/i
const NIGHTCLUB_DANCE_SCHOOL = /\b(dance|dancing|ballet|flamenco|academy)\b/i
const NON_NIGHTLIFE_CATEGORY = /^(restaurant|museum|aquarium|zoo|library)$/i

const COAST_CITY_BOXES = {
  seattle: { minLat: 47.4, maxLat: 47.8, minLng: -122.5, maxLng: -122.2 },
  portland: { minLat: 45.47, maxLat: 45.6, minLng: -122.75, maxLng: -122.55 },
  'san francisco': { minLat: 37.73, maxLat: 37.84, minLng: -122.53, maxLng: -122.38 },
}

const OSM_DEDUPE_MILES = 0.04

function normalizeName(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function hasValidCoords(venue) {
  const { lat, lng } = venue.location
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  if (lat === 0 && lng === 0) return false
  const box = COAST_CITY_BOXES[venue.city.toLowerCase()]
  if (box) {
    return lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng
  }
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function isObviouslyBadPin(venue) {
  if (!hasValidCoords(venue)) return true
  const name = String(venue.name ?? '').trim()
  if (!name || GENERIC_NAMES.has(name.toLowerCase())) return true
  const category = String(venue.category ?? '').trim()
  if (CHAIN_NAME.test(name)) return true
  if (NON_NIGHTLIFE_CATEGORY.test(category) && !NIGHTLIFE_EXCEPTION.test(name)) return true
  if (NON_NIGHTLIFE_NAME.test(name) && !NIGHTLIFE_EXCEPTION.test(name)) return true
  if (DANCE_SCHOOL_NAME.test(name) && !DANCE_HALL_EXCEPTION.test(name)) return true
  if (
    /^nightclub$/i.test(category) &&
    NIGHTCLUB_DANCE_SCHOOL.test(name) &&
    !DANCE_HALL_EXCEPTION.test(name)
  ) {
    return true
  }
  return false
}

function filterTonightCatalog(venues) {
  const kept = []
  for (const venue of venues) {
    if (isObviouslyBadPin(venue)) continue
    const name = normalizeName(venue.name)
    if (!name) continue
    const isDup = kept.some((other) => {
      const otherName = normalizeName(other.name)
      if (!otherName) return false
      const closeName =
        name === otherName || name.includes(otherName) || otherName.includes(name)
      if (!closeName) return false
      return (
        haversineMiles(
          venue.location.lat,
          venue.location.lng,
          other.location.lat,
          other.location.lng,
        ) <= OSM_DEDUPE_MILES
      )
    })
    if (isDup) continue
    kept.push(venue)
  }
  return kept
}

function hasParseableHours(hours) {
  return Boolean(hours && typeof hours === 'object' && Object.keys(hours).length > 0)
}

function hasStreetAddress(address) {
  return /\d/.test(String(address ?? ''))
}

export function loadUsCities() {
  const source = readFileSync(CITIES_PATH, 'utf8')
  const cities = [
    ...source.matchAll(
      /\{"key": "([^"]+)", "city": "([^"]+)", "state": "([^"]+)", "lat": ([0-9.-]+), "lng": ([0-9.-]+), "timeZone": "[^"]+", "rank": (\d+), "population": (\d+)\}/g,
    ),
  ].map((match) => ({
    key: match[1],
    city: match[2],
    state: match[3],
    lat: Number(match[4]),
    lng: Number(match[5]),
    rank: Number(match[6]),
    population: Number(match[7]),
  }))
  if (cities.length !== 50) {
    throw new Error(`Expected 50 cities in src/lib/us-cities.ts, parsed ${cities.length}`)
  }
  return cities
}

function loadCityVenues(city) {
  if (city.key === 'seattle') {
    const raw = JSON.parse(readFileSync(SEATTLE_OSM_PATH, 'utf8'))
    return raw.map((row) => ({
      id: String(row[0]),
      name: String(row[1]),
      address: String(row[2] ?? ''),
      location: { lat: Number(row[3]), lng: Number(row[4]) },
      category: String(row[5] ?? ''),
      hours: row[7],
      city: city.city,
      state: city.state,
    }))
  }
  const filePath = resolve(NATIONAL_DIR, `${city.key}.json`)
  if (!existsSync(filePath)) return []
  const raw = JSON.parse(readFileSync(filePath, 'utf8'))
  return raw.map((row) => ({
    id: String(row[1]),
    name: String(row[2]),
    address: String(row[3] ?? ''),
    location: { lat: Number(row[4]), lng: Number(row[5]) },
    category: String(row[6] ?? ''),
    hours: row[7],
    city: city.city,
    state: city.state,
  }))
}

export function scoreCityCatalog(city, thresholds = DEFAULT_READINESS_THRESHOLDS) {
  const venues = loadCityVenues(city)
  const rankable = filterTonightCatalog(venues)
  const withHours = rankable.filter((v) => hasParseableHours(v.hours)).length
  const withAddress = rankable.filter((v) => hasStreetAddress(v.address)).length
  const wrongStateReasons = []

  for (const venue of venues) {
    const check = validateNationalVenueLocation(
      { lat: venue.location.lat, lng: venue.location.lng, address: venue.address },
      city,
    )
    if (!check.valid) {
      wrongStateReasons.push(`${venue.name} (${check.reason})`)
    }
  }

  const hoursCoveragePct = rankable.length > 0 ? Number(((withHours / rankable.length) * 100).toFixed(1)) : 0
  const streetAddressCoveragePct =
    rankable.length > 0 ? Number(((withAddress / rankable.length) * 100).toFixed(1)) : 0
  const wrongStateVenues = wrongStateReasons.length

  const failures = []
  if (rankable.length < thresholds.minRankableVenues) {
    failures.push(`rankable ${rankable.length} < ${thresholds.minRankableVenues}`)
  }
  if (hoursCoveragePct < thresholds.minHoursCoveragePct) {
    failures.push(`hours ${hoursCoveragePct}% < ${thresholds.minHoursCoveragePct}%`)
  }
  if (streetAddressCoveragePct < thresholds.minStreetAddressCoveragePct) {
    failures.push(`addresses ${streetAddressCoveragePct}% < ${thresholds.minStreetAddressCoveragePct}%`)
  }
  if (wrongStateVenues > thresholds.maxWrongStateVenues) {
    failures.push(`wrong-state venues ${wrongStateVenues} > ${thresholds.maxWrongStateVenues}`)
  }

  return {
    key: city.key,
    city: city.city,
    state: city.state,
    totalVenues: venues.length,
    rankableVenues: rankable.length,
    hoursCoveragePct,
    streetAddressCoveragePct,
    wrongStateVenues,
    ready: failures.length === 0,
    failures,
  }
}

export function evaluateNationalReadiness(manifestPath = DEFAULT_MANIFEST_PATH) {
  const cities = loadUsCities()
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const thresholds = {
    ...DEFAULT_READINESS_THRESHOLDS,
    ...(manifest.thresholds ?? {}),
  }

  const manifestErrors = []
  if (!Array.isArray(manifest.markets)) {
    manifestErrors.push('Manifest "markets" must be an array.')
  }

  const manifestByKey = new Map()
  for (const entry of manifest.markets ?? []) {
    if (manifestByKey.has(entry.key)) {
      manifestErrors.push(`Duplicate market key in manifest: ${entry.key}`)
    }
    if (!VALID_STATUSES.has(entry.status)) {
      manifestErrors.push(`Invalid lifecycle status "${entry.status}" for ${entry.key}`)
    }
    manifestByKey.set(entry.key, entry)
  }

  const cityKeySet = new Set(cities.map((c) => c.key))
  for (const entry of manifest.markets ?? []) {
    if (!cityKeySet.has(entry.key)) {
      manifestErrors.push(`Unknown market key in manifest: ${entry.key}`)
    }
  }

  const scores = []
  const liveFailures = []
  for (const city of cities) {
    const entry = manifestByKey.get(city.key)
    if (!entry) {
      manifestErrors.push(`Missing city in manifest: ${city.key} (${city.city}, ${city.state})`)
    } else if (entry.city !== city.city || entry.state !== city.state) {
      manifestErrors.push(
        `Manifest mismatch for ${city.key}: expected ${city.city}, ${city.state} but found ${entry.city}, ${entry.state}`,
      )
    }

    const score = scoreCityCatalog(city, thresholds)
    const status = entry?.status ?? 'staged'
    const row = { ...score, status }
    scores.push(row)

    if (status === 'live' && !score.ready) {
      liveFailures.push(row)
    }
  }

  // Also verify national-venues.json has zero wrong-state rows for any live market.
  const nationalRows = JSON.parse(readFileSync(NATIONAL_VENUES_PATH, 'utf8'))
  const cityByKey = new Map(cities.map((c) => [c.key, c]))
  let nationalWrongStateLive = 0
  for (const row of nationalRows) {
    const cityKey = row[0]
    const entry = manifestByKey.get(cityKey)
    if (entry?.status !== 'live') continue
    const city = cityByKey.get(cityKey)
    if (!city) continue
    const check = validateNationalVenueLocation(
      { lat: Number(row[4]), lng: Number(row[5]), address: row[3] },
      city,
    )
    if (!check.valid) nationalWrongStateLive += 1
  }
  if (nationalWrongStateLive > 0) {
    manifestErrors.push(
      `src/lib/national-venues.json contains ${nationalWrongStateLive} wrong-state/out-of-bounds venue(s) in live markets.`,
    )
  }

  return {
    thresholds,
    scores,
    manifestErrors,
    liveFailures,
    passed: manifestErrors.length === 0 && liveFailures.length === 0,
  }
}

function printSeattleSummary() {
  const source = readFileSync(SEATTLE_CURATED_PATH, 'utf8')
  const names = [...source.matchAll(/name:\s*'([^']+)'/g)].map((match) => match[1])
  const hoods = [...source.matchAll(/neighborhood:\s*'([^']+)'/g)].map((match) => match[1])

  const counts = {}
  for (const hood of hoods) counts[hood] = (counts[hood] ?? 0) + 1

  console.log('Pulse catalog quality & national readiness gate (offline — no writes)')
  console.log(`Launch 33 names parsed: ${names.length}`)
  console.log('Neighborhood tags:')
  for (const [hood, count] of Object.entries(counts).sort()) {
    console.log(`  ${hood}: ${count}`)
  }
  console.log('')
}

function main() {
  const args = process.argv.slice(2)
  let manifestPath = DEFAULT_MANIFEST_PATH
  let jsonOutput = false

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--manifest') {
      manifestPath = resolve(process.cwd(), args[i + 1] ?? '')
      i += 1
    } else if (args[i] === '--json') {
      jsonOutput = true
    }
  }

  const report = evaluateNationalReadiness(manifestPath)

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2))
    process.exit(report.passed ? 0 : 1)
  }

  printSeattleSummary()

  const liveScores = report.scores.filter((s) => s.status === 'live')
  const readyCount = report.scores.filter((s) => s.ready).length
  console.log(
    `National readiness summary: ${readyCount}/${report.scores.length} cities pass thresholds; ${liveScores.length} marked live.`,
  )
  console.log(
    `Thresholds: rankable >= ${report.thresholds.minRankableVenues}, hours >= ${report.thresholds.minHoursCoveragePct}%, addresses >= ${report.thresholds.minStreetAddressCoveragePct}%, wrong-state <= ${report.thresholds.maxWrongStateVenues}`,
  )
  console.log('')
  console.log('Live markets:')
  for (const row of liveScores) {
    const badge = row.ready ? 'PASS' : 'FAIL'
    const detail = row.ready ? '' : ` -> ${row.failures.join('; ')}`
    console.log(
      `  [${badge}] ${row.city}, ${row.state} (${row.key}): rankable=${row.rankableVenues}, hours=${row.hoursCoveragePct}%, addresses=${row.streetAddressCoveragePct}%, wrongState=${row.wrongStateVenues}${detail}`,
    )
  }

  if (report.manifestErrors.length > 0) {
    console.error('')
    console.error('Manifest validation errors:')
    for (const err of report.manifestErrors) {
      console.error(`  - ${err}`)
    }
  }

  if (report.liveFailures.length > 0) {
    console.error('')
    console.error(`Readiness gate FAILED: ${report.liveFailures.length} live market(s) below threshold:`)
    for (const row of report.liveFailures) {
      console.error(`  - ${row.city}, ${row.state} (${row.key}): ${row.failures.join(', ')}`)
    }
  }

  if (!report.passed) {
    process.exit(1)
  }

  console.log('')
  console.log('[catalog-quality] National readiness gate PASSED.')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
