/**
 * Server-side auth helpers for Edge Functions.
 *
 * Two styles coexist:
 *
 *   1. `verifySupabaseJwt(req)` / `verifyPlatformRole(req, allowedRoles)` —
 *      async, calls Supabase `/auth/v1/user` to verify signature + expiration
 *      and reads `app_metadata.role` as the single source of truth for platform
 *      admin and moderator privileges (`'admin' | 'moderator'`).
 *
 *   2. `requireAuth(req)` — sync, decodes the JWT locally and checks
 *      basic claims (sub + exp). Signature verification is delegated to
 *      Supabase RLS — we pass the raw token through on every DB call so
 *      RLS enforces the real identity. Use this for pre-filtering and for
 *      keying rate limiters by user id.
 *
 * Do NOT rely on `requireAuth` alone for authorization decisions — pair it
 * with RLS or `verifySupabaseJwt` / `verifyPlatformRole` where stakes are high.
 *
 * Env vars (for `verifySupabaseJwt`):
 *   SUPABASE_URL, SUPABASE_ANON_KEY.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { getHeader, readHeader, type RequestLike } from './http.js'
import { createAdminClient } from './supabase-server.js'

// ─── Canonical Role Taxonomies ───

export type PlatformRole = 'admin' | 'moderator'
export type VenueStaffRole = 'owner' | 'admin' | 'manager' | 'door'

export const PLATFORM_PRIVILEGED_ROLES: readonly PlatformRole[] = ['admin', 'moderator']
export const VENUE_ADMIN_ROLES: readonly VenueStaffRole[] = ['owner', 'admin']
export const VENUE_MANAGER_ROLES: readonly VenueStaffRole[] = ['owner', 'admin', 'manager']

// ─── Authoritative verification via Supabase ───

export interface AuthedUser {
  id: string
  email?: string
  role?: string
  appRole: string | null
  isAdmin: boolean
  isModerator: boolean
}

export interface AuthResult {
  ok: boolean
  user?: AuthedUser
  token?: string
  error?: string
}

export type PlatformRoleResult =
  | {
      ok: true
      user: AuthedUser
      token: string
      role: PlatformRole
    }
  | {
      ok: false
      status: 401 | 403
      code: 'unauthenticated' | 'forbidden'
      message: string
    }

function getSupabaseUrl(): string | null {
  return process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || null
}

function getSupabaseAnonKey(): string | null {
  return process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || null
}

export function extractBearer(req: RequestLike): string | null {
  const header = getHeader(req, 'authorization')
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : null
}

export async function verifySupabaseJwt(req: RequestLike): Promise<AuthResult> {
  const token = extractBearer(req)
  if (!token) return { ok: false, error: 'Missing Bearer token' }

  const url = getSupabaseUrl()
  const anon = getSupabaseAnonKey()
  if (!url || !anon) {
    return { ok: false, error: 'Auth not configured on server' }
  }

  try {
    const response = await fetch(`${url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anon,
      },
    })

    if (!response.ok) {
      return { ok: false, error: `Auth rejected (${response.status})` }
    }

    const payload = (await response.json()) as {
      id?: string
      email?: string
      role?: string
      app_metadata?: { role?: unknown }
    }

    if (!payload?.id) return { ok: false, error: 'Invalid auth payload' }

    const rawAppRole = payload.app_metadata?.role
    const appRole = typeof rawAppRole === 'string' && rawAppRole.trim()
      ? rawAppRole.trim()
      : null
    const isAdmin = appRole === 'admin'
    const isModerator = appRole === 'admin' || appRole === 'moderator'

    return {
      ok: true,
      token,
      user: {
        id: payload.id,
        email: payload.email,
        role: payload.role,
        appRole,
        isAdmin,
        isModerator,
      },
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Auth error' }
  }
}

/**
 * Unified server-side platform role gate. Verifies JWT signature via Supabase
 * `/auth/v1/user` and checks `app_metadata.role` against `allowedRoles`.
 */
export async function verifyPlatformRole(
  req: RequestLike,
  allowedRoles: readonly PlatformRole[] = ['admin'],
): Promise<PlatformRoleResult> {
  const auth = await verifySupabaseJwt(req)
  if (!auth.ok || !auth.user || !auth.token) {
    return {
      ok: false,
      status: 401,
      code: 'unauthenticated',
      message: auth.error ?? 'Unauthorized',
    }
  }
  const role = auth.user.appRole
  if (!role || !(allowedRoles as readonly string[]).includes(role)) {
    return {
      ok: false,
      status: 403,
      code: 'forbidden',
      message: allowedRoles.includes('moderator')
        ? 'Admin or moderator role required'
        : 'Admin role required',
    }
  }
  return {
    ok: true,
    user: auth.user,
    token: auth.token,
    role: role as PlatformRole,
  }
}

// ─── Lightweight local JWT decode (pre-filter + rate-limit keying) ───

export type AuthClaims = {
  sub: string
  exp?: number
  iat?: number
  role?: string
  email?: string
  aud?: string | string[]
}

export type AuthContext = {
  token: string
  claims: AuthClaims
  userId: string
}

export type AuthError = {
  ok: false
  status: number
  code: string
  message: string
}

export type AuthSuccess = {
  ok: true
  context: AuthContext
}

const decodeBase64Url = (input: string): string => {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/')
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  const base64 = padded + pad
  if (typeof atob === 'function') {
    try {
      return atob(base64)
    } catch {
      return ''
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const B: any = (globalThis as any).Buffer
  if (B && typeof B.from === 'function') {
    return B.from(base64, 'base64').toString('utf-8')
  }
  return ''
}

export const decodeJwt = (token: string): AuthClaims | null => {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const json = decodeBase64Url(parts[1])
    if (!json) return null
    const parsed = JSON.parse(json) as AuthClaims
    if (!parsed || typeof parsed !== 'object' || !parsed.sub) return null
    return parsed
  } catch {
    return null
  }
}

const extractBearerViaReadHeader = (req: RequestLike): string | null => {
  const header = readHeader(req, 'authorization')
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : null
}

export const requireAuth = (req: RequestLike): AuthSuccess | AuthError => {
  const token = extractBearerViaReadHeader(req)
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: 'unauthenticated',
      message: 'Missing Authorization: Bearer <token> header',
    }
  }

  const claims = decodeJwt(token)
  if (!claims) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_token',
      message: 'Token is not a decodable JWT',
    }
  }

  if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now()) {
    return {
      ok: false,
      status: 401,
      code: 'token_expired',
      message: 'Token is expired',
    }
  }

  return {
    ok: true,
    context: { token, claims, userId: claims.sub },
  }
}

/**
 * Convenience wrapper that returns just the user id (or null) for endpoints
 * that only need to key a row by user and don't want to dispatch on an
 * AuthError object. Used by push register/unregister and other scaffolding.
 */
export function getAuthenticatedUserId(req: RequestLike): string | null {
  const result = requireAuth(req)
  return result.ok ? result.context.userId : null
}

export type AuthenticatedRequestUser = {
  userId: string
  email?: string
  token: string
}

export async function authenticate(req: RequestLike): Promise<AuthenticatedRequestUser | null> {
  const result = requireAuth(req)
  if (!result.ok) return null
  return {
    userId: result.context.userId,
    email: result.context.claims.email,
    token: result.context.token,
  }
}

export async function getVenueStaffRole(
  userId: string,
  venueId: string,
  client?: SupabaseClient | null,
): Promise<VenueStaffRole | null> {
  const supabase = client ?? createAdminClient()
  if (!supabase) return null
  const { data, error } = await supabase
    .from('venue_staff')
    .select('role')
    .eq('user_id', userId)
    .eq('venue_id', venueId)
    .maybeSingle()
  if (error || !data) return null
  const role = (data as { role?: unknown }).role
  if (role === 'owner' || role === 'admin' || role === 'manager' || role === 'door') {
    return role
  }
  return null
}

export async function hasVenueStaffRole(
  userId: string,
  venueId: string,
  allowedRoles: readonly VenueStaffRole[],
  client?: SupabaseClient | null,
): Promise<boolean> {
  const role = await getVenueStaffRole(userId, venueId, client)
  return role !== null && allowedRoles.includes(role)
}

export async function isVenueStaff(
  userId: string,
  venueId: string,
  client?: SupabaseClient | null,
): Promise<boolean> {
  const role = await getVenueStaffRole(userId, venueId, client)
  return role !== null
}
