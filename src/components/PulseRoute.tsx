import { useEffect, useMemo } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, MapPin, Lightning } from '@phosphor-icons/react'
import { useAppState } from '@/hooks/use-app-state'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { PulseCard } from '@/components/PulseCard'
import { SignalDetails } from '@/components/SignalDetails'
import { InstallAffordance } from '@/components/InstallAffordance'
import { appendAttributionParams, venueComposePath } from '@/lib/auth-return-intent'
import { getWriteAuthRedirect } from '@/lib/guest-discovery'
import { persistPendingReferral } from '@/lib/referral-attribution'
import { UX_CTA, UX_CARD } from '@/lib/ux-chrome'

export function PulseRoute() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const state = useAppState()
  const handlers = useAppHandlers()
  const { session, isPlaceholder } = useSupabaseAuth()

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const ref = params.get('ref')
    if (ref) {
      persistPendingReferral({ code: ref, source: 'share', search: location.search })
    }
  }, [location.search])

  const pulsesWithUsers = state.getPulsesWithUsers()
  const targetPulse = useMemo(
    () => (id ? pulsesWithUsers.find((p) => p.id === id) ?? null : null),
    [id, pulsesWithUsers],
  )

  const venue = useMemo(() => {
    if (!targetPulse) return null
    return (
      state.venues?.find((v) => v.id === targetPulse.venueId)
      ?? targetPulse.venue
      ?? null
    )
  }, [state.venues, targetPulse])

  const venuePulses = useMemo(() => {
    if (!venue) return []
    return (state.pulses ?? []).filter((p) => p.venueId === venue.id)
  }, [state.pulses, venue])

  if (!targetPulse || !venue) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 pb-10 pt-8">
        <div className={`${UX_CARD} space-y-3 p-5 text-center`}>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Shared Pulse</p>
          <h1 className="text-xl font-bold text-foreground">This pulse has expired</h1>
          <p className="text-sm text-muted-foreground">
            Live pulses stay fresh for the night. Open Tonight to see what’s buzzing right now.
          </p>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => navigate('/')}
              className={`${UX_CTA} flex-1`}
            >
              Open Tonight
            </button>
            <button
              type="button"
              onClick={() => navigate('/map')}
              className="flex h-12 flex-1 items-center justify-center rounded-[14px] border border-border bg-background text-sm font-semibold text-foreground"
            >
              Open Map
            </button>
          </div>
        </div>
      </div>
    )
  }

  const venueHref = appendAttributionParams(
    `/venue/${encodeURIComponent(venue.id)}?from=share`,
    location.search,
    { includeFrom: false },
  )

  const handleImHerePulse = () => {
    const authRedirect = getWriteAuthRedirect({
      isPlaceholder,
      hasSession: Boolean(session),
      next: venueComposePath(venue.id, location.search),
    })
    if (authRedirect) {
      navigate(authRedirect)
      return
    }
    navigate(venueComposePath(venue.id, location.search))
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 pb-10 pt-4">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground"
        >
          <ArrowLeft size={14} weight="bold" />
          Tonight
        </button>
        <span className="text-xs font-semibold text-accent">Shared Pulse</span>
      </div>

      <div className={`${UX_CARD} space-y-3 p-4`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-foreground">{venue.name}</h1>
            {(venue.neighborhood || venue.city) && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <MapPin size={12} weight="fill" />
                {[venue.neighborhood, venue.city].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate(venueHref)}
            className="shrink-0 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
          >
            Open venue
          </button>
        </div>
        <SignalDetails venue={venue} pulses={venuePulses} />
      </div>

      <PulseCard
        pulse={targetPulse}
        currentUserId={state.currentUser?.id ?? ''}
        onReaction={(type) => handlers.handleReaction(targetPulse.id, type)}
        onReport={handlers.handlePulseReport}
      />

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => navigate(venueHref)}
          className="flex h-12 items-center justify-center rounded-[14px] border border-border bg-card text-sm font-semibold text-foreground"
        >
          View all pulses
        </button>
        <button
          type="button"
          onClick={handleImHerePulse}
          className={`${UX_CTA} flex items-center justify-center gap-1.5`}
        >
          <Lightning size={16} weight="fill" />
          I’m here · Pulse
        </button>
      </div>

      <InstallAffordance surface="share" />
    </div>
  )
}
