/**
 * Server-side venue claims. Submissions route through the rate-limited
 * `POST /api/venues/claims` endpoint; work-email confirmation uses single-use
 * tokens bound to the claimant's existing `auth.uid()` via `/api/venues/claim-verify`.
 * Inbox access uses verified rows here and/or `venue_staff` — not local KV.
 */

import { supabase } from '@/lib/supabase'
import { requireUserId } from '@/lib/auth/require-auth'
import type { ClaimStatus, VenueClaim } from '@/lib/venue-owner'
import { isValidWorkEmail } from '@/lib/claim-email-domain'

export interface VenueClaimRow {
  id: string
  venue_id: string
  user_id: string
  status: ClaimStatus
  evidence: string | null
  notes: string | null
  created_at: string
  updated_at: string
  reviewed_at: string | null
  work_email?: string | null
  work_email_confirmed_at?: string | null
}

export interface EmailVerificationDelivery {
  required: boolean
  sent: boolean
  expiresInMinutes: number
}

export interface SubmitVenueClaimResult {
  claim: VenueClaim
  emailVerification: EmailVerificationDelivery
}

export function rowToVenueClaim(row: VenueClaimRow): VenueClaim {
  return {
    id: row.id,
    venueId: row.venue_id,
    claimantUserId: row.user_id,
    businessName: (row.notes ?? row.evidence ?? '').trim() || 'Venue claim',
    businessEmail: row.work_email ?? '',
    verificationMethod: row.work_email ? 'email' : 'document',
    status: row.status,
    createdAt: row.created_at,
    verifiedAt: row.status === 'verified' ? row.reviewed_at ?? undefined : undefined,
    rejectedReason: row.status === 'rejected' ? row.notes ?? undefined : undefined,
    evidence: row.evidence ?? undefined,
    notes: row.notes ?? undefined,
    workEmailConfirmedAt: row.work_email_confirmed_at ?? undefined,
  }
}

export async function listMyVenueClaims(userId: string): Promise<VenueClaim[]> {
  if (!userId) return []
  const { data, error } = await supabase
    .from('venue_claims')
    .select('id, venue_id, user_id, status, evidence, notes, created_at, updated_at, reviewed_at, work_email, work_email_confirmed_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error || !data) return []
  return (data as VenueClaimRow[]).map(rowToVenueClaim)
}

export async function listVenueClaimsForVenue(venueId: string): Promise<VenueClaim[]> {
  if (!venueId) return []
  const { data, error } = await supabase
    .from('venue_claims')
    .select('id, venue_id, user_id, status, evidence, notes, created_at, updated_at, reviewed_at, work_email, work_email_confirmed_at')
    .eq('venue_id', venueId)
    .order('created_at', { ascending: false })
  if (error || !data) return []
  return (data as VenueClaimRow[]).map(rowToVenueClaim)
}

export interface SubmitVenueClaimInput {
  venueId: string
  evidence: string
  notes?: string
  workEmail?: string
  venue?: { website?: string | null; ownerEmailDomain?: string | null }
}

/** Public claimed-venue ids. Empty until the claim-badge view/column is applied. */
export async function listVerifiedClaimVenueIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from('venue_claim_badges')
    .select('venue_id')
  if (error || !data) return []
  return data
    .map((row) => (typeof row.venue_id === 'string' ? row.venue_id : ''))
    .filter(Boolean)
}

export function applyClaimVerifiedFlags<T extends { id: string; claimVerified?: boolean }>(
  venues: T[],
  claimedIds: Iterable<string>,
): T[] {
  const claimed = claimedIds instanceof Set ? claimedIds : new Set(claimedIds)
  if (claimed.size === 0) return venues
  return venues.map((venue) => (
    claimed.has(venue.id) ? { ...venue, claimVerified: true } : venue
  ))
}

export async function overlayClaimVerified<T extends { id: string; claimVerified?: boolean }>(
  venues: T[],
): Promise<T[]> {
  if (venues.length === 0) return venues
  try {
    return applyClaimVerifiedFlags(venues, await listVerifiedClaimVenueIds())
  } catch {
    return venues
  }
}

export async function tryVerifyVenueClaimByEmailDomain(claimId: string): Promise<VenueClaim | null> {
  const { data, error } = await supabase.rpc('try_verify_venue_claim_by_email_domain', {
    p_claim_id: claimId,
  })
  if (error || !data) return null
  return rowToVenueClaim(data as VenueClaimRow)
}

async function getBearerHeaders(action: string): Promise<HeadersInit> {
  await requireUserId({ action })
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) {
    throw new Error(`Sign in to ${action}`)
  }
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string }
    if (typeof body.error === 'string') return body.error
    if (body.error?.message) return body.error.message
  } catch {
    /* keep fallback */
  }
  return fallback
}

export async function submitVenueClaim(input: SubmitVenueClaimInput): Promise<SubmitVenueClaimResult> {
  const evidence = input.evidence.trim()
  if (evidence.length < 8) {
    throw new Error('Add a short note about how you are connected to this venue')
  }
  const workEmail = input.workEmail?.trim().toLowerCase() ?? ''
  if (workEmail && !isValidWorkEmail(workEmail)) {
    throw new Error('Enter a valid work email')
  }

  const headers = await getBearerHeaders('claim this venue')
  const res = await fetch('/api/venues/claims', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      venueId: input.venueId,
      evidence,
      notes: input.notes?.trim() || undefined,
      workEmail: workEmail || undefined,
    }),
  })

  if (!res.ok) {
    throw new Error(await readApiError(res, 'Failed to submit claim'))
  }

  const json = (await res.json()) as {
    data?: {
      claim?: VenueClaimRow
      emailVerification?: Partial<EmailVerificationDelivery>
    }
  }
  const row = json.data?.claim
  if (!row) {
    throw new Error('Failed to submit claim')
  }

  const ev = json.data?.emailVerification
  return {
    claim: rowToVenueClaim(row),
    emailVerification: {
      required: Boolean(ev?.required),
      sent: Boolean(ev?.sent),
      expiresInMinutes: typeof ev?.expiresInMinutes === 'number' ? ev.expiresInMinutes : 30,
    },
  }
}

export async function confirmVenueClaimEmailToken(token: string): Promise<VenueClaim> {
  const trimmed = token.trim()
  if (!trimmed) {
    throw new Error('Missing verification token')
  }
  const headers = await getBearerHeaders('confirm your work email')
  const res = await fetch('/api/venues/claim-verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'confirm', token: trimmed }),
  })
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Could not confirm work email'))
  }
  const json = (await res.json()) as { data?: { claim?: VenueClaimRow } }
  if (!json.data?.claim) {
    throw new Error('Could not confirm work email')
  }
  return rowToVenueClaim(json.data.claim)
}

export async function resendVenueClaimVerificationEmail(
  claimId: string,
): Promise<{ sent: boolean; expiresInMinutes: number }> {
  const headers = await getBearerHeaders('resend your verification email')
  const res = await fetch('/api/venues/claim-verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'resend', claimId }),
  })
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Could not resend verification email'))
  }
  const json = (await res.json()) as {
    data?: { sent?: boolean; expiresInMinutes?: number }
  }
  return {
    sent: Boolean(json.data?.sent),
    expiresInMinutes: typeof json.data?.expiresInMinutes === 'number' ? json.data.expiresInMinutes : 30,
  }
}
