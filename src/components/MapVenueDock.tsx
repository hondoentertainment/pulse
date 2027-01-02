import type { Venue } from '@/lib/types';
import { TrustPinChips } from '@/components/TrustPinChips';
import type { TrustChip } from '@/lib/trust-glance';

/** Live catalog row for a focused pin. A stale object must not outlive a score refresh. */
export function resolveMapDockVenue(
  focusedId: string | null,
  catalog: readonly Venue[],
  fallback: Venue | null
): Venue | null {
  if (focusedId) {
    const live = catalog.find(venue => venue.id === focusedId);
    if (live) return live;
  }
  return fallback;
}

interface MapVenueDockProps {
  venue: Venue;
  energyLabel: string;
  chips?: TrustChip[];
  onView: () => void;
  onImHere: () => void;
  onKeepOpen?: () => void;
}

/**
 * Selected-venue card docked to the top of the map so it stays tappable
 * above the surging list and never clips off the map edge.
 */
export function MapVenueDock({
  venue,
  energyLabel,
  chips = [],
  onView,
  onImHere,
  onKeepOpen,
}: MapVenueDockProps) {
  return (
    <div
      className="rounded-2xl border border-white/10 bg-[#1a1c21] p-2.5 shadow-lg"
      data-testid="map-venue-dock"
      role="region"
      aria-label={`Selected venue, ${venue.name}`}
      onMouseEnter={onKeepOpen}
      onFocusCapture={onKeepOpen}
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">
          {venue.name}
        </p>
        <span className="shrink-0 text-[12px] font-semibold text-muted-foreground">
          {energyLabel}
        </span>
      </div>
      {chips.length > 0 && <TrustPinChips chips={chips} className="mt-1.5" />}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={onView}
          aria-label={`View ${venue.name}`}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-primary px-3 text-[13px] font-semibold text-primary-foreground"
        >
          View venue
        </button>
        <button
          type="button"
          onClick={onImHere}
          aria-label={`I’m here at ${venue.name}`}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-white/15 px-3 text-[13px] font-semibold text-foreground"
        >
          I’m here
        </button>
      </div>
    </div>
  );
}
