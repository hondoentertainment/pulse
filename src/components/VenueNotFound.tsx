interface VenueNotFoundProps {
  onBack: () => void;
}

export function VenueNotFound({ onBack }: VenueNotFoundProps) {
  return (
    <div
      className="mx-auto flex min-h-[70vh] max-w-2xl flex-col items-center justify-center gap-3 px-6 text-center"
      role="status"
    >
      <h1 className="text-[22px] font-bold text-foreground">Venue not found</h1>
      <p className="max-w-xs text-sm text-muted-foreground">
        This link doesn’t match a room on the map.
      </p>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
      >
        Back to map
      </button>
    </div>
  );
}
