import { useEffect, useMemo } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { UserPlus, ArrowRight, Sparkle, CheckCircle } from '@phosphor-icons/react'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { appendAttributionParams, buildAuthPath } from '@/lib/auth-return-intent'
import { persistPendingReferral, sanitizeReferralCode } from '@/lib/referral-attribution'
import { UX_CTA, UX_CARD } from '@/lib/ux-chrome'
import { InstallAffordance } from '@/components/InstallAffordance'

export function InviteRoute() {
  const { code: rawCode } = useParams<{ code: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { session, isPlaceholder } = useSupabaseAuth()

  const code = useMemo(() => sanitizeReferralCode(rawCode), [rawCode])

  useEffect(() => {
    if (!code) return
    persistPendingReferral({
      code,
      source: 'invite',
      search: location.search,
    })
  }, [code, location.search])

  const explorePath = useMemo(() => {
    const base = code ? `/?from=invite&ref=${encodeURIComponent(code)}` : '/?from=invite'
    return appendAttributionParams(base, location.search, { includeFrom: false })
  }, [code, location.search])

  const handleAcceptInvite = () => {
    if (session || isPlaceholder) {
      navigate(explorePath, { replace: true })
      return
    }
    navigate(buildAuthPath(explorePath))
  }

  return (
    <div className="mx-auto max-w-md space-y-5 px-4 pb-10 pt-8">
      <div className={`${UX_CARD} space-y-4 p-5`}>
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <UserPlus size={24} weight="fill" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Friend Invite</p>
            <h1 className="text-xl font-bold text-foreground">You’re invited to Pulse</h1>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground">
          See live nightlife energy on a map from people who are actually there right now.
        </p>

        {code ? (
          <div className="flex items-center justify-between rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Invite code
              </p>
              <p className="font-mono text-base font-bold text-foreground" data-testid="invite-code">
                {code}
              </p>
            </div>
            <CheckCircle size={20} weight="fill" className="text-accent" />
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm text-muted-foreground">
            This invite code looks invalid or expired, but you can still jump into Pulse tonight.
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={handleAcceptInvite}
            className={`${UX_CTA} flex items-center justify-center gap-2`}
          >
            <Sparkle size={18} weight="fill" />
            {session ? 'Explore Tonight' : 'Sign in to accept invite'}
          </button>

          {!session && (
            <button
              type="button"
              onClick={() => navigate(explorePath)}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] border border-border bg-background text-sm font-semibold text-foreground hover:bg-muted/60"
            >
              Browse Tonight first
              <ArrowRight size={16} weight="bold" />
            </button>
          )}
        </div>
      </div>

      <InstallAffordance surface="share" />
    </div>
  )
}
