/**
 * Return-to-intent after magic-link / Google.
 *
 * Persist next=/venue/:id?compose=1 (or Tonight) across /auth in
 * localStorage so the guest lands back where they meant to pulse.
 * Do not change Supabase Site URL — GoTrue still receives origin only.
 */

export const AUTH_PATH = '/auth'
export const AUTH_NEXT_STORAGE_KEY = 'pulse_auth_next_v1'
export const AUTH_NEXT_QUERY = 'next'
export const COMPOSE_QUERY = 'compose'

const MAX_NEXT_LENGTH = 320
const MAX_ATTRIBUTION_VALUE_LENGTH = 64

export const ATTRIBUTION_QUERY_PARAMS = [
  'from',
  'ref',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const

export const REFERRAL_ATTRIBUTION_PARAMS = [
  'ref',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const

const ALLOWED_AUTH_NEXT_QUERY_PARAMS = new Set<string>([
  ...ATTRIBUTION_QUERY_PARAMS,
  COMPOSE_QUERY,
  'here',
  'create',
  'hop',
  'h',
  'reply',
  'same',
  'crew',
  'last',
  'post',
  'pulse',
  'notify',
  'city',
  'hood',
  'vibe',
  'pick',
  'stops',
  'poll',
  'plan',
  'invite',
])

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function sanitizeQueryParamValue(raw: string | null | undefined, maxLength = MAX_ATTRIBUTION_VALUE_LENGTH): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > maxLength) return null
  if (hasControlChars(trimmed)) return null
  return trimmed
}

export type AttributionSearchInput =
  | string
  | URLSearchParams
  | { get(name: string): string | null }
  | Record<string, string | string[] | undefined>
  | null
  | undefined

function readParamFromInput(input: AttributionSearchInput, key: string): string | null {
  if (!input) return null
  if (typeof input === 'string') {
    const query = input.startsWith('?') ? input.slice(1) : input
    return new URLSearchParams(query).get(key)
  }
  if (typeof (input as { get?: unknown }).get === 'function') {
    return (input as { get(name: string): string | null }).get(key)
  }
  const raw = (input as Record<string, string | string[] | undefined>)[key]
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value : null
}

/**
 * Extract allowlisted attribution params (`from`, `ref`, `utm_*`) from a query string,
 * URLSearchParams, or request query map.
 */
export function extractAttributionParams(
  input: AttributionSearchInput,
  options: { includeFrom?: boolean } = {},
): URLSearchParams {
  const keys = options.includeFrom === false
    ? REFERRAL_ATTRIBUTION_PARAMS
    : ATTRIBUTION_QUERY_PARAMS
  const out = new URLSearchParams()
  for (const key of keys) {
    const clean = sanitizeQueryParamValue(readParamFromInput(input, key))
    if (clean) out.set(key, clean)
  }
  return out
}

/**
 * Append extracted attribution params to a relative or absolute path without
 * overwriting keys already present on the target URL.
 */
export function appendAttributionParams(
  path: string,
  input: AttributionSearchInput,
  options: { includeFrom?: boolean } = {},
): string {
  const extra = extractAttributionParams(input, options)
  if ([...extra.keys()].length === 0) return path
  const [beforeHash, hash] = path.split('#')
  const [basePath, existingQuery = ''] = beforeHash.split('?')
  const merged = new URLSearchParams(existingQuery)
  for (const [key, value] of extra.entries()) {
    if (!merged.has(key)) merged.set(key, value)
  }
  const qs = merged.toString()
  const rebuilt = qs ? `${basePath}?${qs}` : basePath
  return hash !== undefined ? `${rebuilt}#${hash}` : rebuilt
}

export function sanitizeAuthNext(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  let value = raw.trim()
  if (!value) return null
  try {
    value = decodeURIComponent(value)
  } catch {
    /* already decoded */
  }
  if (value.length > MAX_NEXT_LENGTH) return null
  if (!value.startsWith('/')) return null
  if (value.startsWith('//')) return null
  if (value.includes('://')) return null
  if (value.includes('\\')) return null
  const [pathAndQuery] = value.split('#')
  if (!pathAndQuery || pathAndQuery === AUTH_PATH || pathAndQuery.startsWith(`${AUTH_PATH}?`)) {
    return null
  }
  const queryIndex = pathAndQuery.indexOf('?')
  if (queryIndex === -1) return pathAndQuery
  const basePath = pathAndQuery.slice(0, queryIndex)
  const rawQuery = pathAndQuery.slice(queryIndex + 1)
  if (!basePath || basePath === AUTH_PATH) return null
  const incoming = new URLSearchParams(rawQuery)
  const filtered = new URLSearchParams()
  for (const [key, val] of incoming.entries()) {
    if (!ALLOWED_AUTH_NEXT_QUERY_PARAMS.has(key)) continue
    const clean = sanitizeQueryParamValue(val, 120)
    if (clean !== null) filtered.set(key, clean)
  }
  const qs = filtered.toString()
  const sanitized = qs ? `${basePath}?${qs}` : basePath
  return sanitized.length <= MAX_NEXT_LENGTH ? sanitized : null
}

export function persistAuthNext(
  next: string | null | undefined,
  store: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window === 'undefined'
    ? null
    : window.localStorage,
): string | null {
  const safe = sanitizeAuthNext(next)
  try {
    if (!store) return safe
    if (safe) store.setItem(AUTH_NEXT_STORAGE_KEY, safe)
    else store.removeItem(AUTH_NEXT_STORAGE_KEY)
  } catch {
    /* quota / private mode */
  }
  return safe
}

export function readPersistedAuthNext(
  store: Pick<Storage, 'getItem'> | null = typeof window === 'undefined'
    ? null
    : window.localStorage,
): string | null {
  try {
    return sanitizeAuthNext(store?.getItem(AUTH_NEXT_STORAGE_KEY))
  } catch {
    return null
  }
}

export function clearPersistedAuthNext(
  store: Pick<Storage, 'removeItem'> | null = typeof window === 'undefined'
    ? null
    : window.localStorage,
): void {
  try {
    store?.removeItem(AUTH_NEXT_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

export function parseAuthNext(
  search: string | { get(name: string): string | null },
): string | null {
  const value = typeof search === 'string'
    ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get(AUTH_NEXT_QUERY)
    : search.get(AUTH_NEXT_QUERY)
  return sanitizeAuthNext(value)
}

export function buildAuthPath(next?: string | null): string {
  const safe = sanitizeAuthNext(next)
  if (!safe) return AUTH_PATH
  persistAuthNext(safe)
  return `${AUTH_PATH}?${AUTH_NEXT_QUERY}=${encodeURIComponent(safe)}`
}

export function venueComposePath(
  venueId: string,
  incomingSearch?: AttributionSearchInput,
): string {
  const id = venueId.trim()
  const base = id
    ? `/venue/${encodeURIComponent(id)}?${COMPOSE_QUERY}=1`
    : `/?${COMPOSE_QUERY}=1`
  const source = incomingSearch !== undefined
    ? incomingSearch
    : (typeof window !== 'undefined' ? window.location.search : '')
  return appendAttributionParams(base, source)
}

export function parseComposeVenueId(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const compose = params.get(COMPOSE_QUERY)
  if (compose !== '1' && compose !== 'true') return null
  const match = pathname.match(/^\/venue\/([^/]+)$/)
  if (match?.[1]) return decodeURIComponent(match[1])
  return null
}

export function wantsComposeOpen(search: string): boolean {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const compose = params.get(COMPOSE_QUERY)
  return compose === '1' || compose === 'true'
}

/** After session hydrates: query next wins, then persisted next, else home. */
export function consumeAuthReturnPath(input: {
  search?: string
  store?: Pick<Storage, 'getItem' | 'removeItem'> | null
} = {}): string {
  const store = input.store ?? (typeof window === 'undefined' ? null : window.localStorage)
  const fromQuery = parseAuthNext(input.search ?? '')
  const fromStore = readPersistedAuthNext(store)
  const next = fromQuery ?? fromStore ?? '/'
  clearPersistedAuthNext(store)
  return sanitizeAuthNext(next) ?? '/'
}
