#!/usr/bin/env node
/**
 * Idempotent, batched CLI sync for the national venue catalog.
 *
 * Reads src/lib/national-venues.json and upserts all 9,842 venues into public.venues
 * in batches of 250-500 rows without overwriting live metrics (pulse_score,
 * score_velocity, last_pulse_at), curated-seed rows, soft-deleted rows, or
 * owner-updated addresses/hours.
 *
 * Credentials (environment variables):
 *   - Direct PostgreSQL: DATABASE_URL, or PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE
 *   - Supabase service role: SUPABASE_URL (or VITE_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY
 *
 * Usage:
 *   node scripts/sync-national-venues.mjs
 *   node scripts/sync-national-venues.mjs --dry-run
 *   node scripts/sync-national-venues.mjs --batch-size 300 --market austin
 *   node scripts/sync-national-venues.mjs --start-batch 10
 */
import {
  DEFAULT_BATCH_SIZE,
  MAX_BATCH_SIZE,
  MIN_BATCH_SIZE,
  createAdapterFromEnv,
  loadNationalCatalog,
  parseSyncArgs,
  syncNationalVenues,
} from './lib/national-catalog-sync.mjs'

function printHelp() {
  console.log(`Usage: node scripts/sync-national-venues.mjs [options]

Options:
  --dry-run              Inspect planned inserts/updates/skips without writing
  --batch-size <n>       Rows per batch (${MIN_BATCH_SIZE}-${MAX_BATCH_SIZE}, default: ${DEFAULT_BATCH_SIZE})
  --market <key>         Sync a single market (city key e.g. "austin" or "Austin, TX")
  --start-batch <n>      Resume from 1-indexed batch number (default: 1)
  --max-retries <n>      Retries per batch on transient failures (default: 3)
  --skip-parity          Skip post-sync parity query
  --json                 Emit JSON report only
  -h, --help             Show this help message
`)
}

async function main() {
  const options = parseSyncArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const catalog = loadNationalCatalog(undefined, { market: options.market })
  if (catalog.length === 0) {
    throw new Error(
      options.market
        ? `No catalog venues matched --market "${options.market}"`
        : 'src/lib/national-venues.json is empty',
    )
  }

  const adapter = await createAdapterFromEnv(process.env)
  if (!options.json) {
    console.log(
      `[national-venues:sync] mode=${adapter.mode} dryRun=${options.dryRun} venues=${catalog.length} batchSize=${options.batchSize}`,
    )
  }

  const result = await syncNationalVenues({
    catalog,
    adapter,
    batchSize: options.batchSize,
    dryRun: options.dryRun,
    startBatch: options.startBatch,
    skipParity: options.skipParity,
    maxRetries: options.maxRetries,
    onProgress: options.json
      ? null
      : ({ batchNumber, totalBatches, inserted, updated, skipped }) => {
          console.log(
            `  batch ${batchNumber}/${totalBatches}: inserted=${inserted} updated=${updated} skipped=${skipped}`,
          )
        },
  })

  if (options.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    const tableRows = Object.entries(result.markets).map(([market, stats]) => ({
      market,
      expected: stats.expected,
      inserted: stats.inserted,
      updated: stats.updated,
      skipped: stats.skipped,
      missing: stats.missing,
    }))
    console.table(tableRows)
    console.log(
      `[national-venues:sync] summary: total=${result.totalCatalog} inserted=${result.totals.inserted} updated=${result.totals.updated} skipped=${result.totals.skipped} missing=${result.totals.missing}`,
    )
  }

  if (!options.dryRun && !options.skipParity && result.totals.missing > 0) {
    console.error(
      `[national-venues:sync] parity check failed: ${result.totals.missing} catalog venues are still missing from public.venues`,
    )
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(`[national-venues:sync] ${error.message}`)
  process.exit(1)
})
