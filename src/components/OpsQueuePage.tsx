import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowsClockwise,
  CaretLeft,
  Flag,
  House,
  Lightning,
  SealCheck,
  Tray,
} from '@phosphor-icons/react'
import { toast } from 'sonner'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import {
  decideOpsClaim,
  isAdminSession,
  listOpsClaims,
  listOpsReports,
  updateOpsReport,
  type OpsClaimEvent,
  type OpsClaimRow,
  type OpsReportRow,
} from '@/lib/ops-client'
import { Button } from '@/components/ui/button'
import { moderationResolution } from '@/lib/moderation-sla'

type OpsView = 'all' | 'claims' | 'reports'

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return iso
  const diffMs = Date.now() - parsed
  const diffMin = Math.floor(diffMs / 60_000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 14) return `${diffDay}d ago`
  return new Date(parsed).toLocaleDateString()
}

function formatEventSummary(events: OpsClaimEvent[] | undefined): string | null {
  if (!events || events.length === 0) return null
  return events
    .slice(0, 3)
    .map((ev) => {
      const when = formatRelativeTime(ev.created_at)
      switch (ev.event_type) {
        case 'submitted':
          return `Submitted ${when}`
        case 'resubmitted':
          return `Resubmitted ${when}`
        case 'email_confirmed':
          return `Email confirmed ${when}`
        case 'rejected':
          return `Prior claim rejected ${when}${ev.reason ? ` (${ev.reason})` : ''}`
        case 'verified':
          return `Verified ${when}`
        default:
          return `${ev.event_type} ${when}`
      }
    })
    .join(' · ')
}

export function OpsQueuePage() {
  const navigate = useNavigate()
  const { session, isPlaceholder, isLoading } = useSupabaseAuth()
  const admin = isAdminSession(session)
  const [view, setView] = useState<OpsView>('all')
  const [claims, setClaims] = useState<OpsClaimRow[]>([])
  const [reports, setReports] = useState<OpsReportRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [claimReasons, setClaimReasons] = useState<Record<string, string>>({})
  const [reportReasons, setReportReasons] = useState<Record<string, string>>({})

  const reload = async () => {
    setBusy(true)
    setError(null)
    try {
      const [nextClaims, nextReports] = await Promise.all([
        listOpsClaims('pending'),
        listOpsReports(),
      ])
      setClaims(nextClaims)
      setReports(nextReports.filter((row) => row.status === 'pending'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load ops queue')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!admin || isPlaceholder) return
    void reload()
  }, [admin, isPlaceholder])

  const showClaims = view === 'all' || view === 'claims'
  const showReports = view === 'all' || view === 'reports'

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between border-r border-border bg-card/60 px-4 py-6 md:flex">
        <div className="flex flex-col gap-8">
          <div className="flex items-center gap-3 px-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/15 text-primary">
              <Lightning size={20} weight="fill" />
            </div>
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold leading-tight text-foreground">Pulse</span>
              <span className="text-xs text-muted-foreground">Admin triage</span>
            </div>
          </div>

          <nav aria-label="Ops navigation" className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setView('all')}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                view === 'all'
                  ? 'bg-muted text-primary'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              }`}
            >
              <Tray size={18} weight={view === 'all' ? 'fill' : 'regular'} />
              <span>Ops queue</span>
            </button>
            <button
              type="button"
              onClick={() => setView('claims')}
              className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                view === 'claims'
                  ? 'bg-muted text-primary'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              }`}
            >
              <span className="flex items-center gap-3">
                <SealCheck size={18} weight={view === 'claims' ? 'fill' : 'regular'} />
                <span>Claims</span>
              </span>
              {admin && !isPlaceholder && (
                <span className="text-xs tabular-nums text-muted-foreground">{claims.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('reports')}
              className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                view === 'reports'
                  ? 'bg-muted text-primary'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              }`}
            >
              <span className="flex items-center gap-3">
                <Flag size={18} weight={view === 'reports' ? 'fill' : 'regular'} />
                <span>Reports</span>
              </span>
              {admin && !isPlaceholder && (
                <span className="text-xs tabular-nums text-muted-foreground">{reports.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <House size={18} />
              <span>Home</span>
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-3 border-t border-border/60 px-2 pt-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs font-semibold text-foreground">
            OP
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-foreground">On-call Ops</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {admin && !isPlaceholder ? 'Shift active' : 'Admin role required'}
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex w-full items-center justify-between gap-4 border-b border-border bg-card/85 px-5 py-4 backdrop-blur md:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Home"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground md:hidden"
            >
              <CaretLeft size={18} />
            </button>
            <div className="flex flex-col">
              <h1 className="text-[20px] font-semibold tracking-tight text-foreground md:text-[22px]">
                Ops queue
              </h1>
              <p className="text-[13px] text-muted-foreground">
                Admin triage for venue claims and reports
              </p>
            </div>
          </div>

          {admin && !isPlaceholder && (
            <button
              type="button"
              onClick={() => void reload()}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <ArrowsClockwise size={16} className={busy ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          )}
        </header>

        <main className="flex-1 px-5 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] pt-6 md:px-8 md:py-8">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
            {isLoading ? (
              <p className="text-sm text-muted-foreground">Checking admin role…</p>
            ) : !admin || isPlaceholder ? (
              <div className="space-y-2 rounded-xl border border-border bg-card p-5">
                <h2 className="text-base font-semibold text-foreground">Admin role required</h2>
                <p className="text-sm text-muted-foreground">
                  Signed-in users without <code>app_metadata.role = admin</code> stay on the SQL
                  runbook. Do not invent admin users here. Paste verify/reject SQL from{' '}
                  <code>docs/runbooks/venue-claims-ops.md</code> for project xeldqwhztcnnvazmshzh.
                </p>
              </div>
            ) : (
              <>
                {error && (
                  <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    {error}
                  </p>
                )}

                {showClaims && (
                  <section className="flex flex-col gap-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
                        Pending claims
                      </h2>
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {claims.length} {claims.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>

                    {claims.length === 0 ? (
                      <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
                        No pending claims.
                      </p>
                    ) : (
                      claims.map((claim) => {
                        const rejectReason = claimReasons[claim.id] ?? ''
                        const canReject = rejectReason.trim().length > 0
                        const resubmissionCount = (claim.events ?? []).filter(
                          (ev) => ev.event_type === 'resubmitted',
                        ).length
                        const activityLine = formatEventSummary(claim.events)
                        const hasVenueDomain = Boolean(claim.owner_email_domain || claim.venue_website)

                        return (
                          <article
                            key={claim.id}
                            className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-border/80 md:p-6"
                          >
                            {/* Header Row */}
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="flex flex-col gap-1">
                                <h3 className="text-[18px] font-bold tracking-tight text-foreground">
                                  {claim.venue_name || `Venue ${claim.venue_id}`}
                                </h3>
                                <p className="text-[13px] tabular-nums text-muted-foreground">
                                  {[
                                    claim.neighborhood,
                                    'Pending',
                                    claim.created_at ? `Submitted ${formatRelativeTime(claim.created_at)}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </div>

                              {claim.work_email_confirmed_at ? (
                                <span className="inline-flex items-center rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-primary">
                                  Work email confirmed
                                </span>
                              ) : claim.work_email ? (
                                <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-amber-300">
                                  Awaiting email confirmation
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
                                  No work email
                                </span>
                              )}
                            </div>

                            {/* Metadata Grid */}
                            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Work email
                                </span>
                                <span className="text-[13px] text-foreground">
                                  {claim.work_email ? (
                                    <>
                                      {claim.work_email}
                                      {claim.domain_matches && claim.matched_domain ? (
                                        <span className="text-primary"> (matches {claim.matched_domain})</span>
                                      ) : hasVenueDomain ? (
                                        <span className="text-amber-300"> (domain mismatch)</span>
                                      ) : null}
                                    </>
                                  ) : (
                                    <span className="text-muted-foreground">Not provided</span>
                                  )}
                                </span>
                              </div>

                              <div className="flex flex-col gap-0.5">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Claimant
                                </span>
                                <span className="truncate font-mono text-[12px] text-foreground" title={claim.user_id}>
                                  {claim.user_id || 'Unknown'}
                                  {resubmissionCount > 0 ? (
                                    <span className="font-sans text-[13px] text-muted-foreground">
                                      {' '}· Resubmission #{resubmissionCount + 1}
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                            </div>

                            {/* Inset Evidence Container */}
                            <div className="rounded-lg border border-border/60 bg-background/75 p-4">
                              <p className="text-[14px] leading-relaxed text-foreground">
                                {claim.evidence ? `"${claim.evidence}"` : 'No evidence provided.'}
                              </p>
                              {claim.notes && claim.notes !== claim.evidence && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                  Note: {claim.notes}
                                </p>
                              )}
                            </div>

                            {/* Recent Activity */}
                            {activityLine && (
                              <p className="text-[13px] tabular-nums text-muted-foreground">
                                <span className="font-medium text-foreground">Recent activity:</span>{' '}
                                {activityLine}
                              </p>
                            )}

                            {/* Rejection Reason Input */}
                            <div className="flex flex-col gap-1.5">
                              <label
                                htmlFor={`claim-reject-reason-${claim.id}`}
                                className="text-xs font-medium text-muted-foreground"
                              >
                                Rejection reason (required to reject)
                              </label>
                              <textarea
                                id={`claim-reject-reason-${claim.id}`}
                                value={rejectReason}
                                onChange={(event) =>
                                  setClaimReasons((current) => ({
                                    ...current,
                                    [claim.id]: event.target.value,
                                  }))
                                }
                                maxLength={500}
                                rows={2}
                                placeholder="Explain what proof is needed to verify this venue"
                                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                              />
                            </div>

                            {/* Action Row */}
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="border-destructive/40 text-destructive hover:bg-destructive/15 hover:text-destructive"
                                disabled={busy || !canReject}
                                onClick={() => {
                                  const trimmed = rejectReason.trim()
                                  if (!trimmed) return
                                  void decideOpsClaim({
                                    claimId: claim.id,
                                    status: 'rejected',
                                    notes: trimmed,
                                  })
                                    .then(() => {
                                      toast.message('Claim rejected')
                                      setClaimReasons((current) => {
                                        const next = { ...current }
                                        delete next[claim.id]
                                        return next
                                      })
                                      return reload()
                                    })
                                    .catch((err) =>
                                      toast.error(err instanceof Error ? err.message : 'Failed'),
                                    )
                                }}
                              >
                                Reject
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  void decideOpsClaim({ claimId: claim.id, status: 'verified' })
                                    .then(() => {
                                      toast.success('Claim verified')
                                      return reload()
                                    })
                                    .catch((err) =>
                                      toast.error(err instanceof Error ? err.message : 'Failed'),
                                    )
                                }}
                              >
                                Verify
                              </Button>
                            </div>
                          </article>
                        )
                      })
                    )}
                  </section>
                )}

                {showReports && (
                  <section className="flex flex-col gap-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
                        Pending reports
                      </h2>
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {reports.length} {reports.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>

                    {reports.length === 0 ? (
                      <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
                        No pending reports.
                      </p>
                    ) : (
                      reports.map((report) => {
                        const reason = reportReasons[report.id] ?? ''
                        const canClose = moderationResolution({
                          admin: true,
                          status: 'dismissed',
                          reason,
                        }).ok
                        return (
                          <article
                            key={report.id}
                            className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5"
                          >
                            <div>
                              <p className="text-sm font-semibold text-foreground">{report.reason}</p>
                              <p className="text-xs text-muted-foreground">
                                Pulse {report.pulse_id}
                                {report.created_at ? ` · ${formatRelativeTime(report.created_at)}` : ''}
                              </p>
                            </div>
                            {report.details && (
                              <div className="rounded-lg border border-border/60 bg-background/75 p-3 text-[13px] text-foreground">
                                {report.details}
                              </div>
                            )}
                            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                              Reason
                              <textarea
                                value={reason}
                                onChange={(event) =>
                                  setReportReasons((current) => ({
                                    ...current,
                                    [report.id]: event.target.value,
                                  }))
                                }
                                maxLength={280}
                                rows={2}
                                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-[13px] font-normal text-foreground"
                                placeholder="Why this report is resolved or dismissed"
                              />
                            </label>
                            <div className="flex items-center justify-between gap-2 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy || !canClose}
                                onClick={() => {
                                  void updateOpsReport({
                                    reportId: report.id,
                                    status: 'dismissed',
                                    reason: reason.trim(),
                                  })
                                    .then(() => {
                                      toast.success('Report dismissed')
                                      return reload()
                                    })
                                    .catch((err) =>
                                      toast.error(err instanceof Error ? err.message : 'Failed'),
                                    )
                                }}
                              >
                                Dismiss
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy || !canClose}
                                onClick={() => {
                                  void updateOpsReport({
                                    reportId: report.id,
                                    status: 'actioned',
                                    reason: reason.trim(),
                                  })
                                    .then(() => {
                                      toast.success('Report resolved')
                                      return reload()
                                    })
                                    .catch((err) =>
                                      toast.error(err instanceof Error ? err.message : 'Failed'),
                                    )
                                }}
                              >
                                Resolve
                              </Button>
                            </div>
                          </article>
                        )
                      })
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
