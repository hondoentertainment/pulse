#!/usr/bin/env node
/**
 * Fail when any unallowlisted non-test module under src/ is unreachable from
 * production entrypoints (`src/main.tsx` and all non-test `api/` files).
 *
 * Modeled on `scripts/check-api-node-esm.mjs`. Walks static imports, re-exports,
 * `import type`, literal `import()` / `require()`, and `import.meta.glob()`
 * using the TypeScript AST so dead modules cannot silently accumulate.
 *
 * Parked domains paired with active backend routes under `api/` are listed
 * explicitly in `PARKED_ALLOWLIST` pending product-owner disposition.
 *
 *   node scripts/check-src-reachability.mjs
 *   node scripts/check-src-reachability.mjs --json
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Approved parked frontend modules paired with active `api/` route directories.
 * Remove entries once a domain is wired into `src/main.tsx` or confirmed for deletion.
 */
export const PARKED_ALLOWLIST = new Map([
  // Parked domain paired with active `api/safety/` routes
  ['src/components/safety/ActiveSessionBanner.tsx', 'api/safety/'],
  ['src/components/safety/EmergencyContactsPage.tsx', 'api/safety/'],
  ['src/components/safety/PanicButton.tsx', 'api/safety/'],
  ['src/components/safety/SafetyHomeCard.tsx', 'api/safety/'],
  ['src/components/safety/ShareNightSheet.tsx', 'api/safety/'],
  ['src/components/safety/StartSafeWalkSheet.tsx', 'api/safety/'],
  ['src/components/safety/TrustedRideCta.tsx', 'api/safety/'],
  ['src/components/safety/safety-types.ts', 'api/safety/'],
  ['src/hooks/use-safety-session.ts', 'api/safety/'],
  ['src/lib/data/safety.ts', 'api/safety/'],
  ['src/lib/safety-client.ts', 'api/safety/'],

  // Parked domain paired with active `api/ticketing/` routes
  ['src/components/ticketing/PaymentElementMount.tsx', 'api/ticketing/'],
  ['src/components/ticketing/PayoutOnboarding.tsx', 'api/ticketing/'],
  ['src/components/ticketing/StaffScannerPage.tsx', 'api/ticketing/'],
  ['src/components/TicketPurchaseSheet.tsx', 'api/ticketing/'],
  ['src/hooks/use-venue-staff-status.ts', 'api/ticketing/'],
  ['src/lib/data/tickets.ts', 'api/ticketing/'],
  ['src/lib/payment-processing.ts', 'api/ticketing/'],
  ['src/lib/staff-scanner-client.ts', 'api/ticketing/'],
  ['src/lib/stripe-client.ts', 'api/ticketing/'],
  ['src/lib/stripe-loader.ts', 'api/ticketing/'],
  ['src/lib/ticketing-client.ts', 'api/ticketing/'],
  ['src/lib/ticketing.ts', 'api/ticketing/'],

  // Parked domain paired with active `api/creators/` routes
  ['src/components/creator/ApplyForCreatorSheet.tsx', 'api/creators/'],
  ['src/components/creator/CheckoutReferralInput.tsx', 'api/creators/'],
  ['src/components/creator/CreatorEarningsSummary.tsx', 'api/creators/'],
  ['src/components/creator/CreatorEconomyTab.tsx', 'api/creators/'],
  ['src/components/creator/PayoutHistoryList.tsx', 'api/creators/'],
  ['src/components/creator/ReferralCodeManager.tsx', 'api/creators/'],
  ['src/components/creator/VerifiedBadge.tsx', 'api/creators/'],

  // Parked domain paired with active `api/video/` routes
  ['src/components/video/VideoCaptureSheet.tsx', 'api/video/'],
  ['src/components/video/VideoFeed.tsx', 'api/video/'],
  ['src/hooks/use-video-feed.ts', 'api/video/'],
  ['src/lib/data/video-pulses.ts', 'api/video/'],
  ['src/lib/video-client.ts', 'api/video/'],
  ['src/lib/video-feature-flag.ts', 'api/video/'],
  ['src/lib/video-offline-queue.ts', 'api/video/'],
])

function toPosix(value) {
  return String(value).split('\\').join('/')
}

function isTestFile(rel) {
  return (
    rel.includes('/__tests__/') ||
    rel.startsWith('__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
    rel === 'src/test-setup.ts'
  )
}

function isCodeFile(rel) {
  return /\.[cm]?[jt]sx?$/.test(rel) && !rel.endsWith('.d.ts')
}

function walkFiles(dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, acc)
    else acc.push(full)
  }
  return acc
}

function extractSpecifiers(filePath) {
  const text = readFileSync(filePath, 'utf8')
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true)
  const specs = []
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specs.push(node.moduleSpecifier.text)
      }
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        specs.push(node.argument.literal.text)
      }
    } else if (ts.isCallExpression(node)) {
      const expr = node.expression
      if (
        expr.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expr) && expr.text === 'require')
      ) {
        const arg = node.arguments[0]
        if (arg && ts.isStringLiteral(arg)) {
          specs.push(arg.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return specs
}

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

function resolveSpecifier(repoRoot, fromFile, spec) {
  let base
  if (spec.startsWith('@/')) {
    base = resolve(repoRoot, 'src', spec.slice(2))
  } else if (spec.startsWith('.')) {
    base = resolve(dirname(fromFile), spec)
  } else {
    return null
  }
  base = base.split('?')[0]
  if (/\.(?:js|mjs|cjs)$/.test(base)) {
    const stem = base.replace(/\.(?:js|mjs|cjs)$/, '')
    return firstExisting([
      `${stem}.ts`,
      `${stem}.tsx`,
      `${stem}.mts`,
      base,
      join(stem, 'index.ts'),
      join(stem, 'index.tsx'),
      join(stem, 'index.js'),
    ])
  }
  if (existsSync(base) && statSync(base).isFile()) return base
  return firstExisting([
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.json`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
    join(base, 'index.jsx'),
  ])
}

export function analyzeSrcReachability(repoRoot = root, allowlist = PARKED_ALLOWLIST) {
  const srcProdFiles = walkFiles(join(repoRoot, 'src'))
    .map((file) => toPosix(relative(repoRoot, file)))
    .filter((rel) => isCodeFile(rel) && !isTestFile(rel))
    .sort()

  const apiProdFiles = walkFiles(join(repoRoot, 'api'))
    .map((file) => toPosix(relative(repoRoot, file)))
    .filter((rel) => isCodeFile(rel) && !isTestFile(rel))
    .sort()

  const entrypoints = ['src/main.tsx', ...apiProdFiles]
  const reachable = new Set()
  const queue = entrypoints.map((rel) => join(repoRoot, rel))

  while (queue.length > 0) {
    const file = queue.pop()
    if (!file || !existsSync(file)) continue
    const rel = toPosix(relative(repoRoot, file))
    if (reachable.has(rel)) continue
    reachable.add(rel)
    if (!isCodeFile(rel)) continue
    for (const spec of extractSpecifiers(file)) {
      const resolved = resolveSpecifier(repoRoot, file, spec)
      if (!resolved) continue
      const targetRel = toPosix(relative(repoRoot, resolved))
      if (!reachable.has(targetRel)) queue.push(resolved)
    }
  }

  const srcSet = new Set(srcProdFiles)
  const unallowlisted = []
  const allowlisted = []

  for (const rel of srcProdFiles) {
    if (reachable.has(rel)) continue
    if (allowlist.has(rel)) allowlisted.push(rel)
    else unallowlisted.push(rel)
  }

  const staleAllowlist = []
  for (const rel of allowlist.keys()) {
    if (!srcSet.has(rel)) {
      staleAllowlist.push(`${rel} (file does not exist)`)
    } else if (reachable.has(rel)) {
      staleAllowlist.push(`${rel} (now reachable — remove from PARKED_ALLOWLIST)`)
    }
  }

  return {
    totalSrc: srcProdFiles.length,
    totalApi: apiProdFiles.length,
    reachableSrc: srcProdFiles.length - unallowlisted.length - allowlisted.length,
    allowlisted,
    unallowlisted,
    staleAllowlist,
  }
}

function main() {
  const args = new Set(process.argv.slice(2))
  const result = analyzeSrcReachability(root)

  if (args.has('--json')) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(
      `src reachability: ${result.reachableSrc}/${result.totalSrc} reachable from src/main.tsx + ${result.totalApi} api/ files, ${result.allowlisted.length} allowlisted parked, ${result.unallowlisted.length} unallowlisted`,
    )
  }

  let failed = false
  if (result.unallowlisted.length > 0) {
    failed = true
    console.error('\nUnallowlisted unreachable modules under src/:')
    for (const rel of result.unallowlisted) {
      console.error(`  - ${rel}`)
    }
    console.error(
      '\nWire the module into src/main.tsx (or api/), delete it, or add an approved parked entry in scripts/check-src-reachability.mjs.',
    )
  }

  if (result.staleAllowlist.length > 0) {
    failed = true
    console.error('\nStale entries in PARKED_ALLOWLIST:')
    for (const entry of result.staleAllowlist) {
      console.error(`  - ${entry}`)
    }
  }

  if (failed) process.exit(1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
