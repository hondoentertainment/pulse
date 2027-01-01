/**
 * Fail-closed, constant-time authentication helper for Vercel Cron handlers.
 *
 * Reads `CRON_SECRET` from the environment and validates incoming requests
 * strictly via headers (`Authorization: Bearer <secret>` or `x-cron-secret`).
 * Never falls back to open access when `CRON_SECRET` is unset or empty, and
 * never accepts secrets from URL query parameters.
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestLike } from './http.js'

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

/**
 * Constant-time string comparison using SHA-256 digests and `crypto.timingSafeEqual`.
 * Hashing both inputs first guarantees equal-length 32-byte buffers without
 * leaking secret length through timing side channels.
 */
export function timingSafeEqualString(actual: string, expected: string): boolean {
  return timingSafeEqual(sha256(actual), sha256(expected))
}

function readCaseInsensitiveHeader(req: RequestLike, name: string): string | undefined {
  const headers = req.headers
  if (!headers) return undefined

  const target = name.toLowerCase()
  const direct = headers[target] ?? headers[name]
  if (direct !== undefined) {
    return Array.isArray(direct) ? direct[0] : direct
  }

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return Array.isArray(value) ? value[0] : value
    }
  }
  return undefined
}

function getProcessEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
}

/**
 * Returns `true` only when `CRON_SECRET` is configured (non-empty after trim)
 * AND the request supplies a matching `Authorization: Bearer <CRON_SECRET>` or
 * `x-cron-secret: <CRON_SECRET>` header.
 */
export function isCronAuthorized(
  req: RequestLike,
  env: Record<string, string | undefined> = getProcessEnv(),
): boolean {
  const expected = env.CRON_SECRET?.trim()
  if (!expected) {
    return false
  }

  const auth = readCaseInsensitiveHeader(req, 'authorization')
  if (typeof auth === 'string' && timingSafeEqualString(auth, `Bearer ${expected}`)) {
    return true
  }

  const direct = readCaseInsensitiveHeader(req, 'x-cron-secret')
  if (typeof direct === 'string' && timingSafeEqualString(direct, expected)) {
    return true
  }

  return false
}
