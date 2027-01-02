import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Pulse, User, Venue } from '@/lib/types';
import {
  CaretLeft,
  Megaphone,
  Users,
  Disc,
  CurrencyDollar,
  ShieldCheck,
  Sparkle,
  CalendarBlank,
} from '@phosphor-icons/react';
import {
  buildOwnerDashboard,
  createAnnouncement,
  type VenueAnnouncement,
  type VenueClaim,
} from '@/lib/venue-owner';
import { getTonightLiveReviews, snippetCaption } from '@/lib/live-reviews';
import { isFeatureEnabled } from '@/lib/feature-flags';
import { VenueOwnerDashboard as VenueOwnerDashboardCard } from '@/components/VenueOwnerDashboard';
import {
  formatGuestListStatus,
  getVenueOperatorStatus,
  updateVenueOperatorStatus,
} from '@/lib/venue-operator-live';
import { listMyVenueClaims } from '@/lib/data/venue-claims';
import { publishVenueEvent } from '@/lib/data/events';
import { hasSupabaseConfig } from '@/lib/supabase';
import { toast } from 'sonner';

interface OwnerDashboardPageProps {
  currentUser: User;
  venues: Venue[];
  pulses: Pulse[];
  onBack: () => void;
}

export function OwnerDashboardPage({
  currentUser,
  venues,
  pulses,
  onBack,
}: OwnerDashboardPageProps) {
  const [claims, setClaims] = useState<VenueClaim[]>([]);
  const [claimsReady, setClaimsReady] = useState(!hasSupabaseConfig);
  const [eventTitle, setEventTitle] = useState('');
  const [eventStartsAt, setEventStartsAt] = useState('');
  const [publishingEvent, setPublishingEvent] = useState(false);

  useEffect(() => {
    if (!hasSupabaseConfig) {
      setClaims([]);
      setClaimsReady(true);
      return;
    }
    let cancelled = false;
    void listMyVenueClaims(currentUser.id)
      .then(rows => {
        if (!cancelled) {
          setClaims(rows);
          setClaimsReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setClaims([]);
          setClaimsReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const verifiedVenueIds = useMemo(
    () => new Set(claims.filter(claim => claim.status === 'verified').map(claim => claim.venueId)),
    [claims]
  );
  const managedVenues = useMemo(
    () => venues.filter(venue => verifiedVenueIds.has(venue.id)),
    [venues, verifiedVenueIds]
  );

  const [selectedVenueId, setSelectedVenueId] = useState<string>('');
  const [announcements, setAnnouncements] = useState<VenueAnnouncement[]>([]);

  useEffect(() => {
    if (!selectedVenueId && managedVenues[0]?.id) setSelectedVenueId(managedVenues[0].id);
  }, [managedVenues, selectedVenueId]);

  const selectedVenue =
    managedVenues.find(venue => venue.id === selectedVenueId) ?? managedVenues[0];
  const operatorStatus = selectedVenue ? getVenueOperatorStatus(selectedVenue.id) : null;
  const dashboard = selectedVenue ? buildOwnerDashboard(selectedVenue, pulses) : null;
  const activeAnnouncements = announcements.filter(
    announcement => announcement.venueId === selectedVenue?.id
  );
  const canPublish = Boolean(selectedVenue && verifiedVenueIds.has(selectedVenue.id));

  const publishUpdate = (
    updates: Parameters<typeof updateVenueOperatorStatus>[2],
    announcementTitle: string,
    announcementBody: string
  ) => {
    if (!selectedVenue || !canPublish) return;
    updateVenueOperatorStatus(selectedVenue.id, currentUser.id, updates);
    setAnnouncements(current => [
      createAnnouncement(
        selectedVenue.id,
        currentUser.id,
        announcementTitle,
        announcementBody,
        'special',
        undefined,
        4
      ),
      ...current,
    ]);
  };

  const handlePublishEvent = async () => {
    if (!selectedVenue || !canPublish) return;
    setPublishingEvent(true);
    try {
      await publishVenueEvent({
        venueId: selectedVenue.id,
        title: eventTitle,
        startsAt: eventStartsAt,
      });
      setEventTitle('');
      setEventStartsAt('');
      toast.success('Event published');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not publish this event');
    } finally {
      setPublishingEvent(false);
    }
  };

  if (!claimsReady) {
    return (
      <div className="min-h-screen bg-background pb-24">
        <div className="mx-auto max-w-2xl px-4 py-10 text-sm text-muted-foreground">
          Checking venue claims…
        </div>
      </div>
    );
  }

  if (!selectedVenue || !dashboard) {
    return (
      <div className="min-h-screen bg-background pb-24">
        <div className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-lg">
          <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
            <button onClick={onBack} className="rounded-lg p-2 hover:bg-muted" aria-label="Back">
              <CaretLeft size={24} />
            </button>
            <div className="flex-1">
              <h1 className="text-xl font-bold">Venue Operator</h1>
              <p className="text-xs text-muted-foreground">
                Live door updates and tonight events need a verified claim.
              </p>
            </div>
          </div>
        </div>
        <div className="mx-auto max-w-2xl space-y-3 px-4 py-6">
          <p className="text-sm text-muted-foreground">
            Claim a room from its venue page. After verification you can publish door notes and
            tonight events.
          </p>
          <Link to="/" className="inline-flex text-sm font-medium text-primary">
            Find a room to claim →
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-background pb-24">
      <div className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-lg">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <button onClick={onBack} className="rounded-lg p-2 hover:bg-muted">
            <CaretLeft size={24} />
          </button>
          <div className="flex-1">
            <h1 className="text-xl font-bold">Venue Operator</h1>
            <p className="text-xs text-muted-foreground">
              Publish door notes and tonight events for rooms you have claimed.
            </p>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <div className="rounded-xl border border-border bg-card p-4">
          <label className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Managed Venue
          </label>
          <select
            value={selectedVenueId}
            onChange={event => setSelectedVenueId(event.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          >
            {managedVenues.map(venue => (
              <option key={venue.id} value={venue.id}>
                {venue.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <QuickActionCard
            icon={<ShieldCheck size={18} weight="fill" className="text-primary" />}
            title="Guest List"
            subtitle={
              formatGuestListStatus(operatorStatus?.guestListStatus ?? null) ?? 'Not published yet'
            }
            actions={[
              {
                label: 'Open',
                onClick: () =>
                  publishUpdate(
                    { guestListStatus: 'open' },
                    'Guest list open',
                    'Walk-ins and list guests are both getting in smoothly.'
                  ),
              },
              {
                label: 'Limited',
                onClick: () =>
                  publishUpdate(
                    { guestListStatus: 'limited' },
                    'Guest list limited',
                    'Guest list is still moving, but capacity is tightening up.'
                  ),
              },
              {
                label: 'Closed',
                onClick: () =>
                  publishUpdate(
                    { guestListStatus: 'closed' },
                    'Guest list closed',
                    'Guest list is closed for the night. Tables and walk-ins only.'
                  ),
              },
            ]}
          />
          <QuickActionCard
            icon={<CurrencyDollar size={18} weight="fill" className="text-green-400" />}
            title="Table Minimum"
            subtitle={
              operatorStatus?.tableMinimum ? `$${operatorStatus.tableMinimum}` : 'No minimum posted'
            }
            actions={[
              {
                label: 'None',
                onClick: () =>
                  publishUpdate(
                    { tableMinimum: null },
                    'Tables open',
                    'No table minimum is being enforced right now.'
                  ),
              },
              {
                label: '$300',
                onClick: () =>
                  publishUpdate(
                    { tableMinimum: 300 },
                    'Tables from $300',
                    'Tables are currently starting around $300.'
                  ),
              },
              {
                label: '$500',
                onClick: () =>
                  publishUpdate(
                    { tableMinimum: 500 },
                    'Tables from $500',
                    'Premium table packages are starting around $500.'
                  ),
              },
            ]}
          />
          <QuickActionCard
            icon={<Disc size={18} weight="fill" className="text-purple-400" />}
            title="Music Update"
            subtitle={operatorStatus?.djStatus ?? 'No programming update yet'}
            actions={[
              {
                label: 'DJ on now',
                onClick: () =>
                  publishUpdate(
                    { djStatus: 'DJ on now' },
                    'DJ on now',
                    'The DJ is live and the room is ramping up.'
                  ),
              },
              {
                label: 'Headliner soon',
                onClick: () =>
                  publishUpdate(
                    { djStatus: 'Headliner in 30 min' },
                    'Headliner soon',
                    'Headliner hits in about 30 minutes.'
                  ),
              },
              {
                label: 'Open format',
                onClick: () =>
                  publishUpdate(
                    { djStatus: 'Open format till midnight' },
                    'Open format set',
                    'Open format set rolling till midnight.'
                  ),
              },
            ]}
          />
          <QuickActionCard
            icon={<Sparkle size={18} weight="fill" className="text-amber-400" />}
            title="Special Update"
            subtitle={operatorStatus?.special ?? 'No special published'}
            actions={[
              {
                label: 'Free before 11',
                onClick: () =>
                  publishUpdate(
                    { special: 'Free before 11 PM', doorNote: 'Best odds before 11:00 PM' },
                    'Free before 11',
                    'Guests can still get in free before 11 PM.'
                  ),
              },
              {
                label: 'Kitchen late',
                onClick: () =>
                  publishUpdate(
                    { special: 'Kitchen serving late menu' },
                    'Late menu live',
                    'The kitchen is serving the late-night menu.'
                  ),
              },
              {
                label: 'Fast line',
                onClick: () =>
                  publishUpdate(
                    { doorNote: 'Walk-ins still getting in' },
                    'Door moving fast',
                    'The line is moving faster than usual right now.'
                  ),
              },
            ]}
          />
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarBlank size={18} weight="fill" className="text-primary" />
            <h2 className="font-bold">Publish tonight’s event</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Only published rows appear on Scheduled. Empty stays empty.
          </p>
          <input
            value={eventTitle}
            onChange={event => setEventTitle(event.target.value)}
            placeholder="Event title"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          />
          <input
            type="datetime-local"
            value={eventStartsAt}
            onChange={event => setEventStartsAt(event.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={publishingEvent || !eventTitle.trim() || !eventStartsAt}
            onClick={() => {
              void handlePublishEvent();
            }}
            className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {publishingEvent ? 'Publishing…' : 'Publish event'}
          </button>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Megaphone size={18} weight="fill" className="text-accent" />
            <h2 className="font-bold">Live message preview</h2>
          </div>
          <div className="space-y-2 text-sm text-muted-foreground">
            {operatorStatus?.special && <p>{operatorStatus.special}</p>}
            {operatorStatus?.djStatus && <p>{operatorStatus.djStatus}</p>}
            {operatorStatus?.doorNote && <p>{operatorStatus.doorNote}</p>}
            {!operatorStatus?.special && !operatorStatus?.djStatus && !operatorStatus?.doorNote && (
              <p>No customer-facing update published yet.</p>
            )}
          </div>
        </div>

        {isFeatureEnabled('venueInbox') && (
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-bold">Tonight’s live reviews</h2>
            <p className="text-xs text-muted-foreground">
              Read-only preview. Full inbox at /venue/{selectedVenue.id}/inbox requires a verified
              claim or staff role.
            </p>
            {getTonightLiveReviews(pulses, selectedVenue.id).length === 0 ? (
              <p className="text-sm text-muted-foreground">No live reviews tonight yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {getTonightLiveReviews(pulses, selectedVenue.id)
                  .slice(0, 8)
                  .map(pulse => (
                    <li key={pulse.id}>
                      {pulse.energyRating} · {snippetCaption(pulse.caption, 120)}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        <VenueOwnerDashboardCard
          dashboard={dashboard}
          announcements={activeAnnouncements}
          onCreateAnnouncement={() =>
            publishUpdate(
              { special: 'New owner announcement live' },
              'Owner update',
              'Fresh update published for guests browsing tonight.'
            )
          }
        />

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2">
            <Users size={18} weight="fill" className="text-blue-400" />
            <h2 className="font-bold">Recent operator posts</h2>
          </div>
          <div className="space-y-2">
            {activeAnnouncements.slice(0, 5).map(announcement => (
              <div key={announcement.id} className="rounded-lg bg-background px-3 py-2">
                <p className="text-sm font-medium">{announcement.title}</p>
                <p className="text-xs text-muted-foreground">{announcement.body}</p>
              </div>
            ))}
            {activeAnnouncements.length === 0 && (
              <p className="text-sm text-muted-foreground">No operator posts yet for this venue.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function QuickActionCard({
  icon,
  title,
  subtitle,
  actions,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  actions: { label: string; onClick: () => void }[];
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex items-start gap-2">
        <div className="mt-0.5">{icon}</div>
        <div>
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {actions.map(action => (
          <button
            key={action.label}
            onClick={action.onClick}
            className="rounded-full border border-border px-3 py-1 text-xs hover:border-primary/40 hover:text-primary"
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}
