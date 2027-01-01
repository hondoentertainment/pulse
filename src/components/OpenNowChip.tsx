import { openNowChip, type OpenNowVenue } from '@/lib/open-now'
import { resolveVenueTimeZone } from '@/lib/market-timezone'

export function OpenNowChip({
  venue,
  now,
  timeZone,
}: {
  venue: OpenNowVenue
  now?: Date
  timeZone?: string
}) {
  const resolvedTimeZone = timeZone ?? resolveVenueTimeZone(venue)
  const label = openNowChip(venue, now, resolvedTimeZone)
  if (!label) return null
  return (
    <span className="inline-flex min-h-7 items-center rounded-full border border-border px-2.5 text-[11px] font-semibold text-foreground">
      {label}
    </span>
  )
}
