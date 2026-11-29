import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()

vi.mock('../supabase-server.js', () => ({
  createUserClient: () => ({ rpc }),
}))

import { assertWriteRateLimit, consume } from '../rate-limit.js'

describe('assertWriteRateLimit', () => {
  beforeEach(() => {
    rpc.mockReset()
  })

  it('returns the remaining count from assert_api_rate_limit', async () => {
    rpc.mockResolvedValue({ data: 4, error: null })
    const result = await assertWriteRateLimit('jwt', 'pulse_create', 5, 600_000)
    expect(rpc).toHaveBeenCalledWith('assert_api_rate_limit', {
      p_bucket: 'pulse_create',
      p_limit: 5,
      p_window_seconds: 600,
    })
    expect(result.allowed).toBe(true)
    expect(result.remaining).toBe(4)
  })

  it('fails closed when the database raises rate_limited', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'rate_limited' } })
    const result = await consume('jwt', 'venue_claim')
    expect(result.allowed).toBe(false)
    expect(result.remaining).toBe(0)
    expect(result.retryAfterMs).toBe(3_600_000)
  })

  it('fails closed without a bearer token', async () => {
    const result = await assertWriteRateLimit('', 'moderation_check', 60, 60_000)
    expect(result.allowed).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
})
