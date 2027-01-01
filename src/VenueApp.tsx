import { AppProviders } from '@/AppProviders'
import { AppRoutes } from '@/AppRoutes'

/**
 * Venue discovery shell — the only Pulse product surface.
 */
export default function VenueApp() {
  return (
    <AppProviders>
      <AppRoutes />
    </AppProviders>
  )
}
