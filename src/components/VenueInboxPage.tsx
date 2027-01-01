import { useMemo, useState } from 'react'
import type { Pulse, User, Venue } from '@/lib/types'
import type { VenueClaim } from '@/lib/venue-owner'
import type { ContentReport } from '@/lib/content-moderation'
import {
  canAccessVenueInbox,
} from '@/lib/live-reviews'
import { ENERGY_CONFIG } from '@/lib/types'
import { formatTimeAgo } from '@/lib/pulse-engine'
import { averageEnergyScore } from '@/lib/live-reviews'
import { SignalPill } from '@/components/ux/SignalPill'
import { toneForEnergy } from '@/lib/signal-tone'
import { CaretLeft } from '@phosphor-icons/react'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { track } from '@/lib/observability/analytics'
import { Button } from '@/components/ui/button'
import { UX_CARD, UX_CTA } from '@/lib/ux-chrome'
import {
  createOwnerOneTapReply,
  createOwnerReply,
  isPulseDismissed,
  loadOwnerDismissals,
  loadOwnerReplies,
  persistOwnerDismissal,
  persistOwnerReply,
  reportsForPulse,
  summarizeOwnerInbox,
  type OwnerInboxDismissal,
  type OwnerInboxReply,
} from '@/lib/owner-inbox'

interface VenueInboxPageProps {
  venue: Venue
  pulses: Pulse[]
  currentUser: User | null
  claims?: VenueClaim[]
  staffRoles?: Array<{ venueId: string; userId: string }>
  onBack: () => void
  onSubmitClaim?: (input: { evidence: string; notes?: string; workEmail?: string }) => Promise<void> | void
  onResendVerification?: (claimId: string) => Promise<void> | void
  claimBusy?: boolean
  reports?: ContentReport[]
  onDismissReports?: (pulseId: string) => void
  onOwnerReply?: (reply: OwnerInboxReply) => Promise<void> | void
}

export function VenueInboxPage({
  venue,
  pulses,
  currentUser,
  claims = [],
  staffRoles = [],
  onBack,
  onSubmitClaim,
  onResendVerification,
  claimBusy = false,
  reports = [],
  onDismissReports,
  onOwnerReply,
}: VenueInboxPageProps) {
  const allowed = canAccessVenueInbox({
    userId: currentUser?.id,
    venueId: venue.id,
    claims,
    staffRoles,
  })
  const summary = useMemo(
    () => summarizeOwnerInbox({ pulses, venueId: venue.id, reports }),
    [pulses, venue.id, reports],
  )
  const tonight = summary.tonight
  const visibleTonight = allowed ? tonight : []
  const myClaim = claims.find(
    (claim) => claim.venueId === venue.id && claim.claimantUserId === currentUser?.id,
  )
  const [evidence, setEvidence] = useState('')
  const [notes, setNotes] = useState('')
  const [workEmail, setWorkEmail] = useState('')
  const [replyingId, setReplyingId] = useState<string | null>(null)
  const [replyBody, setReplyBody] = useState('')
  const [replies, setReplies] = useState<OwnerInboxReply[]>(() => loadOwnerReplies())
  const [dismissals, setDismissals] = useState<OwnerInboxDismissal[]>(() => loadOwnerDismissals())

  if (!isFeatureEnabled('venueInbox')) {
    return (
      <div className="min-h-screen bg-background px-4 py-8">
        <button type="button" onClick={onBack} className="mb-4 rounded-lg p-2 hover:bg-muted">
          <CaretLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">Venue inbox</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Venue inbox is turned off by the venueInbox feature flag.
        </p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background pb-[calc(5rem+env(safe-area-inset-bottom,0px))]">
      <div className="mx-auto max-w-2xl space-y-3.5 px-5 pb-6 pt-8">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-3 flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"
            aria-label="Back"
          >
            <CaretLeft size={18} />
            Venue
          </button>
          <h1 className="text-[26px] font-bold text-foreground">Tonight’s reviews</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {venue.name} · owner inbox{allowed ? ' · replies on' : ''}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${UX_CARD} p-3.5`}>
            <p className="text-[24px] font-bold leading-none text-foreground">{allowed ? summary.reviewCount : 0}</p>
            <p className="mt-2 text-[12px] text-muted-foreground">Live reviews</p>
          </div>
          <div className={`${UX_CARD} p-3.5`}>
            <p className="text-[24px] font-bold leading-none text-foreground">
              {allowed ? averageEnergyScore(summary.tonight) : 0}
            </p>
            <p className="mt-2 text-[12px] text-muted-foreground">Avg energy</p>
          </div>
        </div>
        <p className="text-[12px] text-muted-foreground">
          Reports · {allowed ? summary.reportCount : 0}
        </p>

        {!allowed ? (
          <div className={`${UX_CARD} space-y-3 p-3.5`}>
            <h2 className="text-base font-semibold">Claim needed</h2>
            <p className="text-sm text-muted-foreground">
              Tonight’s reviews stay hidden until a verified venue claim or a
              venue_staff row unlocks this inbox. Pending claims do not grant access.
              Confirming a work email on the venue’s public website domain via a
              single-use link verifies automatically while keeping you signed in.
            </p>
            {myClaim?.status === 'pending' ? (
              <div className="space-y-2.5">
                <p className="text-xs text-muted-foreground">
                  Your claim is pending review. We will not invent an approval.
                  A matching work-email domain verifies automatically once confirmed.
                </p>
                {myClaim.businessEmail && !myClaim.workEmailConfirmedAt && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                    <span>
                      Awaiting confirmation for <strong className="text-foreground">{myClaim.businessEmail}</strong> (link expires in 30m).
                    </span>
                    {onResendVerification && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={claimBusy}
                        onClick={() => void onResendVerification(myClaim.id)}
                      >
                        Resend link
                      </Button>
                    )}
                  </div>
                )}
                {myClaim.businessEmail && myClaim.workEmailConfirmedAt && (
                  <p className="rounded-lg border border-border bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                    Work email <strong className="text-foreground">{myClaim.businessEmail}</strong> confirmed — awaiting ops review.
                  </p>
                )}
                {currentUser && onSubmitClaim && (
                  <form
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void onSubmitClaim({
                        evidence: evidence.trim() || myClaim.evidence || 'Work email confirmation',
                        notes,
                        workEmail,
                      })
                    }}
                  >
                    <label className="block text-xs text-muted-foreground" htmlFor="claim-work-email-pending">
                      Work email
                    </label>
                    <input
                      id="claim-work-email-pending"
                      type="email"
                      value={workEmail}
                      onChange={(event) => setWorkEmail(event.target.value)}
                      placeholder="you@venue-domain.com"
                      required
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                    <Button type="submit" className={UX_CTA} disabled={claimBusy || !workEmail.trim()}>
                      {claimBusy ? 'Submitting…' : 'Confirm work email'}
                    </Button>
                  </form>
                )}
              </div>
            ) : myClaim?.status === 'rejected' ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
              >
                <p className="font-semibold text-destructive">Previous claim was rejected</p>
                <p className="mt-0.5 text-muted-foreground">
                  {myClaim.rejectedReason
                    ? `Reason: ${myClaim.rejectedReason}`
                    : 'Submit updated proof below to reopen your claim.'}
                </p>
              </div>
            ) : null}
            {currentUser && onSubmitClaim && myClaim?.status !== 'pending' && (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  void onSubmitClaim({ evidence, notes, workEmail })
                }}
              >
                <label className="block text-xs text-muted-foreground" htmlFor="claim-evidence">
                  How are you connected to this venue?
                </label>
                <textarea
                  id="claim-evidence"
                  value={evidence}
                  onChange={(event) => setEvidence(event.target.value)}
                  minLength={8}
                  required
                  placeholder="I manage the door / I own the lease / staff email…"
                  className="w-full min-h-20 rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Business name (optional)"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <label className="block text-xs text-muted-foreground" htmlFor="claim-work-email">
                  Work email
                </label>
                <input
                  id="claim-work-email"
                  type="email"
                  value={workEmail}
                  onChange={(event) => setWorkEmail(event.target.value)}
                  placeholder="you@venue-domain.com"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  We send a single-use verification link to that address (valid 30 minutes)
                  while keeping you signed in. Domain match verifies without an admin;
                  a mismatch stays pending.
                </p>
                <Button type="submit" className={UX_CTA} disabled={claimBusy || evidence.trim().length < 8}>
                  {claimBusy
                    ? 'Submitting…'
                    : myClaim?.status === 'rejected'
                      ? 'Resubmit claim'
                      : 'Submit claim'}
                </Button>
              </form>
            )}
            {!currentUser && (
              <p className="text-xs text-muted-foreground">Sign in to submit a venue claim.</p>
            )}
          </div>
        ) : tonight.length === 0 ? (
          <div className={`${UX_CARD} p-3.5`}>
            <h2 className="text-base font-semibold">No live reviews tonight</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              When patrons post energy + caption reviews after 4pm, they will
              appear here. Nothing is fabricated.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleTonight.filter((pulse) => !isPulseDismissed(dismissals, pulse.id, venue.id)).map((pulse, index) => {
              const pulseReports = reportsForPulse(reports, pulse.id)
              const existingReplies = replies.filter((reply) => reply.pulseId === pulse.id)
              return (
                <li
                  key={pulse.id}
                  className={`${UX_CARD} space-y-2 p-3.5`}
                  onClick={() => {
                    track('pulse_viewed', {
                      pulseId: pulse.id,
                      venueId: venue.id,
                      position: index,
                      feed: 'inbox',
                    })
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <SignalPill tone={toneForEnergy(pulse.energyRating)}>
                      {ENERGY_CONFIG[pulse.energyRating].label}
                    </SignalPill>
                    <span className="text-[12px] text-muted-foreground">
                      {formatTimeAgo(pulse.createdAt).replace(' ago', '')}
                    </span>
                  </div>
                  {pulse.caption && (
                    <p className="text-sm text-foreground">{pulse.caption}</p>
                  )}
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      className="rounded-[10px] bg-[rgba(115,209,255,0.15)] px-3 py-2 text-[12px] font-semibold text-accent"
                      onClick={(event) => {
                        event.stopPropagation()
                        setReplyingId(pulse.id)
                        setReplyBody('')
                      }}
                    >
                      Reply
                    </button>
                    <button
                      type="button"
                      className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground"
                      onClick={(event) => {
                        event.stopPropagation()
                        const reply = createOwnerOneTapReply({ pulseId: pulse.id, venueId: venue.id })
                        if (reply) {
                          setReplies(persistOwnerReply(reply))
                          void onOwnerReply?.(reply)
                        }
                      }}
                    >
                      One-tap thanks
                    </button>
                    <button
                      type="button"
                      aria-label={pulseReports.length > 0 ? 'Dismiss report' : 'Dismiss'}
                      className="rounded-[10px] bg-[rgba(46,46,51,0.4)] px-3 py-2 text-[12px] font-medium text-muted-foreground"
                      onClick={(event) => {
                        event.stopPropagation()
                        if (pulseReports.length > 0) onDismissReports?.(pulse.id)
                        setDismissals(persistOwnerDismissal({
                          pulseId: pulse.id,
                          venueId: venue.id,
                          dismissedAt: new Date().toISOString(),
                        }))
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                  {existingReplies.map((reply) => (
                    <p key={reply.id} className="text-xs text-muted-foreground">
                      Reply: {reply.body}
                    </p>
                  ))}
                  {replyingId === pulse.id && (
                    <form
                      className="space-y-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        const reply = createOwnerReply({
                          pulseId: pulse.id,
                          venueId: venue.id,
                          body: replyBody,
                        })
                        if (!reply) return
                        setReplies(persistOwnerReply(reply))
                        void onOwnerReply?.(reply)
                        setReplyingId(null)
                        setReplyBody('')
                      }}
                    >
                      <label className="sr-only" htmlFor={`reply-${pulse.id}`}>Reply</label>
                      <textarea
                        id={`reply-${pulse.id}`}
                        value={replyBody}
                        onChange={(event) => setReplyBody(event.target.value)}
                        className="w-full min-h-16 rounded-lg border border-border bg-background px-3 py-2 text-sm"
                        placeholder="Reply to this review"
                      />
                      <Button type="submit" disabled={replyBody.trim().length === 0}>
                        Send reply
                      </Button>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
