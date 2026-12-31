import { describe, expect, it } from 'vitest'
import {
  buildOwnerWeeklyNote,
  canSendOwnerWeekly,
  isOwnerWeeklySendHour,
  isSundayInMarket,
  isSundayInSeattle,
  ownerWeeklyNoopReason,
  shouldShowOwnerWeekly,
} from '../owner-weekly'
import type { Pulse } from '../types'

const pulse: Pulse = {
  id: 'p1',
  userId: 'u',
  venueId: 'neumos',
  photos: [],
  energyRating: 'buzzing',
  createdAt: '2026-09-10T04:00:00.000Z',
  expiresAt: '2026-09-10T05:30:00.000Z',
  reactions: { fire: [], eyes: [], skull: [], lightning: [] },
  views: 0,
}

describe('owner weekly', () => {
  it('is verified-only, Sunday, and no-ops without CRON_SECRET', () => {
    expect(ownerWeeklyNoopReason({})).toBe('missing_secret')
    expect(ownerWeeklyNoopReason({ CRON_SECRET: 'x' })).toBeNull()
    expect(canSendOwnerWeekly({
      userId: 'owner',
      venueId: 'neumos',
      claims: [{
        id: 'c1',
        venueId: 'neumos',
        claimantUserId: 'owner',
        businessName: 'Neumos',
        businessEmail: 'x@neumos.com',
        verificationMethod: 'email',
        status: 'pending',
        createdAt: '2026-01-01',
      }],
    })).toBe(false)
    const sunday = new Date('2026-09-13T20:00:00.000Z')
    expect(isSundayInSeattle(sunday)).toBe(true)
    expect(shouldShowOwnerWeekly({ now: sunday, verified: true })).toBe(true)
    expect(shouldShowOwnerWeekly({ now: sunday, verified: false })).toBe(false)
    const note = buildOwnerWeeklyNote({
      venueId: 'neumos',
      venueName: 'Neumos',
      pulses: [pulse],
      hereNowCount: 2,
      now: new Date('2026-09-13T20:00:00.000Z'),
    })
    expect(note.body).toContain('1 pulses')
    expect(note.body).toContain('2 here-now')
  })

  it('triggers Sunday 10 AM owner notes only at 10 AM in each venue market timezone', () => {
    // Sunday 2026-07-12:
    // 14:00Z = 10:00 AM EDT (Miami / New York), 9:00 AM CDT (Chicago), 8:00 AM MDT (Denver), 7:00 AM PDT (Seattle)
    const miamiTenAm = new Date('2026-07-12T14:00:00.000Z')
    expect(isSundayInMarket(miamiTenAm, 'America/New_York')).toBe(true)
    expect(isOwnerWeeklySendHour(miamiTenAm, 'America/New_York')).toBe(true)
    expect(isOwnerWeeklySendHour(miamiTenAm, 'America/Chicago')).toBe(false)
    expect(isOwnerWeeklySendHour(miamiTenAm, 'America/Denver')).toBe(false)
    expect(isOwnerWeeklySendHour(miamiTenAm, 'America/Los_Angeles')).toBe(false)

    // Next hour (15:00Z = 11:00 AM EDT, 10:00 AM CDT): Miami does NOT send again; Chicago sends
    const chicagoTenAm = new Date('2026-07-12T15:00:00.000Z')
    expect(isOwnerWeeklySendHour(chicagoTenAm, 'America/New_York')).toBe(false)
    expect(isOwnerWeeklySendHour(chicagoTenAm, 'America/Chicago')).toBe(true)

    // 17:00Z = 10:00 AM PDT (Seattle) and 10:00 AM MST (Phoenix, no DST)
    const pacificTenAm = new Date('2026-07-12T17:00:00.000Z')
    expect(isOwnerWeeklySendHour(pacificTenAm, 'America/Los_Angeles')).toBe(true)
    expect(isOwnerWeeklySendHour(pacificTenAm, 'America/Phoenix')).toBe(true)
    expect(isOwnerWeeklySendHour(pacificTenAm, 'America/Denver')).toBe(false)
  })
})
