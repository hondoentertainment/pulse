/**
 * Supabase-backed repository for creator economy and admin verification tables
 * defined in `supabase/migrations/20260417000009_creator_economy.sql`.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface CreatorProfileRow {
  user_id: string
  handle: string
  tier: 'creator' | 'verified' | 'elite'
  verified_at: string | null
  bio: string | null
  niche: string | null
  follower_count_cache: number
  total_earnings_cents: number
  payout_account_id: string | null
  created_at: string
  updated_at: string
}

export interface ReferralCodeRow {
  code: string
  creator_user_id: string
  venue_id: string | null
  discount_cents: number | null
  valid_from: string
  valid_to: string | null
  max_uses: number | null
  uses_count: number
  is_active: boolean
  created_at: string
}

export interface ReferralAttributionRow {
  id: string
  code: string
  referred_user_id: string
  attributed_ticket_id: string | null
  attributed_reservation_id: string | null
  commission_cents: number
  status: 'pending' | 'held' | 'paid' | 'voided'
  created_at: string
  resolved_at: string | null
}

export interface CreatorPayoutRow {
  id: string
  creator_user_id: string
  period_start: string
  period_end: string
  gross_cents: number
  platform_fee_cents: number
  tax_withheld_cents: number
  net_cents: number
  stripe_transfer_id: string | null
  status: 'pending' | 'paid' | 'failed'
  created_at: string
}

export interface VerificationRequestRow {
  id: string
  user_id: string
  submitted_social_links: unknown
  submitted_content_samples: unknown
  review_status: 'pending' | 'approved' | 'rejected'
  reviewed_by_user_id: string | null
  review_note: string | null
  created_at: string
  updated_at: string
}

export async function getCreatorProfile(
  client: SupabaseClient,
  userId: string,
): Promise<CreatorProfileRow | null> {
  const { data, error } = await client
    .from('creator_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw new Error(`Failed to fetch creator profile: ${error.message}`)
  return (data as CreatorProfileRow | null) ?? null
}

export async function ensureCreatorProfile(
  adminClient: SupabaseClient,
  input: {
    user_id: string
    handle: string
    bio: string | null
    niche: string | null
  },
): Promise<CreatorProfileRow> {
  const existing = await getCreatorProfile(adminClient, input.user_id)
  if (existing) return existing

  const { data, error } = await adminClient
    .from('creator_profiles')
    .insert({
      user_id: input.user_id,
      handle: input.handle,
      tier: 'creator',
      bio: input.bio,
      niche: input.niche,
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to create creator profile: ${error?.message ?? 'no row returned'}`)
  }
  return data as CreatorProfileRow
}

export async function updateCreatorProfile(
  client: SupabaseClient,
  userId: string,
  patch: Partial<
    Pick<
      CreatorProfileRow,
      'tier' | 'verified_at' | 'total_earnings_cents' | 'updated_at'
    >
  >,
): Promise<CreatorProfileRow | null> {
  const { data, error } = await client
    .from('creator_profiles')
    .update(patch)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle()

  if (error) throw new Error(`Failed to update creator profile: ${error.message}`)
  return (data as CreatorProfileRow | null) ?? null
}

export async function listReferralCodesForCreator(
  client: SupabaseClient,
  creatorUserId: string,
): Promise<ReferralCodeRow[]> {
  const { data, error } = await client
    .from('referral_codes')
    .select('*')
    .eq('creator_user_id', creatorUserId)
    .order('created_at', { ascending: false })

  if (error) throw new Error(`Failed to list referral codes: ${error.message}`)
  return (data ?? []) as ReferralCodeRow[]
}

export async function getReferralCode(
  client: SupabaseClient,
  code: string,
): Promise<ReferralCodeRow | null> {
  const { data, error } = await client
    .from('referral_codes')
    .select('*')
    .eq('code', code)
    .maybeSingle()

  if (error) throw new Error(`Failed to fetch referral code: ${error.message}`)
  return (data as ReferralCodeRow | null) ?? null
}

export async function getReferralCodesByCodes(
  client: SupabaseClient,
  codes: string[],
): Promise<ReferralCodeRow[]> {
  if (codes.length === 0) return []
  const { data, error } = await client
    .from('referral_codes')
    .select('*')
    .in('code', codes)

  if (error) throw new Error(`Failed to fetch referral codes: ${error.message}`)
  return (data ?? []) as ReferralCodeRow[]
}

export async function referralCodeExists(
  client: SupabaseClient,
  code: string,
): Promise<boolean> {
  const existing = await getReferralCode(client, code)
  return existing !== null
}

export async function insertReferralCode(
  adminClient: SupabaseClient,
  input: {
    code: string
    creator_user_id: string
    venue_id: string | null
    discount_cents: number | null
    valid_from: string
    valid_to: string | null
    max_uses: number | null
  },
): Promise<ReferralCodeRow> {
  const { data, error } = await adminClient
    .from('referral_codes')
    .insert({
      ...input,
      uses_count: 0,
      is_active: true,
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert referral code: ${error?.message ?? 'no row returned'}`)
  }
  return data as ReferralCodeRow
}

export async function deactivateReferralCode(
  adminClient: SupabaseClient,
  code: string,
): Promise<ReferralCodeRow> {
  const { data, error } = await adminClient
    .from('referral_codes')
    .update({ is_active: false })
    .eq('code', code)
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to deactivate referral code: ${error?.message ?? 'no row returned'}`)
  }
  return data as ReferralCodeRow
}

export async function incrementReferralCodeUses(
  adminClient: SupabaseClient,
  code: string,
  nextUsesCount: number,
): Promise<void> {
  const { error } = await adminClient
    .from('referral_codes')
    .update({ uses_count: nextUsesCount })
    .eq('code', code)

  if (error) throw new Error(`Failed to increment referral code uses: ${error.message}`)
}

export async function listAttributionsForCodes(
  client: SupabaseClient,
  codes: string[],
): Promise<ReferralAttributionRow[]> {
  if (codes.length === 0) return []
  const { data, error } = await client
    .from('referral_attributions')
    .select('*')
    .in('code', codes)

  if (error) throw new Error(`Failed to list referral attributions: ${error.message}`)
  return (data ?? []) as ReferralAttributionRow[]
}

export async function findPendingAttribution(
  adminClient: SupabaseClient,
  referredUserId: string,
  code: string,
): Promise<ReferralAttributionRow | null> {
  const { data, error } = await adminClient
    .from('referral_attributions')
    .select('*')
    .eq('referred_user_id', referredUserId)
    .eq('code', code)
    .eq('status', 'pending')
    .maybeSingle()

  if (error) throw new Error(`Failed to check pending attribution: ${error.message}`)
  return (data as ReferralAttributionRow | null) ?? null
}

export async function listPendingAttributionsForUser(
  adminClient: SupabaseClient,
  referredUserId: string,
): Promise<ReferralAttributionRow[]> {
  const { data, error } = await adminClient
    .from('referral_attributions')
    .select('*')
    .eq('referred_user_id', referredUserId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (error) throw new Error(`Failed to list pending attributions: ${error.message}`)
  return (data ?? []) as ReferralAttributionRow[]
}

export async function listHeldAttributions(
  adminClient: SupabaseClient,
): Promise<ReferralAttributionRow[]> {
  const { data, error } = await adminClient
    .from('referral_attributions')
    .select('*')
    .eq('status', 'held')

  if (error) throw new Error(`Failed to list held attributions: ${error.message}`)
  return (data ?? []) as ReferralAttributionRow[]
}

export async function insertReferralAttribution(
  adminClient: SupabaseClient,
  input: {
    code: string
    referred_user_id: string
  },
): Promise<ReferralAttributionRow> {
  const { data, error } = await adminClient
    .from('referral_attributions')
    .insert({
      code: input.code,
      referred_user_id: input.referred_user_id,
      attributed_ticket_id: null,
      attributed_reservation_id: null,
      commission_cents: 0,
      status: 'pending',
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert referral attribution: ${error?.message ?? 'no row returned'}`)
  }
  return data as ReferralAttributionRow
}

export async function updateReferralAttribution(
  adminClient: SupabaseClient,
  id: string,
  patch: Partial<
    Pick<
      ReferralAttributionRow,
      'attributed_ticket_id' | 'attributed_reservation_id' | 'commission_cents' | 'status' | 'resolved_at'
    >
  >,
): Promise<ReferralAttributionRow> {
  const { data, error } = await adminClient
    .from('referral_attributions')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to update referral attribution: ${error?.message ?? 'no row returned'}`)
  }
  return data as ReferralAttributionRow
}

export async function insertCreatorPayout(
  adminClient: SupabaseClient,
  input: Omit<CreatorPayoutRow, 'id' | 'created_at'>,
): Promise<CreatorPayoutRow> {
  const { data, error } = await adminClient
    .from('creator_payouts')
    .insert(input)
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert creator payout: ${error?.message ?? 'no row returned'}`)
  }
  return data as CreatorPayoutRow
}

export async function insertVerificationRequest(
  client: SupabaseClient,
  input: {
    user_id: string
    submitted_social_links: string[]
    submitted_content_samples: string[]
  },
): Promise<VerificationRequestRow> {
  const { data, error } = await client
    .from('creator_verification_requests')
    .insert({
      user_id: input.user_id,
      submitted_social_links: input.submitted_social_links,
      submitted_content_samples: input.submitted_content_samples,
      review_status: 'pending',
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to insert verification request: ${error?.message ?? 'no row returned'}`)
  }
  return data as VerificationRequestRow
}

export async function getVerificationRequest(
  client: SupabaseClient,
  id: string,
): Promise<VerificationRequestRow | null> {
  const { data, error } = await client
    .from('creator_verification_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw new Error(`Failed to fetch verification request: ${error.message}`)
  return (data as VerificationRequestRow | null) ?? null
}

export async function updateVerificationRequest(
  client: SupabaseClient,
  id: string,
  patch: Partial<
    Pick<
      VerificationRequestRow,
      'review_status' | 'reviewed_by_user_id' | 'review_note' | 'updated_at'
    >
  >,
): Promise<VerificationRequestRow> {
  const { data, error } = await client
    .from('creator_verification_requests')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to update verification request: ${error?.message ?? 'no row returned'}`)
  }
  return data as VerificationRequestRow
}
