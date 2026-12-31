// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../..')
const CATALOG_GATE_SCRIPT = resolve(ROOT, 'scripts/catalog-quality.mjs')
const TILES_GATE_SCRIPT = resolve(ROOT, 'scripts/check-production-tiles.mjs')
const MANIFEST_PATH = resolve(ROOT, 'src/lib/market-rollout-manifest.json')

describe('CI readiness and production tile gate scripts', () => {
  it('passes catalog-quality gate on the repository manifest', () => {
    const output = execFileSync(process.execPath, [CATALOG_GATE_SCRIPT, '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    const report = JSON.parse(output)
    expect(report.passed).toBe(true)
    expect(report.manifestErrors).toEqual([])
    expect(report.liveFailures).toEqual([])
    expect(report.scores).toHaveLength(50)
    expect(report.scores.filter((s: { status: string }) => s.status === 'live')).toHaveLength(10)
    expect(report.scores.every((s: { wrongStateVenues: number }) => s.wrongStateVenues === 0)).toBe(true)
  })

  it('fails catalog-quality gate with non-zero exit when Bakersfield is marked live', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pulse-manifest-test-'))
    try {
      const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
      const bakersfield = manifest.markets.find((m: { key: string }) => m.key === 'bakersfield')
      bakersfield.status = 'live'
      const tempManifest = join(dir, 'manifest.json')
      writeFileSync(tempManifest, JSON.stringify(manifest, null, 2))

      let exitCode = 0
      let stderr = ''
      try {
        execFileSync(process.execPath, [CATALOG_GATE_SCRIPT, '--manifest', tempManifest], {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
        })
      } catch (err) {
        const execErr = err as { status?: number; stderr?: string }
        exitCode = execErr.status ?? 1
        stderr = String(execErr.stderr ?? '')
      }
      expect(exitCode).toBe(1)
      expect(stderr).toContain('Bakersfield')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails check-production-tiles when VITE_STREET_TILES is missing or OSM, and passes for commercial URL', () => {
    const runTileCheck = (envValue?: string) => {
      try {
        execFileSync(process.execPath, [TILES_GATE_SCRIPT], {
          cwd: ROOT,
          env: {
            ...process.env,
            VITE_STREET_TILES: envValue ?? '',
          },
          encoding: 'utf8',
          stdio: 'pipe',
        })
        return 0
      } catch (err) {
        return (err as { status?: number }).status ?? 1
      }
    }

    expect(runTileCheck('')).toBe(1)
    expect(runTileCheck('https://tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe(1)
    expect(runTileCheck('https://a.tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe(1)
    expect(
      runTileCheck('https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}.png'),
    ).toBe(0)
  })
})
