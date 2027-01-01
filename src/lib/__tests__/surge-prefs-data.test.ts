import { beforeEach, describe, expect, it, vi } from 'vitest'

const fromMock = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: { from: (table: string) => fromMock(table) },
}))

vi.mock('@/lib/auth/require-auth', () => ({
  requireUserId: async () => 'user-1',
}))

import {
  fetchQuietHoursFromServer,
  fetchVenueSurgeMutedFromServer,
  saveQuietHoursOnServer,
} from '../data/surge-prefs'

describe('data/surge-prefs', () => {
  beforeEach(() => {
    fromMock.mockReset()
  })

  it('saveQuietHoursOnServer writes quiet_hours_start, quiet_hours_end, and timezone', async () => {
    const updatePayload = vi.fn()
    fromMock.mockImplementation(() => {
      const chain = {
        update: (payload: Record<string, unknown>) => {
          updatePayload(payload)
          return chain
        },
        eq: () => chain,
        select: async () => ({ data: [{ id: 'tok-1' }], error: null }),
      }
      return chain
    })

    const ok = await saveQuietHoursOnServer({ start: 22, end: 7 }, 'America/New_York')
    expect(ok).toBe(true)
    expect(fromMock).toHaveBeenCalledWith('push_tokens')
    expect(updatePayload).toHaveBeenCalledWith({
      quiet_hours_start: 22,
      quiet_hours_end: 7,
      timezone: 'America/New_York',
    })
  })

  it('fetchQuietHoursFromServer hydrates quiet hours and timezone from push_tokens', async () => {
    fromMock.mockImplementation(() => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data: { quiet_hours_start: 23, quiet_hours_end: 8, timezone: 'America/Chicago' },
          error: null,
        }),
      }
      return chain
    })

    const result = await fetchQuietHoursFromServer()
    expect(result).toEqual({
      start: 23,
      end: 8,
      timezone: 'America/Chicago',
    })
  })

  it('fetchVenueSurgeMutedFromServer hydrates surge_muted from follows', async () => {
    fromMock.mockImplementation(() => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({
          data: { surge_muted: true },
          error: null,
        }),
      }
      return chain
    })

    expect(await fetchVenueSurgeMutedFromServer('venue-1')).toBe(true)
  })
})
