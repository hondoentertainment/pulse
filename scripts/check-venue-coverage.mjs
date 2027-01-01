import {
  computeParityReport,
  createAdapterFromEnv,
  loadNationalCatalog,
} from './lib/national-catalog-sync.mjs'

const strict = process.argv.includes('--strict') || process.argv.includes('--fail-on-missing')
const adapter = await createAdapterFromEnv(process.env, { allowAnonRead: true })
const venues = await adapter.fetchAllVenues()

const markets = new Map()
const venueIds = new Set()
for (const venue of venues) {
  const market = `${venue.city ?? 'Unknown'}, ${venue.state ?? 'Unknown'}`
  markets.set(market, (markets.get(market) ?? 0) + 1)
  venueIds.add(venue.id)
}

const catalog = loadNationalCatalog()
const parity = computeParityReport(catalog, venueIds)
const liveIntelligence = await adapter.checkLiveIntelligence()

const report = {
  mode: adapter.mode,
  total: venues.length,
  markets: Object.fromEntries([...markets.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
  expectedNationalTotal: parity.expectedNationalTotal,
  presentNationalTotal: parity.presentNationalTotal,
  missingNationalTotal: parity.missingNationalTotal,
  nationalMarketsTotal: parity.nationalMarketsTotal,
  nationalMarketsPopulated: parity.nationalMarketsPopulated,
  nationalMarketCoverage: parity.nationalMarketCoverage,
  liveIntelligenceAvailable: liveIntelligence.available,
}

console.log(JSON.stringify(report, null, 2))

if (!liveIntelligence.available) {
  throw new Error(liveIntelligence.error || 'get_live_venue_intelligence RPC unavailable')
}

if (strict && parity.missingNationalTotal > 0) {
  throw new Error(
    `National venue coverage check failed: ${parity.missingNationalTotal} of ${parity.expectedNationalTotal} catalog venues are missing from public.venues`,
  )
}
