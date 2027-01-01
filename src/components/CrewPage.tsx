import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CaretLeft, MapPin, NavigationArrow, UsersThree, CheckCircle } from '@phosphor-icons/react'
import type { User, Venue } from '@/lib/types'
import { CrewTonightData, USE_SUPABASE_BACKEND } from '@/lib/data'
import type { CrewTonightSummary } from '@/lib/data/crew-tonight'
import { formatCrewImHere } from '@/lib/crew-im-here'
import { getCurrentNightDate } from '@/lib/crew-tonight'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'

export interface CrewPageProps {
  currentUser: User
  venues: Venue[]
  onBack: () => void
  onVenueClick?: (venueId: string) => void
  onBrowseVenues?: () => void
}

export function CrewPage({
  currentUser,
  venues,
  onBack,
  onVenueClick,
  onBrowseVenues,
}: CrewPageProps) {
  const { session } = useSupabaseAuth()
  const signedInUserId = session?.user?.id ?? null
  const nightDate = getCurrentNightDate()

  const venueById = useMemo(
    () => new Map(venues.map((venue) => [venue.id, venue])),
    [venues],
  )

  const {
    data: crews = [],
    isLoading,
    isError,
    refetch,
  } = useQuery<CrewTonightSummary[]>({
    queryKey: ['crew-tonight', signedInUserId ?? currentUser.id, nightDate],
    queryFn: () => CrewTonightData.listMyCrewsTonight(),
    enabled: Boolean(signedInUserId && USE_SUPABASE_BACKEND),
    staleTime: 15_000,
  })

  return (
    <div className="min-h-screen bg-background pb-20">
      <div className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-lg">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="-ml-2 rounded-lg p-2 hover:bg-muted"
          >
            <CaretLeft size={24} />
          </button>
          <div className="flex items-center gap-2">
            <UsersThree size={24} weight="fill" className="text-primary" />
            <h1 className="text-xl font-bold">Crew tonight</h1>
          </div>
          <span className="ml-auto rounded-full border border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            {nightDate}
          </span>
        </div>
      </div>

      <div className="mx-auto max-w-2xl space-y-4 px-4 py-4">
        {!signedInUserId && USE_SUPABASE_BACKEND && (
          <div className="rounded-2xl border border-border bg-card p-6 text-center space-y-3">
            <UsersThree size={40} className="mx-auto text-muted-foreground/60" />
            <h2 className="text-base font-semibold">Sign in to see your crews tonight</h2>
            <p className="text-sm text-muted-foreground">
              Crew lists stay private to you and the friends you coordinate with.
            </p>
            {onBrowseVenues && (
              <button
                type="button"
                onClick={onBrowseVenues}
                className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
              >
                Browse venues
              </button>
            )}
          </div>
        )}

        {isLoading && signedInUserId && (
          <div className="space-y-3" aria-busy="true" aria-label="Loading tonight crews">
            <div className="h-32 animate-pulse rounded-2xl bg-card" />
            <div className="h-32 animate-pulse rounded-2xl bg-card" />
          </div>
        )}

        {isError && (
          <div role="alert" className="rounded-2xl border border-destructive/40 bg-card p-4 text-sm space-y-2">
            <p className="font-semibold text-foreground">Could not load your crews tonight.</p>
            <button
              type="button"
              onClick={() => { void refetch() }}
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold"
            >
              Try again
            </button>
          </div>
        )}

        {!isLoading && !isError && crews.map((crew) => {
          const venue = venueById.get(crew.venueId)
          const venueName = venue?.name ?? 'Pinned venue'
          const arrivalLine = formatCrewImHere(crew.hereNow)
          const owner = crew.members.find((member) => member.isOwner)

          return (
            <section
              key={crew.id}
              data-testid={`crew-tonight-card-${crew.venueId}`}
              className="space-y-3 rounded-2xl border border-border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => onVenueClick?.(crew.venueId)}
                    className="flex items-center gap-1.5 text-left text-base font-bold text-foreground hover:underline"
                  >
                    <MapPin size={16} weight="fill" className="shrink-0 text-primary" />
                    <span className="truncate">{venueName}</span>
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {crew.ownerId === (signedInUserId ?? currentUser.id)
                      ? 'You started this crew tonight'
                      : `Started by ${owner?.username ?? 'a friend'}`}
                  </p>
                </div>
                {onVenueClick && (
                  <button
                    type="button"
                    onClick={() => onVenueClick(crew.venueId)}
                    className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    Open room
                  </button>
                )}
              </div>

              {arrivalLine && (
                <p
                  data-testid="crew-card-arrival"
                  className="flex items-center gap-1.5 rounded-xl bg-primary/10 px-3 py-2 text-sm font-semibold text-foreground"
                >
                  <CheckCircle size={16} weight="fill" className="shrink-0 text-primary" />
                  <span>{arrivalLine}</span>
                </p>
              )}

              {crew.activeHeadings.length > 0 && (
                <div className="flex flex-wrap gap-2" data-testid="crew-card-headings">
                  {crew.activeHeadings.map((heading) => (
                    <span
                      key={`${crew.id}-heading-${heading.userId}`}
                      className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-foreground"
                    >
                      <NavigationArrow size={12} weight="fill" className="text-accent" />
                      {heading.displayName} heading there
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-2" aria-label="Crew members">
                {crew.members.map((member) => (
                  <span
                    key={`${crew.id}-member-${member.id}`}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                      member.status === 'here'
                        ? 'border-primary/50 bg-primary/15 text-foreground'
                        : member.status === 'heading'
                          ? 'border-accent/50 bg-accent/15 text-foreground'
                          : 'border-border bg-muted/40 text-muted-foreground'
                    }`}
                  >
                    <span>{member.username}</span>
                    {member.status === 'here' && (
                      <span className="text-[11px] font-medium text-primary">Here</span>
                    )}
                    {member.status === 'heading' && (
                      <span className="text-[11px] font-medium text-accent">Heading</span>
                    )}
                  </span>
                ))}
              </div>
            </section>
          )
        })}

        {!isLoading && !isError && (signedInUserId || !USE_SUPABASE_BACKEND) && crews.length === 0 && (
          <div className="rounded-2xl border border-border bg-card px-6 py-12 text-center space-y-3">
            <UsersThree size={48} className="mx-auto text-muted-foreground/50" />
            <h2 className="text-base font-semibold text-foreground">No crews tonight yet</h2>
            <p className="text-sm text-muted-foreground">
              Pin a venue to My night on its room page, then pick 2–4 friends you follow to track arrivals and headings live.
            </p>
            {onBrowseVenues && (
              <button
                type="button"
                onClick={onBrowseVenues}
                className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
              >
                Explore venues
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
