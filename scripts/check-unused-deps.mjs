#!/usr/bin/env node
/**
 * Fail when package.json `dependencies` declares production packages that are
 * not imported anywhere in source, API, config, or CSS files.
 *
 * Explicit ignore entries are kept for:
 *  - Dynamic `@capacitor/*` plugins loaded via `loadNativeModule(...)` in
 *    `src/lib/platform/platform.ts` and `src/hooks/use-native-chrome.ts`.
 *  - Vite and Tailwind build/CSS plugins wired through config or stylesheets.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css'])
const IGNORED_DIRS = new Set([
  '.claude',
  '.git',
  '.vercel',
  'android',
  'coverage',
  'dist',
  'ios',
  'node_modules',
  'playwright-report',
  'test-results',
])

/**
 * Production dependencies intentionally allowed even without a static ES import.
 */
const IGNORED_DEPS = new Set([
  // Dynamic Capacitor runtime plugins loaded through `loadNativeModule(...)` in
  // `src/lib/platform/platform.ts` and `src/hooks/use-native-chrome.ts`, plus
  // native bridge runtime.
  '@capacitor/app',
  '@capacitor/core',
  '@capacitor/geolocation',
  '@capacitor/haptics',
  '@capacitor/push-notifications',
  '@capacitor/splash-screen',
  '@capacitor/status-bar',
  // Vite and Tailwind build/CSS plugins
  '@tailwindcss/vite',
  'tw-animate-css',
])

function walkFiles(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(fullPath, files)
    } else if (SOURCE_EXTENSIONS.has(extname(entry.name))) {
      files.push(fullPath)
    }
  }
  return files
}

/**
 * Strip JS/TS/CSS comments while preserving string literals so commented-out
 * imports do not count as references and URLs inside strings stay intact.
 */
function stripComments(source) {
  let out = ''
  let i = 0
  const len = source.length
  while (i < len) {
    const ch = source[i]
    const next = source[i + 1]

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out += ch
      i += 1
      while (i < len) {
        const c = source[i]
        out += c
        i += 1
        if (c === '\\' && i < len) {
          out += source[i]
          i += 1
        } else if (c === quote) {
          break
        }
      }
      continue
    }

    if (ch === '/' && next === '/') {
      i += 2
      while (i < len && source[i] !== '\n') i += 1
      continue
    }

    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      out += ' '
      continue
    }

    out += ch
    i += 1
  }
  return out
}

function toPackageName(specifier) {
  if (
    !specifier ||
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('@/') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('http:') ||
    specifier.startsWith('https:') ||
    specifier.startsWith('#')
  ) {
    return null
  }
  const parts = specifier.split('/')
  if (specifier.startsWith('@')) {
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null
  }
  return parts[0]
}

const IMPORT_PATTERNS = [
  // Static ESM `import ... from 'pkg'` and `export ... from 'pkg'`
  /\b(?:import|export)\s+[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  // Side-effect `import 'pkg'`
  /\bimport\s*['"]([^'"]+)['"]/g,
  // Dynamic `import('pkg')` and CommonJS `require('pkg')`
  /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  // CSS `@import 'pkg'` and `@import url('pkg')`
  /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g,
]

function collectImportedPackages(files) {
  const imported = new Set()
  for (const filePath of files) {
    const code = stripComments(readFileSync(filePath, 'utf8'))
    for (const pattern of IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      let match
      while ((match = pattern.exec(code)) !== null) {
        const pkg = toPackageName(match[1])
        if (pkg) imported.add(pkg)
      }
    }
  }
  return imported
}

function main() {
  const manifest = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
  const prodDeps = Object.keys(manifest.dependencies ?? {})
  const files = walkFiles(rootDir)
  const imported = collectImportedPackages(files)

  const unused = prodDeps.filter((dep) => !IGNORED_DEPS.has(dep) && !imported.has(dep))
  if (unused.length > 0) {
    console.error('Unused production dependencies found in package.json:')
    for (const dep of unused) {
      console.error(`- ${dep}`)
    }
    console.error(
      'Remove unused packages (and regenerate package-lock.json + bun.lock), or add a documented ignore entry in scripts/check-unused-deps.mjs if loaded dynamically.',
    )
    process.exit(1)
  }

  const ignoredCount = prodDeps.filter((dep) => IGNORED_DEPS.has(dep)).length
  console.log(
    `check-unused-deps: ${prodDeps.length} production dependencies OK (${ignoredCount} explicitly ignored, scanned ${files.length} files)`,
  )
}

main()
