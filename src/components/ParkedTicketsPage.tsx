import { CaretLeft, Ticket } from '@phosphor-icons/react';

export function ParkedTicketsPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="min-h-screen bg-background pb-20">
      <div className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-lg">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            className="-ml-2 rounded-lg p-2 hover:bg-muted"
            aria-label="Back"
          >
            <CaretLeft size={24} />
          </button>
          <div className="flex items-center gap-2">
            <Ticket size={24} weight="fill" className="text-primary" />
            <h1 className="text-xl font-bold">Tickets</h1>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm text-muted-foreground">
          Ticketing is not available in this release. Saved plans and venue pages stay on Tonight
          and Map.
        </p>
      </div>
    </div>
  );
}
