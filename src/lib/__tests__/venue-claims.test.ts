import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'user-jwt-token', user: { id: 'owner-1' } } },
      }),
    },
  },
}))

vi.mock('@/lib/auth/require-auth', () => ({
  requireUserId: async () => 'owner-1',
}))

import { canAccessVenueInbox } from '../live-reviews'
import {
  applyClaimVerifiedFlags,
  confirmVenueClaimEmailToken,
  resendVenueClaimVerificationEmail,
  rowToVenueClaim,
  submitVenueClaim,
  type VenueClaimRow,
} from '../data/venue-claims'

function makeRow(overrides: Partial<VenueClaimRow> = {}): VenueClaimRow {
  return {
    id: 'claim-1',
    venue_id: 'venue-1',
    user_id: 'owner-1',
    status: 'pending',
    evidence: 'I manage the door',
    notes: 'The Showbox',
    created_at: '2026-09-10T00:00:00.000Z',
    updated_at: '2026-09-10T00:00:00.000Z',
    reviewed_at: null,
    ...overrides,
  }
}

describe('rowToVenueClaim', () => {
  it('maps a pending server row', () => {
    const claim = rowToVenueClaim(makeRow())
    expect(claim.venueId).toBe('venue-1')
    expect(claim.claimantUserId).toBe('owner-1')
    expect(claim.status).toBe('pending')
    expect(claim.evidence).toBe('I manage the door')
    expect(claim.verifiedAt).toBeUndefined()
  })

  it('maps verified / rejected timestamps and notes', () => {
    const verified = rowToVenueClaim(makeRow({
      status: 'verified',
      reviewed_at: '2026-09-10T12:00:00.000Z',
      work_email: 'gm@showboxpresents.com',
      work_email_confirmed_at: '2026-09-10T11:59:00.000Z',
    }))
    expect(verified.verifiedAt).toBe('2026-09-10T12:00:00.000Z')
    expect(verified.workEmailConfirmedAt).toBe('2026-09-10T11:59:00.000Z')

    const rejected = rowToVenueClaim(makeRow({
      status: 'rejected',
      notes: 'Could not confirm ownership',
      reviewed_at: '2026-09-10T12:00:00.000Z',
    }))
    expect(rejected.rejectedReason).toBe('Could not confirm ownership')
  })
})

describe('claims access', () => {
  it('denies pending claims and allows verified or staff', () => {
    const pending = rowToVenueClaim(makeRow())
    const verified = rowToVenueClaim(makeRow({ status: 'verified' }))
    expect(canAccessVenueInbox({
      userId: 'owner-1',
      venueId: 'venue-1',
      claims: [pending],
    })).toBe(false)
    expect(canAccessVenueInbox({
      userId: 'owner-1',
      venueId: 'venue-1',
      claims: [verified],
    })).toBe(true)
    expect(canAccessVenueInbox({
      userId: 'staff-1',
      venueId: 'venue-1',
      staffRoles: [{ venueId: 'venue-1', userId: 'staff-1' }],
    })).toBe(true)
  })
})

describe('applyClaimVerifiedFlags', () => {
  it('marks only verified claim venue ids', () => {
    const venues = [
      { id: 'neumos', claimVerified: false },
      { id: 'barrio' },
    ]
    expect(applyClaimVerifiedFlags(venues, ['neumos'])).toEqual([
      { id: 'neumos', claimVerified: true },
      { id: 'barrio' },
    ])
  })
})

describe('API-routed claim submission and token verification', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('routes submitVenueClaim through POST /api/venues/claims with Bearer auth', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          claim: makeRow({ work_email: 'gm@neumos.com' }),
          emailVerification: { required: true, sent: true, expiresInMinutes: 30 },
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await submitVenueClaim({
      venueId: 'venue-1',
      evidence: 'I am the general manager at Neumos',
      workEmail: 'gm@neumos.com',
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/venues/claims',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer user-jwt-token',
        }),
      }),
    )
    expect(result.claim.businessEmail).toBe('gm@neumos.com')
    expect(result.emailVerification).toEqual({
      required: true,
      sent: true,
      expiresInMinutes: 30,
    })
  })

  it('confirms a single-use token via POST /api/venues/claim-verify', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          claim: makeRow({
            status: 'verified',
            work_email: 'gm@neumos.com',
            work_email_confirmed_at: '2026-09-10T12:00:00.000Z',
            reviewed_at: '2026-09-10T12:00:00.000Z',
          }),
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const claim = await confirmVenueClaimEmailToken('raw-token-abc123')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/venues/claim-verify',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'confirm', token: 'raw-token-abc123' }),
      }),
    )
    expect(claim.status).toBe('verified')
  })

  it('resends a verification link via POST /api/venues/claim-verify', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: { sent: true, expiresInMinutes: 30 },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await resendVenueClaimVerificationEmail('claim-1')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/venues/claim-verify',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'resend', claimId: 'claim-1' }),
      }),
    )
    expect(res).toEqual({ sent: true, expiresInMinutes: 30 })
  })
})
