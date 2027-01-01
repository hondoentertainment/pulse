import { describe, expect, it } from 'vitest'
import { isCronAuthorized, timingSafeEqualString } from '../cron-auth'
import type { RequestLike } from '../http'

describe('timingSafeEqualString', () => {
  it('returns true for identical strings and false for mismatched strings', () => {
    expect(timingSafeEqualString('secret-123', 'secret-123')).toBe(true)
    expect(timingSafeEqualString('secret-123', 'secret-124')).toBe(false)
    expect(timingSafeEqualString('short', 'a-much-longer-secret')).toBe(false)
    expect(timingSafeEqualString('', 'non-empty')).toBe(false)
  })
})

describe('isCronAuthorized', () => {
  it('fails closed when CRON_SECRET is unset, empty, or whitespace-only', () => {
    const req: RequestLike = {
      method: 'GET',
      headers: { authorization: 'Bearer anything', 'x-cron-secret': 'anything' },
    }
    expect(isCronAuthorized(req, {})).toBe(false)
    expect(isCronAuthorized(req, { CRON_SECRET: '' })).toBe(false)
    expect(isCronAuthorized(req, { CRON_SECRET: '   ' })).toBe(false)
  })

  it('authorizes matching Authorization: Bearer header (case-insensitive header name)', () => {
    expect(
      isCronAuthorized(
        { headers: { authorization: 'Bearer top-secret' } },
        { CRON_SECRET: 'top-secret' },
      ),
    ).toBe(true)
    expect(
      isCronAuthorized(
        { headers: { Authorization: 'Bearer top-secret' } },
        { CRON_SECRET: '  top-secret  ' },
      ),
    ).toBe(true)
    expect(
      isCronAuthorized(
        { headers: { authorization: ['Bearer top-secret'] } },
        { CRON_SECRET: 'top-secret' },
      ),
    ).toBe(true)
  })

  it('authorizes matching x-cron-secret header', () => {
    expect(
      isCronAuthorized(
        { headers: { 'x-cron-secret': 'top-secret' } },
        { CRON_SECRET: 'top-secret' },
      ),
    ).toBe(true)
    expect(
      isCronAuthorized(
        { headers: { 'X-Cron-Secret': 'top-secret' } },
        { CRON_SECRET: 'top-secret' },
      ),
    ).toBe(true)
  })

  it('rejects wrong secrets, missing headers, and query-string ?secret=', () => {
    const env = { CRON_SECRET: 'top-secret' }
    expect(isCronAuthorized({ headers: {} }, env)).toBe(false)
    expect(isCronAuthorized({ headers: { authorization: 'Bearer wrong' } }, env)).toBe(false)
    expect(isCronAuthorized({ headers: { authorization: 'top-secret' } }, env)).toBe(false)
    expect(isCronAuthorized({ headers: { 'x-cron-secret': 'wrong' } }, env)).toBe(false)
    expect(isCronAuthorized({ query: { secret: 'top-secret' } }, env)).toBe(false)
  })
})
