import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useSupabaseAuth } from '@/hooks/use-supabase-auth';
import { useAppState } from '@/hooks/use-app-state';
import { useCurrentTime } from '@/hooks/use-current-time';
import { listMyVenueClaims } from '@/lib/data/venue-claims';
import { listMyVenueStaffRoles } from '@/lib/data/venue-staff';
import { publishVenueEvent } from '@/lib/data/events';
import { hasSupabaseConfig } from '@/lib/supabase';
import { readE2eVerifiedClaimVenueId } from '@/lib/e2e-claim-seed';
import { SignalDetails } from './SignalDetails';
import { CoastCitySwitcher } from './CoastCitySwitcher';

export function OwnerWorkspace() {
  const { session } = useSupabaseAuth();
  const id = session?.user.id;
  const { visibleVenues, moderatedPulses, coastCities, selectedMarketKey, setSelectedMarketKey } =
    useAppState();
  const now = useCurrentTime();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['my-managed-venues', id],
    enabled: !!id && hasSupabaseConfig,
    queryFn: async () => {
      const [claims, staff] = await Promise.all([
        listMyVenueClaims(id!),
        listMyVenueStaffRoles(id!),
      ]);
      return new Set([
        ...claims.filter(c => c.status === 'verified').map(c => c.venueId),
        ...staff.map(s => s.venueId),
      ]);
    },
  });
  const seededVenueId = readE2eVerifiedClaimVenueId();
  const managed = visibleVenues.filter(v => data?.has(v.id) || v.id === seededVenueId);
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
      <Link to="/profile">← Profile</Link>
      <h1 className="text-2xl font-bold">Venue dashboard</h1>
      <CoastCitySwitcher
        cities={coastCities}
        value={selectedMarketKey}
        onChange={setSelectedMarketKey}
      />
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
      {managed.map(v => (
        <section key={v.id} className="space-y-3">
          <h2 className="text-xl font-semibold">{v.name}</h2>
          <SignalDetails venue={v} pulses={moderatedPulses} />
          <p>
            {
              moderatedPulses.filter(
                p =>
                  p.venueId === v.id &&
                  !p.hiddenAt &&
                  !p.isPending &&
                  !p.uploadError &&
                  Date.parse(p.expiresAt) > now.getTime() &&
                  Date.parse(p.createdAt) > now.getTime() - 3600000
              ).length
            }{' '}
            reports in the last hour
          </p>
          <Link className="text-primary" to={'/venue/' + v.id + '/inbox'}>
            Manage reviews and replies →
          </Link>
          <OwnerEventForm venueId={v.id} />
        </section>
      ))}
    </div>
  );
}

function OwnerEventForm({ venueId }: { venueId: string }) {
  const { setEvents } = useAppState();
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [publishing, setPublishing] = useState(false);

  const handlePublish = async () => {
    setPublishing(true);
    try {
      if (!hasSupabaseConfig) {
        const start = new Date(startsAt);
        if (!title.trim() || !Number.isFinite(start.getTime())) {
          throw new Error('Add a title and start time');
        }
        setEvents(current => [
          ...(current ?? []),
          {
            id: `local-event-${Date.now()}`,
            venueId,
            createdByUserId: 'owner',
            title: title.trim(),
            description: '',
            category: 'other',
            startTime: start.toISOString(),
            endTime: start.toISOString(),
            rsvps: {},
            createdAt: new Date().toISOString(),
          },
        ]);
      } else {
        await publishVenueEvent({ venueId, title, startsAt });
      }
      setTitle('');
      setStartsAt('');
      toast.success('Event published');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not publish this event');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4">
      <h3 className="font-semibold">Publish tonight’s event</h3>
      <p className="text-xs text-muted-foreground">Only published rows appear on Scheduled.</p>
      <input
        value={title}
        onChange={event => setTitle(event.target.value)}
        placeholder="Event title"
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      />
      <input
        type="datetime-local"
        value={startsAt}
        onChange={event => setStartsAt(event.target.value)}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      />
      <button
        type="button"
        disabled={publishing || !title.trim() || !startsAt}
        onClick={() => {
          void handlePublish();
        }}
        className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
      >
        {publishing ? 'Publishing…' : 'Publish event'}
      </button>
    </div>
  );
}
