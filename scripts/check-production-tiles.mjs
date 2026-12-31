#!/usr/bin/env node
/**
 * Production commercial street tile provider check.
 *
 * Verifies that `VITE_STREET_TILES` is set to a valid non-OSM commercial tile
 * URL before building or deploying to production.
 *
 * Usage:
 *   node scripts/check-production-tiles.mjs
 *   node scripts/check-production-tiles.mjs --env-file .vercel/.env.production.local
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PUBLIC_OSM_TILE_HOST_RE = /(^|\.)tile\.openstreetmap\.org$/i

export function parseEnvFile(content) {
  const values = {}
  for (const rawLine of String(content ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIndex = line.indexOf('=')
    if (eqIndex <= 0) continue
    const key = line.slice(0, eqIndex).trim()
    let value = line.slice(eqIndex + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[key] = value
  }
  return values
}

export function validateCommercialTileUrl(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) {
    return {
      valid: false,
      error: 'VITE_STREET_TILES is missing or empty. Production requires a commercial map tile provider URL.',
    }
  }
  let parsed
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
      error: `VITE_STREET_TILES must use https:// (got "${parsed.protocol}")`,
    }
  }
  if (PUBLIC_OSM_TILE_HOST_RE.test(parsed.hostname)) {
    return {
      valid: false,
      error: `VITE_STREET_TILES cannot point to public OpenStreetMap tiles (${parsed.hostname}) in production.`,
    }
  }
  return { valid: true, url: trimmed }
}

function main() {
  const args = process.argv.slice(2)
  let envFile = null
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--env-file') {
      envFile = args[i + 1] ?? null
      i += 1
    }
  }

  let tileUrl = process.env.VITE_STREET_TILES
  if (envFile) {
    const absPath = resolve(process.cwd(), envFile)
    if (!existsSync(absPath)) {
      console.error(`[tiles-gate] Env file not found: ${absPath}`)
      process.exit(1)
    }
    const parsed = parseEnvFile(readFileSync(absPath, 'utf8'))
    if (parsed.VITE_STREET_TILES !== undefined) {
      tileUrl = parsed.VITE_STREET_TILES
    }
  }

  const result = validateCommercialTileUrl(tileUrl)
  if (!result.valid) {
    console.error(`[tiles-gate] FAIL: ${result.error}`)
    process.exit(1)
  }

  const host = new URL(result.url).hostname
  console.log(`[tiles-gate] OK: commercial street tile provider configured (${host}).`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
