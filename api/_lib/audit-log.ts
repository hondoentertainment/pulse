/**
 * Append-only operational audit log helper for partner, payout, ticketing,
 * reservation, and moderation mutations.
 *
 * Writes rows into `public.partner_audit_log` via the service-role client
 * (non-service roles cannot INSERT, UPDATE, or DELETE audit rows).
 *
 * Guardrails:
 *  - Strips raw secrets, tokens, payment card fields, and reporter PII before
 *    persisting `before_state`, `after_state`, and `metadata`.
 *  - Best-effort / non-throwing so an unavailable service client in local
 *    unit tests or transient audit-write errors do not break HTTP contracts.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from './supabase-server.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const REDACTED_KEYS = new Set([
  'key',
  'api_key',
  'apikey',
  'secret',
  'client_secret',
  'qr_code_secret',
  'token',
  'transfer_token',
  'access_token',
  'refresh_token',
  'password',
  'card_number',
  'card',
  'cvv',
  'cvc',
  'pan',
  'reporter_id',
  'reporteruserid',
  'reporter_user_id',
  'reporter_email',
  'work_email',
  'email',
])

export interface PartnerAuditLogEntry {
  actorId?: string | null
  actorRole: string
  action: string
  targetType: string
  targetId: string
  venueId?: string | null
  beforeState?: Record<string, unknown> | null
  afterState?: Record<string, unknown> | null
  metadata?: Record<string, unknown>
}

export interface PartnerAuditLogResult {
  ok: boolean
  error?: string
}

function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[truncated]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map(item => sanitizeValue(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase()
      if (REDACTED_KEYS.has(lower)) continue
      if (v === undefined) continue
      out[k] = sanitizeValue(v, depth + 1)
    }
    return out
  }
  return String(value)
}

export function sanitizeAuditPayload(
  payload: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null
  return sanitizeValue(payload) as Record<string, unknown>
}

export async function writePartnerAuditLog(
  entry: PartnerAuditLogEntry,
  client?: SupabaseClient | null,
): Promise<PartnerAuditLogResult> {
  let supabase: SupabaseClient | null
  try {
    supabase = client ?? createAdminClient()
  } catch {
    return { ok: false, error: 'audit_client_unavailable' }
  }
  if (!supabase) {
    return { ok: false, error: 'audit_client_unavailable' }
  }

  const actorUuid = isUuid(entry.actorId) ? entry.actorId : null
  const venueUuid = isUuid(entry.venueId) ? entry.venueId : null

  const rawMetadata: Record<string, unknown> = { ...(entry.metadata ?? {}) }
  if (entry.actorId && !actorUuid) {
    rawMetadata.actor_ref = entry.actorId
  }
  if (entry.venueId && !venueUuid) {
    rawMetadata.venue_ref = entry.venueId
  }

  const row = {
    actor_id: actorUuid,
    actor_role: entry.actorRole,
    action: entry.action,
    target_type: entry.targetType,
    target_id: entry.targetId,
    venue_id: venueUuid,
    before_state: sanitizeAuditPayload(entry.beforeState),
    after_state: sanitizeAuditPayload(entry.afterState),
    metadata: sanitizeAuditPayload(rawMetadata) ?? {},
  }

  try {
    const { error } = await supabase.from('partner_audit_log').insert(row)
    if (error) {
      console.warn('[partner_audit_log] insert failed:', error.message)
      return { ok: false, error: error.message }
    }
    return { ok: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'audit_insert_exception'
    console.warn('[partner_audit_log] insert threw:', message)
    return { ok: false, error: message }
  }
}
