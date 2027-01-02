import { Link } from 'react-router-dom';
import { CaretLeft, Trophy } from '@phosphor-icons/react';
import type { Pulse, Venue } from '@/lib/types';
import { listPersonalChallenges } from '@/lib/personal-challenges';

export function PersonalChallengesPage({
  currentUserId,
  pulses,
  followedVenueIds,
  venues,
  onBack,
}: {
  currentUserId: string;
  pulses: Pulse[];
  followedVenueIds: readonly string[];
  venues: Venue[];
  onBack: () => void;
}) {
  const challenges = listPersonalChallenges(currentUserId, pulses, followedVenueIds, venues);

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
            <Trophy size={24} weight="fill" className="text-primary" />
            <h1 className="text-xl font-bold">Challenges</h1>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-2xl space-y-3 px-4 py-4">
        <p className="text-sm text-muted-foreground">
          Progress comes from your own pulses and follows.
        </p>
        {challenges.map(challenge => (
          <article key={challenge.id} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">{challenge.title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{challenge.description}</p>
              </div>
              <p className="text-sm font-medium">
                {challenge.progress}/{challenge.goal}
              </p>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary"
                style={{ width: `${Math.round((challenge.progress / challenge.goal) * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {challenge.complete ? 'Complete' : 'Keep going from Tonight or a venue page.'}
            </p>
            {!challenge.complete && (
              <Link to="/" className="mt-2 inline-flex text-sm font-medium text-primary">
                Open Tonight →
              </Link>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
