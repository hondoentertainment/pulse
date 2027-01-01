import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { Pulse, Venue } from '@/lib/types'
import { buildShareOgCard, getImHereMapPath } from '@/lib/sharing'
import { formatTimeAgo } from '@/lib/pulse-engine'
import { signal } from '@/lib/discovery'
import { getVenueMapActivity } from '@/lib/map-live-reviews'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { AuthRequiredError } from '@/lib/auth/require-auth'
import { AUTH_PATH } from '@/lib/guest-discovery'
import { resolveImHereAction } from '@/lib/im-here'
import { confirmImHere } from '@/lib/im-here-confirm'
import { UX_CTA } from '@/lib/ux-chrome'
import { InstallAffordance } from '@/components/InstallAffordance'
import { SignalDetails } from './SignalDetails'

interface ShareArrivalCardProps {
  venue: Venue
  pulses: Pulse[]
  userLocation?: { lat: number; lng: number } | null
}

export function ShareArrivalCard({ venue, pulses, userLocation }: ShareArrivalCardProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, isPlaceholder } = useSupabaseAuth()
  const confirming = useRef(false)
  const [busy, setBusy] = useState(false)
  const activity = getVenueMapActivity(venue, pulses)
  const energyLabel = signal(venue,pulses,Date.now()).label
  const freshness = activity.latest ? formatTimeAgo(activity.latest.createdAt) : undefined
  const card = buildShareOgCard({
    venueName: venue.name,
    energyLabel,
    freshness,
    caption: activity.latest?.caption,
  })
  const place = [venue.neighborhood, venue.city].filter(Boolean).join(' · ')

  const handleImHere = async () => {
    if (confirming.current) return
    const hasSession = Boolean(session)
    const action = resolveImHereAction({
      venueId: venue.id,
      isPlaceholder,
      hasSession,
      search: location.search,
    })
    if (action.authRedirect) {
      navigate(action.authRedirect)
      return
    }
    const mapPath = action.openCreate
      ? getImHereMapPath(venue.id, { create: true })
      : action.mapPath

    if (!hasSession) {
      navigate(mapPath)
      return
    }

    confirming.current = true
    setBusy(true)
    try {
      await confirmImHere({
        venueId: venue.id,
        venueName: venue.name,
        signedIn: true,
        lat: userLocation?.lat,
        lng: userLocation?.lng,
      })
    } catch (error) {
      if (error instanceof AuthRequiredError) {
        navigate(action.authRedirect ?? AUTH_PATH)
        return
      }
      console.warn('[pulse] share im-here confirm failed', error)
    } finally {
      confirming.current = false
      setBusy(false)
    }
    navigate(mapPath)
  }

  return (
    <section id="energy" className="space-y-3" aria-label={card.eyebrow}>
      <div>
        <p className="text-[12px] font-semibold leading-4 text-accent">{card.eyebrow}</p>
        <h1 className="mt-1.5 text-[28px] font-bold leading-9 text-foreground">{card.title}</h1>
        <div className="mt-1 flex items-center justify-between gap-3 text-[13px] leading-[17px]">
          {place ? (
            <p className="min-w-0 text-muted-foreground">{place}</p>
          ) : <span />}
          <button
            type="button"
            className="shrink-0 font-semibold text-accent"
            onClick={() => navigate('/')}
          >
            Skip Welcome
          </button>
        </div>
      </div>
      <SignalDetails venue={venue} pulses={pulses}/>
      {card.caption && (
        <p className="text-[14px] text-foreground">{card.caption}</p>
      )}
      <InstallAffordance surface="share" />
      <div className="fixed inset-x-0 z-40 mx-auto w-full max-w-2xl space-y-2 bg-background px-4 pb-2 pt-2 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))]">
        <button
          type="button"
          onClick={() => {
            const action = resolveImHereAction({
              venueId: venue.id,
              isPlaceholder,
              hasSession: Boolean(session),
              search: location.search,
            })
            if (action.authRedirect) {
              navigate(action.authRedirect)
              return
            }
            navigate(getImHereMapPath(venue.id, { create: true }))
          }}
          className="flex h-12 w-full items-center justify-center rounded-[14px] border border-white/15 bg-background px-3 text-[14px] font-semibold text-foreground"
        >
          Post a live review
        </button>
        <button
          type="button"
          aria-label={card.cta}
          aria-busy={busy}
          disabled={busy}
          onClick={() => { void handleImHere() }}
          className={`${UX_CTA} disabled:opacity-70`}
        >
          I’m here
        </button>
      </div>
    </section>
  )
}
