import { describe, expect, it, vi } from 'vitest'
import {
  PENDING_REFERRAL_STORAGE_KEY,
  attributePendingReferralOnAuth,
  clearPendingReferral,
  persistPendingReferral,
  readPendingReferral,
  sanitizeReferralCode,
} from '../referral-attribution'

function memoryStore(): Storage {
  const data: Record<string, string> = {}
  return {
    get length() { return Object.keys(data).length },
    clear() { for (const key of Object.keys(data)) delete data[key] },
    getItem(key) { return data[key] ?? null },
    key(index) { return Object.keys(data)[index] ?? null },
    removeItem(key) { delete data[key] },
    setItem(key, value) { data[key] = value },
  }
}

describe('referral attribution persistence', () => {
  it('sanitizes referral codes and rejects unsafe values', () => {
    expect(sanitizeReferralCode('ABC123')).toBe('ABC123')
    expect(sanitizeReferralCode('crew_42-xy')).toBe('crew_42-xy')
    expect(sanitizeReferralCode('ab')).toBeNull()
    expect(sanitizeReferralCode('bad code!')).toBeNull()
    expect(sanitizeReferralCode('user@example.com')).toBeNull()
  })

  it('persists referral code and non-PII UTM metadata without storing PII', () => {
    const store = memoryStore()
    const saved = persistPendingReferral({
      code: 'INV999',
      source: 'invite',
      search: '?utm_source=ig&utm_campaign=launch&email=hidden@example.com',
      now: new Date('2026-12-31T20:00:00.000Z'),
    }, store)

    expect(saved).toMatchObject({
      code: 'INV999',
      source: 'invite',
      utmSource: 'ig',
      utmCampaign: 'launch',
    })
    const raw = store.getItem(PENDING_REFERRAL_STORAGE_KEY) ?? ''
    expect(raw).not.toContain('hidden@example.com')

    const read = readPendingReferral(store, Date.parse('2026-12-31T21:00:00.000Z'))
    expect(read?.code).toBe('INV999')
    expect(read?.utmSource).toBe('ig')
  })

  it('attributes once on auth hydration and clears pending storage', () => {
    const store = memoryStore()
    persistPendingReferral({ code: 'FRND42', source: 'invite' }, store)

    const attributed = attributePendingReferralOnAuth(store)
    expect(attributed?.code).toBe('FRND42')
    expect(readPendingReferral(store)).toBeNull()
    expect(attributePendingReferralOnAuth(store)).toBeNull()
  })

  it('expires stale referrals and supports explicit clearing', () => {
    const store = memoryStore()
    persistPendingReferral({
      code: 'OLD123',
      now: new Date('2026-01-01T00:00:00.000Z'),
    }, store)
    expect(readPendingReferral(store, Date.parse('2026-01-15T00:00:00.000Z'))).toBeNull()

    persistPendingReferral({ code: 'CLR123' }, store)
    clearPendingReferral(store)
    expect(readPendingReferral(store)).toBeNull()
    vi.restoreAllMocks()
  })
})
