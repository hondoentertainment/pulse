import { Lightning } from '@phosphor-icons/react';
import { formatTimeAgo } from '@/lib/pulse-engine';
import type { PulseWithUser } from '@/lib/types';

interface VenueActivityStreamProps {
  venueId: string;
  venueName: string;
  pulses?: PulseWithUser[];
}

export function VenueActivityStream({ venueId, pulses = [] }: VenueActivityStreamProps) {
  const recent = pulses
    .filter(pulse => pulse.venueId === venueId && !pulse.hiddenAt && !pulse.isPending)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 4);

  if (recent.length === 0) {
    return (
      <div className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Recent pulses
        </p>
        <p className="text-xs text-muted-foreground">No pulses at this venue yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        Recent pulses
      </p>
      <div className="space-y-0.5">
        {recent.map(pulse => {
          const name = pulse.user?.username?.trim() || 'Someone';
          const rating = pulse.energyRating ? ` rated it ${pulse.energyRating}` : ' posted a pulse';
          return (
            <div key={pulse.id} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
              <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-muted">
                <Lightning size={12} weight="fill" className="text-yellow-400" />
              </div>
              <span className="flex-1 truncate text-xs text-foreground/80">
                {name}
                {rating}
              </span>
              <span className="flex-shrink-0 font-mono text-[10px] text-muted-foreground">
                {formatTimeAgo(pulse.createdAt)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
