/**
 * Guest → auth → first-pulse → share → install growth funnel.
 * No PII in payloads.
 */

import { track, type EventProps } from './observability/analytics'

export const FUNNEL_EVENT_NAMES = [
  'guest_map_view',
  'venue_open',
  'auth_start',
  'auth_complete',
  'pulse_composer_start',
  'first_pulse_create',
  'share_completed',
  'install_prompt_shown',
  'install_completed',
] as const

export type FunnelEventName = (typeof FUNNEL_EVENT_NAMES)[number]

const PII_KEYS = new Set([
  'userId',
  'email',
  'name',
  'phone',
  'displayName',
  'fullName',
  'username',
])

const SESSION_ID_STORAGE_KEY = 'pulse_funnel_session_id'
const ATTRIBUTION_STORAGE_KEY = 'pulse_funnel_attribution'

export interface FunnelAttribution {
  from?: string
  ref?: string
}

let memorySessionId: string | null = null
let memoryAttribution: FunnelAttribution = {}

function generateAnonymousSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // ignore
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function readSessionStorage(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeSessionStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage?.setItem(key, value)
  } catch {
    // Fallback to in-memory storage when sessionStorage is unavailable.
  }
}

function removeSessionStorage(key: string): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage?.removeItem(key)
  } catch {
    // ignore
  }
}

function sanitizeAttributionParam(raw: string | null): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, 64)
}

export function getFunnelSessionId(): string {
  const stored = readSessionStorage(SESSION_ID_STORAGE_KEY)
  if (stored && stored.trim().length > 0) {
    memorySessionId = stored
    return stored
  }
  if (memorySessionId) {
    writeSessionStorage(SESSION_ID_STORAGE_KEY, memorySessionId)
    return memorySessionId
  }
  const created = generateAnonymousSessionId()
  memorySessionId = created
  writeSessionStorage(SESSION_ID_STORAGE_KEY, created)
  return created
}

function readPersistedAttribution(): FunnelAttribution {
  const raw = readSessionStorage(ATTRIBUTION_STORAGE_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const next: FunnelAttribution = {}
      if (typeof parsed.from === 'string' && parsed.from.trim()) {
        next.from = parsed.from.trim().slice(0, 64)
      }
      if (typeof parsed.ref === 'string' && parsed.ref.trim()) {
        next.ref = parsed.ref.trim().slice(0, 64)
      }
      memoryAttribution = { ...memoryAttribution, ...next }
      return memoryAttribution
    } catch {
      // ignore malformed storage
    }
  }
  return { ...memoryAttribution }
}

export function captureFunnelAttribution(search?: string): FunnelAttribution {
  const existing = readPersistedAttribution()
  const rawSearch =
    search ?? (typeof window !== 'undefined' ? window.location?.search ?? '' : '')
  if (!rawSearch) return existing

  let params: URLSearchParams
  try {
    params = new URLSearchParams(rawSearch)
  } catch {
    return existing
  }

  const from = sanitizeAttributionParam(params.get('from'))
  const ref = sanitizeAttributionParam(params.get('ref'))
  const merged: FunnelAttribution = {
    ...(existing.from ? { from: existing.from } : {}),
    ...(existing.ref ? { ref: existing.ref } : {}),
    ...(from ? { from } : {}),
    ...(ref ? { ref } : {}),
  }

  if (from || ref) {
    memoryAttribution = merged
    writeSessionStorage(ATTRIBUTION_STORAGE_KEY, JSON.stringify(merged))
  }

  return merged
}

export function getFunnelAttribution(): FunnelAttribution {
  return captureFunnelAttribution()
}

export function resetFunnelSessionForTests(): void {
  memorySessionId = null
  memoryAttribution = {}
  removeSessionStorage(SESSION_ID_STORAGE_KEY)
  removeSessionStorage(ATTRIBUTION_STORAGE_KEY)
}

export function funnelActor(input: {
  hasSession: boolean
  isPlaceholder?: boolean
}): { guest: boolean } {
  return { guest: !input.hasSession && !input.isPlaceholder }
}

export function stripAnalyticsPii<T extends object>(props: T): T {
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(props)) {
    if (PII_KEYS.has(key)) continue
    if (key === 'extra' && value && typeof value === 'object' && !Array.isArray(value)) {
      next.extra = stripAnalyticsPii(value)
      continue
    }
    next[key] = value
  }
  return next as unknown as T
}

export function trackFunnel<E extends FunnelEventName>(
  name: E,
  props: EventProps<E>,
): void {
  const sessionId = getFunnelSessionId()
  const attribution = getFunnelAttribution()
  const clean = stripAnalyticsPii(props)
  const payload = {
    sessionId,
    ...(attribution.from ? { from: attribution.from } : {}),
    ...(attribution.ref ? { ref: attribution.ref } : {}),
    ...clean,
  } as EventProps<E>
  track(name, payload)
}
