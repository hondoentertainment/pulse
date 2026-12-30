/**
 * Shared helpers for creator-economy Edge Functions.
 *
 * These endpoints are thin: authenticate, validate, call Supabase with the
 * service-role key for service-only tables, return JSON.  The file avoids
 * runtime deps beyond @supabase/supabase-js (already in the workspace) and
 * relies on globalThis.crypto on Edge.
 */

import { extractBearer, verifySupabaseJwt } from '../_lib/auth.js'

export type RequestLike = {
  method?: string
  body?: unknown
  query?: Record<string, string | string[] | undefined>
  headers?: Record<string, string | string[] | undefined>
}

export type ResponseLike = {
  status: (code: number) => ResponseLike
  setHeader: (name: string, value: string) => void
  json: (payload: unknown) => void
  end: () => void
}

export function setCors(res: ResponseLike) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization')
}

export function readBearerToken(req: RequestLike): string | null {
  return extractBearer(req)
}

export async function requireAuth(
  req: RequestLike,
  res: ResponseLike
): Promise<{
  userId: string
  role: string | null
  isAdmin: boolean
  token: string
} | null> {
  const token = extractBearer(req)
  if (!token) {
    res.status(401).json({ error: 'Unauthorized' })
    return null
  }
  const auth = await verifySupabaseJwt(req)
  if (!auth.ok || !auth.user) {
    res.status(401).json({ error: 'Unauthorized' })
    return null
  }
  return {
    userId: auth.user.id,
    role: auth.user.role ?? null,
    isAdmin: auth.user.isAdmin,
    token,
  }
}

export async function requireAdmin(
  req: RequestLike,
  res: ResponseLike
): Promise<{ userId: string; token: string } | null> {
  const authed = await requireAuth(req, res)
  if (!authed) return null
  if (!authed.isAdmin) {
    res.status(403).json({ error: 'Forbidden' })
    return null
  }
  return { userId: authed.userId, token: authed.token }
}

// ---------------------------------------------------------------------------
// Tiny in-memory rate limiter.  Good enough for per-creator / per-IP limits
// within a single Edge runtime; production should back this with Redis.
// ---------------------------------------------------------------------------
declare global {
  var __creatorRateLimitStore: Map<string, { count: number; resetAt: number }> | undefined
}

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; remaining: number } {
  const store =
    globalThis.__creatorRateLimitStore ??
    (globalThis.__creatorRateLimitStore = new Map())
  const now = Date.now()
  const entry = store.get(key)
  if (!entry || entry.resetAt < now) {
    store.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1 }
  }
  if (entry.count >= limit) return { allowed: false, remaining: 0 }
  entry.count += 1
  return { allowed: true, remaining: limit - entry.count }
}

export function jsonError(res: ResponseLike, code: number, message: string) {
  res.status(code).json({ error: message })
}
