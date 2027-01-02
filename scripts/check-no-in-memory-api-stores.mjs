#!/usr/bin/env node
/**
 * CI guardrail: fail if any non-test file under `api/` declares or accesses
 * `globalThis.__*Store` (volatile serverless memory) or `placeholder.supabase.co`.
 *
 * Usage:
 *   node scripts/check-no-in-memory-api-stores.mjs
 *   node scripts/check-no-in-memory-api-stores.mjs --dir <path>
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const FORBIDDEN_PATTERNS = [
  {
    name: 'globalThis.__*Store',
    regex: /\bglobalThis\.__[A-Za-z0-9_]*Store\b/,
  },
  {
    name: 'global __*Store declaration',
    regex: /\bvar\s+__[A-Za-z0-9_]*Store\b/,
  },
  {
    name: 'placeholder.supabase.co',
    regex: /placeholder\.supabase\.co/i,
  },
]

const TEST_FILE_PATTERN = /(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$/

function walkApiFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry)
    const stat = statSync(fullPath)
    if (stat.isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue
      walkApiFiles(fullPath, acc)
    } else if (/\.[cm]?[jt]sx?$/.test(entry)) {
      acc.push(fullPath)
    }
  }
  return acc
}

export function scanApiDirectory(targetDir) {
  const files = walkApiFiles(targetDir)
  const violations = []

  for (const filePath of files) {
    const rel = relative(targetDir, filePath).split('\\').join('/')
    if (TEST_FILE_PATTERN.test(rel)) continue

    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/)
    lines.forEach((line, idx) => {
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.regex.test(line)) {
          violations.push({
            file: rel,
            line: idx + 1,
            rule: rule.name,
            snippet: line.trim(),
          })
        }
      }
    })
  }

  return { scannedCount: files.length, violations }
}

function main() {
  const argv = process.argv.slice(2)
  let targetDir = join(root, 'api')
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir' && argv[i + 1]) {
      targetDir = argv[i + 1]
      i += 1
    }
  }

  const { scannedCount, violations } = scanApiDirectory(targetDir)
  if (violations.length > 0) {
    console.error(
      `Forbidden in-memory API store or placeholder Supabase URL detected (${violations.length} violation${violations.length === 1 ? '' : 's'}):`,
    )
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.snippet}`)
    }
    process.exit(1)
  }

  console.log(
    `api store guard: scanned ${scannedCount} non-test files under ${relative(root, targetDir) || targetDir}, 0 violations`,
  )
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  main()
}
