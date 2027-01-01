import { useEffect, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ShareNetwork, ArrowLeft } from '@phosphor-icons/react'
import { useAppState } from '@/hooks/use-app-state'
import { VenueTypeahead } from '@/components/VenueTypeahead'
import { appendAttributionParams, venueComposePath } from '@/lib/auth-return-intent'
import type { Venue } from '@/lib/types'
import { UX_CARD } from '@/lib/ux-chrome'

export interface ParsedShareTarget {
  title: string
  text: string
  url: string
  resolvedRoute: string | null
  matchedVenueId: string | null
}

function extractFirstUrl(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s]+/i)
  return match ? match[0] : null
}

/**
 * Pure parser for Web Share Target payloads (`GET /share?title=&text=&url=`).
 * Resolves Pulse venue, invite, pulse, or neighborhood URLs into internal app routes,
 * or matches a venue name from title/text against the catalog.
 */
export function parseIncomingShareTarget(
  search: string,
  venues: readonly Pick<Venue, 'id' | 'name'>[] = [],
): ParsedShareTarget {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const title = (params.get('title') ?? '').trim()
  const text = (params.get('text') ?? '').trim()
  const rawUrl = (params.get('url') ?? '').trim() || extractFirstUrl(text) || ''

  let resolvedRoute: string | null = null
  let matchedVenueId: string | null = null

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl, 'https://pulse.local')
      const pathname = parsed.pathname.replace(/\/$/, '')

      if (pathname === '/api/share/venue') {
        const venueId = parsed.searchParams.get('venueId')?.trim()
        const n = parsed.searchParams.get('n') ?? parsed.searchParams.get('neighborhood')
        if (venueId) {
          matchedVenueId = venueId
          const base = `/venue/${encodeURIComponent(venueId)}?from=share`
          resolvedRoute = appendAttributionParams(base, parsed.searchParams, { includeFrom: false })
        } else if (n?.trim()) {
          resolvedRoute = appendAttributionParams(
            `/n/${encodeURIComponent(n.trim())}`,
            parsed.searchParams,
            { includeFrom: false },
          )
        }
      } else {
        const venueMatch = pathname.match(/^\/venue\/([^/]+)$/)
        const inviteMatch = pathname.match(/^\/invite\/([^/]+)$/)
        const pulseMatch = pathname.match(/^\/pulse\/([^/]+)$/)
        const hoodMatch = pathname.match(/^\/n\/([^/]+)$/)

        if (venueMatch?.[1]) {
          matchedVenueId = decodeURIComponent(venueMatch[1])
          resolvedRoute = appendAttributionParams(
            `/venue/${encodeURIComponent(matchedVenueId)}?from=share`,
            parsed.searchParams,
            { includeFrom: false },
          )
        } else if (inviteMatch?.[1]) {
          resolvedRoute = appendAttributionParams(
            `/invite/${encodeURIComponent(decodeURIComponent(inviteMatch[1]))}`,
            parsed.searchParams,
            { includeFrom: false },
          )
        } else if (pulseMatch?.[1]) {
          resolvedRoute = appendAttributionParams(
            `/pulse/${encodeURIComponent(decodeURIComponent(pulseMatch[1]))}`,
            parsed.searchParams,
            { includeFrom: false },
          )
        } else if (hoodMatch?.[1]) {
          resolvedRoute = appendAttributionParams(
            `/n/${encodeURIComponent(decodeURIComponent(hoodMatch[1]))}`,
            parsed.searchParams,
            { includeFrom: false },
          )
        }
      }
    } catch {
      /* ignore malformed URL */
    }
  }

  if (!resolvedRoute && venues.length > 0) {
    const haystack = `${title} ${text}`.toLowerCase().trim()
    if (haystack.length >= 2) {
      const exact = venues.find((v) => v.name.toLowerCase() === title.toLowerCase())
        ?? venues.find((v) => v.name.length >= 3 && haystack.includes(v.name.toLowerCase()))
      if (exact) {
        matchedVenueId = exact.id
        resolvedRoute = `/venue/${encodeURIComponent(exact.id)}?from=share`
      }
    }
  }

  return {
    title,
    text,
    url: rawUrl,
    resolvedRoute,
    matchedVenueId,
  }
}

export function ShareTargetRoute() {
  const location = useLocation()
  const navigate = useNavigate()
  const state = useAppState()

  const parsed = useMemo(
    () => parseIncomingShareTarget(location.search, state.venues ?? []),
    [location.search, state.venues],
  )

  useEffect(() => {
    if (parsed.resolvedRoute) {
      navigate(parsed.resolvedRoute, { replace: true })
    }
  }, [navigate, parsed.resolvedRoute])

  if (parsed.resolvedRoute) {
    return (
      <div className="mx-auto max-w-md px-4 pt-10 text-center text-sm text-muted-foreground">
        Opening shared destination…
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-md space-y-4 px-4 pb-10 pt-6">
      <button
        type="button"
        onClick={() => navigate('/')}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground"
      >
        <ArrowLeft size={14} weight="bold" />
        Back to Tonight
      </button>

      <div className={`${UX_CARD} space-y-4 p-5`}>
        <div className="flex items-center gap-2.5">
          <ShareNetwork size={22} weight="fill" className="text-accent" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Shared to Pulse</p>
            <h1 className="text-lg font-bold text-foreground">Pick a venue to continue</h1>
          </div>
        </div>

        {(parsed.title || parsed.text || parsed.url) && (
          <div className="space-y-1 rounded-xl border border-border bg-background/60 p-3 text-xs">
            {parsed.title && <p className="font-semibold text-foreground">{parsed.title}</p>}
            {parsed.text && <p className="text-muted-foreground">{parsed.text}</p>}
            {parsed.url && (
              <p className="truncate font-mono text-[11px] text-accent">{parsed.url}</p>
            )}
          </div>
        )}

        <VenueTypeahead
          venues={state.venues ?? []}
          onVenueSelect={(venue) => navigate(venueComposePath(venue.id, '?from=share'))}
        />
      </div>
    </div>
  )
}
