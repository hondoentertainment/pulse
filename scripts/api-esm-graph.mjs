/**
 * Relative-import graph for Vercel Node functions under api/.
 *
 * The app tsconfig uses bundler resolution, which accepts extensionless
 * specifiers. Vercel compiles each function to native ESM and Node then
 * refuses those specifiers (ERR_MODULE_NOT_FOUND). This walk is the static
 * half of that check: every relative import reachable from api/ must end
 * in an explicit Node extension and must resolve to a file on disk.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const NODE_EXT = /\.(?:js|mjs|cjs|json|node|wasm)$/

function toPosix(value) {
  return String(value).split('\\').join('/')
}

export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/** Relative module specifiers in import/export statements, including import(). */
export function relativeImportSpecifiers(source) {
  const code = stripComments(source)
  const specs = []
  const re = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g
  let match
  while ((match = re.exec(code))) specs.push(match[1])
  return specs
}

export function specifierNeedsNodeExtension(spec) {
  return spec.startsWith('.') && !NODE_EXT.test(spec)
}

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

export function resolveRelativeSpecifier(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec)
  if (/\.(?:js|mjs|cjs)$/.test(spec)) {
    const stem = base.replace(/\.(?:js|mjs|cjs)$/, '')
    return firstExisting([
      `${stem}.ts`,
      `${stem}.tsx`,
      `${stem}.mts`,
      base,
      join(stem, 'index.ts'),
      join(stem, 'index.tsx'),
    ])
  }
  if (NODE_EXT.test(spec)) return firstExisting([base])
  return firstExisting([
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ])
}

function walkProductionTs(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === '__tests__' || name === 'node_modules') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      walkProductionTs(full, acc)
      continue
    }
    if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) acc.push(full)
  }
  return acc
}

export function isApiFunctionEntry(apiRoot, file) {
  const rel = relative(apiRoot, file)
  if (rel.startsWith('..')) return false
  return rel.split(/[/\\]/).every((part) => !part.startsWith('_'))
}

/**
 * @param {string} root repository root
 * @returns {{
 *   files: string[],
 *   entries: string[],
 *   edges: { from: string, spec: string }[],
 *   offenders: string[],
 *   unresolved: string[],
 * }}
 */
export function collectApiEsmGraph(root) {
  const apiRoot = join(root, 'api')
  const starts = walkProductionTs(apiRoot)
  const seen = new Set()
  const edges = []
  const offenders = []
  const unresolved = []
  const queue = [...starts]

  while (queue.length > 0) {
    const file = queue.pop()
    if (!file || seen.has(file)) continue
    seen.add(file)
    const from = toPosix(relative(root, file))
    for (const spec of relativeImportSpecifiers(readFileSync(file, 'utf8'))) {
      edges.push({ from, spec })
      if (specifierNeedsNodeExtension(spec)) offenders.push(`${from} → ${spec}`)
      const resolved = resolveRelativeSpecifier(file, spec)
      if (!resolved) {
        unresolved.push(`${from} → ${spec}`)
        continue
      }
      if ((resolved.endsWith('.ts') || resolved.endsWith('.tsx')) && !seen.has(resolved)) {
        queue.push(resolved)
      } else if (resolved.endsWith('.json')) {
        seen.add(resolved)
      }
    }
  }

  return {
    files: [...seen].map((file) => toPosix(relative(root, file))).sort(),
    entries: starts.filter((file) => isApiFunctionEntry(apiRoot, file)).map((file) => toPosix(relative(root, file))).sort(),
    edges,
    offenders,
    unresolved,
  }
}
