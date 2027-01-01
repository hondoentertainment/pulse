/**
 * Rate limiters for API handlers.
 *
 *   1. `rateLimit(key, limit, windowMs)` + `clientKey(req, scope)` — an
 *      in-memory sliding window for unauthenticated integration proxies
 *      (Spotify, Uber, Lyft, geocode, webhook sign, key generation).
 *   2. `consume(token, bucketName)` and `assertWriteRateLimit(...)` — a
 *      Postgres fixed window for authenticated write endpoints. The row
 *      count lives in `api_write_rate_limits` and is checked by
 *      `assert_api_rate_limit` (security definer, empty search_path).
 *      Each instance shares the same counters.
 */

import { createUserClient } from './supabase-server.js'

// ─── Sliding-window limiter (used by integration endpoints) ───

type SlidingBucket = {
  timestamps: number[]
}

const slidingBuckets = new Map<string, SlidingBucket>()

export interface SlidingRateLimitResult {
  allowed: boolean
  ok: boolean
  remaining: number
  limit: number
  resetMs: number
  resetAt: number
  retryAfterSeconds?: number
}

export function rateLimit(
  key: string,
  limitOrUser: number | string,
  limitOrWindowMs: number,
  maybeWindowMs?: number,
): SlidingRateLimitResult {
  const compositeKey = typeof limitOrUser === 'string' ? `${key}:${limitOrUser}` : key
  const limit = typeof limitOrUser === 'number' ? limitOrUser : limitOrWindowMs
  const windowMs = typeof limitOrUser === 'number' ? limitOrWindowMs : (maybeWindowMs ?? limitOrWindowMs)
  const now = Date.now()
  const cutoff = now - windowMs
  const bucket = slidingBuckets.get(compositeKey) ?? { timestamps: [] }
  bucket.timestamps = bucket.timestamps.filter(ts => ts > cutoff)

  if (bucket.timestamps.length >= limit) {
    slidingBuckets.set(compositeKey, bucket)
    const oldest = bucket.timestamps[0] ?? now
    const retryAfterMs = Math.max(0, oldest + windowMs - now)
    return {
      allowed: false,
      ok: false,
      remaining: 0,
      limit,
      resetMs: retryAfterMs,
      resetAt: now + retryAfterMs,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    }
  }

  bucket.timestamps.push(now)
  slidingBuckets.set(compositeKey, bucket)
  return {
    allowed: true,
    ok: true,
    remaining: limit - bucket.timestamps.length,
    limit,
    resetMs: windowMs,
    resetAt: now + windowMs,
  }
}

export type LegacyRateLimitConfig = {
  maxTokens: number
  refillRatePerSec: number
}

export function checkRateLimit(
  key: string,
  config: LegacyRateLimitConfig,
): { allowed: boolean; remaining: number; retryAfterSeconds?: number } {
  const windowMs = Math.max(
    1_000,
    Math.ceil((config.maxTokens / Math.max(config.refillRatePerSec, 0.000001)) * 1000),
  )
  const result = rateLimit(key, config.maxTokens, windowMs)
  return {
    allowed: result.allowed,
    remaining: result.remaining,
    retryAfterSeconds: result.retryAfterSeconds,
  }
}

export function clientKey(
  req: { headers?: Record<string, string | string[] | undefined> },
  scope: string
): string {
  const headers = req.headers ?? {}
  const forwarded =
    (headers['x-forwarded-for'] as string | undefined) ??
    (headers['X-Forwarded-For'] as string | undefined) ??
    ''
  const ip = forwarded.split(',')[0]?.trim() || 'unknown'
  return `${scope}:${ip}`
}

// ─── Token-bucket limiter (used by write endpoints) ───

export type RateLimitConfig = {
  /** Burst capacity (max tokens). */
  maxTokens: number
  /** Tokens added per second while idle. */
  refillRate: number
  /** Window size — used only for diagnostic labelling. */
  windowMs: number
}

export type TokenBucketResult = {
  allowed: boolean
  remaining: number
  retryAfterMs: number
  limit: number
}

/**
 * Named rate-limit buckets.
 *
 * Naming convention: `<domain>_<verb>`.
 * Rates below are deliberately more generous on reads than writes.
 */
export const RATE_LIMITS = {
  // 60 moderation checks per minute per user (1/s sustained, burst to 60).
  moderation_check: { maxTokens: 60, refillRate: 1, windowMs: 60_000 },
  // 5 pulse creations per 10 minutes per user (SQL trigger is the source of truth).
  pulse_create: { maxTokens: 5, refillRate: 5 / 600, windowMs: 600_000 },
  // 3 pulse reports per hour per user.
  pulse_report: { maxTokens: 3, refillRate: 3 / 3600, windowMs: 3_600_000 },
  // 5 venue claim submissions per hour per user.
  venue_claim: { maxTokens: 5, refillRate: 5 / 3600, windowMs: 3_600_000 },
  // 5 venue claim verification email resends per hour per user.
  venue_claim_resend: { maxTokens: 5, refillRate: 5 / 3600, windowMs: 3_600_000 },
  // Generic write default — used when an endpoint forgets to pick a bucket.
  default_write: { maxTokens: 30, refillRate: 0.5, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitConfig>

export type RateLimitName = keyof typeof RATE_LIMITS

const deniedWrite = (limit: number, windowMs: number): SlidingRateLimitResult => {
  const now = Date.now()
  return {
    allowed: false,
    ok: false,
    remaining: 0,
    limit,
    resetMs: windowMs,
    resetAt: now + windowMs,
    retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
  }
}

/**
 * Fixed-window limiter backed by `assert_api_rate_limit`.
 * The signed-in user is `auth.uid()` from `token`. The database picks the
 * limit and window from its bucket registry; `limit` and `windowMs` are
 * only used for the HTTP Retry-After when the call is denied.
 * A missing function, a network error, or a raised limit all fail closed.
 */
export async function assertWriteRateLimit(
  token: string,
  bucket: string,
  limit: number,
  windowMs: number,
): Promise<SlidingRateLimitResult> {
  if (!token) return deniedWrite(limit, windowMs)
  try {
    const client = createUserClient(token)
    const { data, error } = await client.rpc('assert_api_rate_limit', {
      p_bucket: bucket,
    })
    if (error || typeof data !== 'number') return deniedWrite(limit, windowMs)
    const now = Date.now()
    return {
      allowed: true,
      ok: true,
      remaining: data,
      limit,
      resetMs: windowMs,
      resetAt: now + windowMs,
    }
  } catch {
    return deniedWrite(limit, windowMs)
  }
}

/**
 * Consume one hit of a named write bucket for the bearer token's user.
 */
export async function consume(
  token: string,
  name: RateLimitName,
): Promise<TokenBucketResult> {
  const config = RATE_LIMITS[name]
  const result = await assertWriteRateLimit(token, name, config.maxTokens, config.windowMs)
  return {
    allowed: result.allowed,
    remaining: result.remaining,
    retryAfterMs: result.allowed ? 0 : result.resetMs,
    limit: result.limit,
  }
}
