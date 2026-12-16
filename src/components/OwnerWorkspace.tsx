import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useAppState } from '@/hooks/use-app-state'
import { useCurrentTime } from '@/hooks/use-current-time'
import { listMyVenueClaims } from '@/lib/data/venue-claims'
import { listMyVenueStaffRoles } from '@/lib/data/venue-staff'
import { SignalDetails } from './SignalDetails'
import { CoastCitySwitcher } from './CoastCitySwitcher'

export function OwnerWorkspace() {
  const { session } = useSupabaseAuth()
  const id = session?.user.id
  const { visibleVenues, moderatedPulses, coastCities, selectedMarketKey, setSelectedMarketKey } =
    useAppState()
  const now = useCurrentTime()
  const { data, isLoading, isError } = useQuery({
    queryKey: ['my-managed-venues', id],
    enabled: !!id,
    queryFn: async () => {
      const [claims, staff] = await Promise.all([listMyVenueClaims(id!), listMyVenueStaffRoles(id!)])
      return new Set([
        ...claims.filter((c) => c.status === 'verified').map((c) => c.venueId),
        ...staff.map((s) => s.venueId),
      ])
    },
  })
  const managed = visibleVenues.filter((v) => data?.has(v.id))
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
      <Link to="/profile">← Profile</Link>
      <h1 className="text-2xl font-bold">Venue dashboard</h1>
      <CoastCitySwitcher cities={coastCities} value={selectedMarketKey} onChange={setSelectedMarketKey} />
      {isLoading ? (
        <p>Checking your venues…</p>
      ) : isError ? (
        <p>Couldn’t load venues.</p>
      ) : (
        !managed.length && (
          <p>
            No verified venues in this city.{' '}
            <Link className="underline" to="/map">
              Open a listing
            </Link>{' '}
            to claim your venue.
          </p>
        )
      )}
      {managed.map((v) => (
        <section key={v.id} className="space-y-3">
          <h2 className="text-xl font-semibold">{v.name}</h2>
          <SignalDetails venue={v} pulses={moderatedPulses} />
          <p>
            {
              moderatedPulses.filter(
                (p) =>
                  p.venueId === v.id &&
                  !p.hiddenAt &&
                  !p.isPending &&
                  !p.uploadError &&
                  Date.parse(p.expiresAt) > now.getTime() &&
                  Date.parse(p.createdAt) > now.getTime() - 3600000,
              ).length
            }{' '}
            reports in the last hour
          </p>
          <Link className="text-primary" to={'/venue/' + v.id + '/inbox'}>
            Manage reviews and replies →
          </Link>
        </section>
      ))}
    </div>
  )
}
