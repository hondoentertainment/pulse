/** Venue-shaped placeholder so the venue route doesn’t flash the map skeleton. */
export function VenuePageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading venue"
      aria-busy="true"
      className="mx-auto max-w-2xl space-y-3 px-4 pb-24 pt-6"
    >
      <div className="h-11 w-24 animate-pulse rounded-lg bg-muted" />
      <div className="aspect-[2/1] w-full animate-pulse rounded-xl bg-card" />
      <div className="h-9 w-2/3 animate-pulse rounded-lg bg-muted" />
      <div className="h-4 w-24 animate-pulse rounded bg-muted" />
      <div className="h-24 w-full animate-pulse rounded-2xl bg-card" />
      <div className="flex gap-2">
        <div className="h-12 flex-[2] animate-pulse rounded-[14px] bg-muted" />
        <div className="h-12 flex-1 animate-pulse rounded-[14px] bg-muted" />
      </div>
      <p className="sr-only">Loading venue</p>
    </div>
  );
}
