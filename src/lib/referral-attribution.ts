/**
 * PII-free friend referral attribution persistence.
 *
 * Stores only the sanitized referral code, source, timestamp, and optional
 * non-PII UTM campaign metadata in localStorage so friend referrals survive
 * across /invite/:code -> /auth -> post-auth hydration.
 */

import { extractAttributionParams, type AttributionSearchInput } from './auth-return-intent'
import { track } from './observability/analytics'

export const PENDING_REFERRAL_STORAGE_KEY = 'pulse_pending_referral_v1'
export const PENDING_REFERRAL_TTL_MS = 7 * 24 * 60 * 60 * 1000

export interface PendingReferral {
  code: string
  source: 'invite' | 'share'
  capturedAt: string
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
}

export function sanitizeReferralCode(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length < 3 || trimmed.length > 64) return null
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null
  return trimmed
}

export function persistPendingReferral(
  input: {
    code: string | null | undefined
    source?: 'invite' | 'share'
    search?: AttributionSearchInput
    now?: Date
  },
  store: Pick<Storage, 'setItem'> | null = typeof window === 'undefined' ? null : window.localStorage,
): PendingReferral | null {
  const code = sanitizeReferralCode(input.code)
  if (!code) return null

  const utm = extractAttributionParams(input.search, { includeFrom: false })
  const record: PendingReferral = {
    code,
    source: input.source ?? 'invite',
    capturedAt: (input.now ?? new Date()).toISOString(),
    ...(utm.get('utm_source') ? { utmSource: utm.get('utm_source')! } : {}),
    ...(utm.get('utm_medium') ? { utmMedium: utm.get('utm_medium')! } : {}),
    ...(utm.get('utm_campaign') ? { utmCampaign: utm.get('utm_campaign')! } : {}),
  }

  try {
    store?.setItem(PENDING_REFERRAL_STORAGE_KEY, JSON.stringify(record))
  } catch {
    /* quota / private browsing */
  }
  return record
}

export function readPendingReferral(
  store: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof window === 'undefined' ? null : window.localStorage,
  nowMs: number = Date.now(),
): PendingReferral | null {
  try {
    const raw = store?.getItem(PENDING_REFERRAL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingReferral>
    const code = sanitizeReferralCode(parsed.code)
    if (!code) return null
    const capturedAtMs = typeof parsed.capturedAt === 'string' ? Date.parse(parsed.capturedAt) : NaN
    if (!Number.isFinite(capturedAtMs) || nowMs - capturedAtMs > PENDING_REFERRAL_TTL_MS) {
      store?.removeItem(PENDING_REFERRAL_STORAGE_KEY)
      return null
    }
    return {
      code,
      source: parsed.source === 'share' ? 'share' : 'invite',
      capturedAt: parsed.capturedAt!,
      ...(typeof parsed.utmSource === 'string' && parsed.utmSource ? { utmSource: parsed.utmSource } : {}),
      ...(typeof parsed.utmMedium === 'string' && parsed.utmMedium ? { utmMedium: parsed.utmMedium } : {}),
      ...(typeof parsed.utmCampaign === 'string' && parsed.utmCampaign ? { utmCampaign: parsed.utmCampaign } : {}),
    }
  } catch {
    return null
  }
}

export function clearPendingReferral(
  store: Pick<Storage, 'removeItem'> | null = typeof window === 'undefined' ? null : window.localStorage,
): void {
  try {
    store?.removeItem(PENDING_REFERRAL_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * Consume and attribute any pending referral once a real user session hydrates.
 * Emits a PII-free analytics event and clears storage so it is attributed once.
 */
export function attributePendingReferralOnAuth(
  store: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof window === 'undefined' ? null : window.localStorage,
): PendingReferral | null {
  const pending = readPendingReferral(store)
  if (!pending) return null
  clearPendingReferral(store)
  track('referral_attributed', {
    referralCode: pending.code,
    source: pending.source,
    ...(pending.utmSource ? { utmSource: pending.utmSource } : {}),
    ...(pending.utmMedium ? { utmMedium: pending.utmMedium } : {}),
    ...(pending.utmCampaign ? { utmCampaign: pending.utmCampaign } : {}),
  })
  return pending
}
