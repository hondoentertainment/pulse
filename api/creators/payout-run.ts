/**
 * POST /api/creators/payout-run  (admin-only)
 *
 * Rolls all 'held' attributions into creator_payouts rows (one per creator),
 * optionally triggers a Stripe Connect transfer, and flips the attributions
 * to 'paid'.
 *
 * Query params:
 *   ?dry_run=1  — preview, no DB writes, no Stripe calls.
 *
 * Body (optional):
 *   { period_start?: string, period_end?: string }
 *
 * The actual Stripe Connect transfer is delegated to api/_lib/stripe.ts
 * (shared with venue payouts).  If that helper is unavailable at runtime we
 * leave `stripe_transfer_id=null` and the row at status='pending' so ops
 * can retry.
 */
import {
  RequestLike,
  ResponseLike,
  setCors,
  requireAdmin,
  jsonError,
} from './_shared.js'
import {
  getCreatorProfile,
  getReferralCodesByCodes,
  insertCreatorPayout,
  listHeldAttributions,
  updateReferralAttribution,
  type CreatorPayoutRow,
  type ReferralAttributionRow,
} from './_store.js'
import {
  createAdminClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

const MIN_PAYOUT_CENTS = 2500 // $25

type MaybeStripe = {
  createConnectTransfer?: (args: {
    amountCents: number
    destinationAccountId: string
    metadata?: Record<string, string>
  }) => Promise<{ id: string }>
}

async function loadStripeHelper(): Promise<MaybeStripe> {
  try {
    // Dynamic import so tests / environments without the helper still work.
    const mod = (await import('../_lib/stripe.js')) as MaybeStripe
    return mod
  } catch {
    return {}
  }
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed')

  const admin = requireAdmin(req, res)
  if (!admin) return

  const adminClient = createAdminClient()
  if (!getConfiguredSupabaseConfig() || !adminClient) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  const dryRun =
    req.query?.dry_run === '1' || req.query?.dry_run === 'true'

  try {
    const heldAttributions = await listHeldAttributions(adminClient)
    const uniqueCodes = Array.from(new Set(heldAttributions.map((a) => a.code)))
    const codeRows = await getReferralCodesByCodes(adminClient, uniqueCodes)
    const codeByValue = new Map(codeRows.map((c) => [c.code, c]))

    const heldByCreator = new Map<string, ReferralAttributionRow[]>()
    for (const attr of heldAttributions) {
      const code = codeByValue.get(attr.code)
      if (!code) continue
      const arr = heldByCreator.get(code.creator_user_id) ?? []
      arr.push(attr)
      heldByCreator.set(code.creator_user_id, arr)
    }

    const periodStart =
      req.body && typeof (req.body as { period_start?: string }).period_start === 'string'
        ? (req.body as { period_start: string }).period_start
        : new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()
    const periodEnd =
      req.body && typeof (req.body as { period_end?: string }).period_end === 'string'
        ? (req.body as { period_end: string }).period_end
        : new Date().toISOString()

    const stripe = dryRun ? {} : await loadStripeHelper()
    const payouts: CreatorPayoutRow[] = []

    for (const [creatorUserId, attrs] of heldByCreator.entries()) {
      const gross = attrs.reduce((s, a) => s + a.commission_cents, 0)
      if (gross < MIN_PAYOUT_CENTS) continue

      const platformFee = 0
      const taxWithheld = 0
      const net = gross - platformFee - taxWithheld

      if (dryRun) {
        payouts.push({
          id: `dry_run_${creatorUserId}`,
          creator_user_id: creatorUserId,
          period_start: periodStart,
          period_end: periodEnd,
          gross_cents: gross,
          platform_fee_cents: platformFee,
          tax_withheld_cents: taxWithheld,
          net_cents: net,
          stripe_transfer_id: null,
          status: 'pending',
          created_at: new Date().toISOString(),
        })
        continue
      }

      let stripeTransferId: string | null = null
      let status: CreatorPayoutRow['status'] = 'pending'

      const profile = await getCreatorProfile(adminClient, creatorUserId)
      if (profile?.payout_account_id && stripe.createConnectTransfer) {
        try {
          const transfer = await stripe.createConnectTransfer({
            amountCents: net,
            destinationAccountId: profile.payout_account_id,
            metadata: { creator_user_id: creatorUserId },
          })
          stripeTransferId = transfer.id
          status = 'paid'
        } catch {
          status = 'failed'
        }
      }

      const persisted = await insertCreatorPayout(adminClient, {
        creator_user_id: creatorUserId,
        period_start: periodStart,
        period_end: periodEnd,
        gross_cents: gross,
        platform_fee_cents: platformFee,
        tax_withheld_cents: taxWithheld,
        net_cents: net,
        stripe_transfer_id: stripeTransferId,
        status,
      })

      if (status === 'paid') {
        const resolvedAt = new Date().toISOString()
        await Promise.all(
          attrs.map((a) =>
            updateReferralAttribution(adminClient, a.id, {
              status: 'paid',
              resolved_at: resolvedAt,
            }),
          ),
        )
      }

      payouts.push(persisted)
    }

    res.status(200).json({ data: { dry_run: dryRun, payouts } })
  } catch (err) {
    jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to run creator payouts',
    )
  }
}
