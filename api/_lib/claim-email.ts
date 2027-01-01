/**
 * Work-email verification token & delivery helpers for venue claims.
 *
 * Raw tokens are generated with 256 bits of CSPRNG entropy and NEVER stored
 * in the database — only their SHA-256 hex digest is persisted in
 * `venue_claim_verification_tokens`.
 */

import { createHash, randomBytes } from 'node:crypto'
import type { RequestLike } from './http.js'

export const CLAIM_TOKEN_TTL_MINUTES = 30

export function generateVerificationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString('base64url')
  const tokenHash = hashVerificationToken(rawToken)
  return { rawToken, tokenHash }
}

export function hashVerificationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim()).digest('hex')
}

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length < 6 || trimmed.length > 254) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
}

export function normalizeOwnerDomain(raw: string | null | undefined): string | null {
  if (!raw) return null
  let value = raw.trim().toLowerCase()
  if (!value) return null
  value = value.replace(/^mailto:/, '')
  if (value.includes('@')) {
    value = value.slice(value.lastIndexOf('@') + 1)
  }
  value = value.replace(/^https?:\/\//, '').replace(/^www\./, '')
  value = value.split('/')[0]?.split(':')[0]?.split('?')[0] ?? ''
  if (!value || !value.includes('.')) return null
  return value
}

export function matchWorkEmailDomain(
  workEmail: string | null | undefined,
  venue: { owner_email_domain?: string | null; website?: string | null },
): { matches: boolean; matchedDomain: string | null } {
  const emailDomain = normalizeOwnerDomain(workEmail)
  if (!emailDomain) return { matches: false, matchedDomain: null }

  const candidates: string[] = []
  const ownerDomain = normalizeOwnerDomain(venue.owner_email_domain)
  if (ownerDomain) candidates.push(ownerDomain)
  const websiteDomain = normalizeOwnerDomain(venue.website)
  if (websiteDomain && !candidates.includes(websiteDomain)) candidates.push(websiteDomain)

  if (candidates.includes(emailDomain)) {
    return { matches: true, matchedDomain: emailDomain }
  }
  return { matches: false, matchedDomain: null }
}

export function resolveAppOrigin(req: RequestLike): string {
  const env = process.env
  const configured = env.APP_ORIGIN || env.PUBLIC_APP_URL || env.VITE_APP_URL
  if (configured) return configured.replace(/\/+$/, '')

  const headers = req.headers ?? {}
  const origin = headers['origin'] ?? headers['Origin']
  if (typeof origin === 'string' && /^https?:\/\//i.test(origin)) {
    return origin.replace(/\/+$/, '')
  }
  const proto = headers['x-forwarded-proto'] ?? headers['X-Forwarded-Proto'] ?? 'https'
  const host = headers['x-forwarded-host'] ?? headers['X-Forwarded-Host'] ?? headers['host'] ?? headers['Host']
  const hostStr = Array.isArray(host) ? host[0] : host
  const protoStr = Array.isArray(proto) ? proto[0] : proto
  if (hostStr) {
    return `${protoStr}://${hostStr}`.replace(/\/+$/, '')
  }
  return 'https://pulse.app'
}

export function buildClaimVerificationUrl(origin: string, venueId: string, rawToken: string): string {
  const base = origin.replace(/\/+$/, '')
  return `${base}/venue/${encodeURIComponent(venueId)}/inbox?claimToken=${encodeURIComponent(rawToken)}`
}

export interface SendClaimVerificationEmailResult {
  sent: boolean
  delivery: 'resend' | 'unconfigured'
}

export async function sendClaimVerificationEmail(input: {
  to: string
  verifyUrl: string
  venueName?: string | null
  expiresInMinutes?: number
}): Promise<SendClaimVerificationEmailResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    return { sent: false, delivery: 'unconfigured' }
  }

  const from = process.env.CLAIM_EMAIL_FROM || process.env.RESEND_FROM_EMAIL || 'Pulse <no-reply@pulse.app>'
  const venueLabel = input.venueName?.trim() || 'your venue'
  const ttl = input.expiresInMinutes ?? CLAIM_TOKEN_TTL_MINUTES
  const subject = `Confirm your work email to claim ${venueLabel} on Pulse`
  const text = [
    `Confirm your work email to verify your venue claim for ${venueLabel} on Pulse.`,
    '',
    `Open this single-use link while signed in to your Pulse account (expires in ${ttl} minutes):`,
    input.verifyUrl,
    '',
    'This link keeps you signed in to your existing Pulse account and will not switch accounts.',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n')

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject,
        text,
      }),
    })
    return { sent: response.ok, delivery: 'resend' }
  } catch {
    return { sent: false, delivery: 'resend' }
  }
}
