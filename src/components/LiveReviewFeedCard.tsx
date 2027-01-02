import { ENERGY_CONFIG, type EnergyRating } from '@/lib/types';
import { relativeReviewTime, snippetCaption } from '@/lib/live-reviews';
import type { TrustChip } from '@/lib/trust-glance';
import { cn } from '@/lib/utils';
import { PulseActionRow } from '@/components/ux/PulseActionRow';
import { TimelineAvatar } from '@/components/ux/TimelineAvatar';
import { TrustPinChips } from '@/components/TrustPinChips';
import { SignalPill } from '@/components/ux/SignalPill';
import { toneForEnergy } from '@/lib/signal-tone';

interface LiveReviewFeedCardProps {
  energyRating: EnergyRating;
  createdAt: string;
  caption?: string;
  unverified?: boolean;
  as?: 'button' | 'article';
  onClick?: () => void;
  className?: string;
  displayName?: string;
  handle?: string;
  avatarUrl?: string;
  boostCount?: number;
  onBoost?: () => void;
  onReply?: () => void;
  onShare?: () => void;
  trustChips?: TrustChip[];
  /** Card matches the Figma live-now row: energy pill, age, caption. */
  variant?: 'timeline' | 'card';
}

export function LiveReviewFeedCard({
  energyRating,
  createdAt,
  caption,
  unverified = false,
  as = 'article',
  onClick,
  className,
  displayName,
  handle,
  avatarUrl,
  boostCount,
  onBoost,
  onReply,
  onShare,
  trustChips,
  variant = 'timeline',
}: LiveReviewFeedCardProps) {
  const energy = ENERGY_CONFIG[energyRating];
  const name = displayName || energy.label;
  const metaHandle = handle ?? `@${energyRating}`;
  const body = snippetCaption(caption, 200) || 'On-site energy';

  if (variant === 'card') {
    return (
      <article className={cn('rounded-2xl border border-border bg-card p-3.5', className)}>
        <div className="flex items-center justify-between gap-2">
          <SignalPill tone={toneForEnergy(energyRating)}>{energy.label}</SignalPill>
          <span className="text-[12px] text-muted-foreground">{relativeReviewTime(createdAt)}</span>
        </div>
        {as === 'button' ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={body}
            className="mt-2 block w-full text-left text-[14px] text-foreground"
          >
            {body}
          </button>
        ) : (
          <p className="mt-2 text-[14px] text-foreground">{body}</p>
        )}
        {unverified && <p className="mt-1 text-[12px] text-muted-foreground">Unverified</p>}
        {trustChips && trustChips.length > 0 && (
          <TrustPinChips chips={trustChips} className="mt-1.5" />
        )}
      </article>
    );
  }

  const meta = (
    <>
      <div className="flex min-w-0 items-baseline gap-1">
        <span className="truncate text-[15px] font-bold text-foreground">{name}</span>
        <span className="truncate text-[15px] text-muted-foreground">{metaHandle}</span>
        <span className="shrink-0 text-[15px] text-muted-foreground">
          · {relativeReviewTime(createdAt)}
        </span>
      </div>
      <p className="mt-0.5 text-[15px] leading-5 text-foreground">{body}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-foreground">
          {energy.label}
        </span>
        <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
          {unverified ? 'Unverified' : 'Verified'}
        </span>
      </div>
      {trustChips && trustChips.length > 0 && (
        <TrustPinChips chips={trustChips} className="mt-1.5" />
      )}
    </>
  );

  return (
    <article className={cn('flex gap-3 border-b border-border px-0 py-3', className)}>
      <TimelineAvatar name={name} src={avatarUrl} />
      <div className="min-w-0 flex-1">
        {as === 'button' ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={body}
            className="block w-full text-left"
          >
            {meta}
          </button>
        ) : (
          <div>{meta}</div>
        )}
        <PulseActionRow
          boostCount={boostCount}
          onBoost={onBoost}
          onReply={onReply ?? onClick}
          onShare={onShare ?? onClick}
        />
      </div>
    </article>
  );
}
