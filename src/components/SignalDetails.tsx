import { computeVerifiedSignal, type VerifiedSignal } from '@/lib/verified-signal'
import type { Pulse, Venue } from '@/lib/types'
import { useCurrentTime } from '@/hooks/use-current-time'

export function SignalDetails({
  venue,
  pulses,
  signalInfo,
}: {
  venue: Venue
  pulses: Pulse[]
  signalInfo?: VerifiedSignal
}) {
  const now = useCurrentTime(30000).getTime()
  const info = signalInfo ?? computeVerifiedSignal(venue, pulses, now)
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label="Live energy">
      <h2 className="text-xl font-bold">
        {info.score == null ? 'No live signal' : info.label + ' · ' + info.score + '/100'}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {info.score == null
          ? 'No current energy reports. Crowd size is unknown.'
          : info.confidence +
            ' confidence · ' +
            info.count +
            ' reporters · ' +
            info.verified +
            ' location verified · ' +
            info.minutes +
            ' min ago'}
      </p>
      {info.score != null && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Why this score?</summary>
          The latest report per person counts for up to 90 minutes. Newer and location-verified reports carry
          more weight. Conflicting reports lower confidence.
        </details>
      )}
      {info.doorAge != null && (
        <p className="mt-2 text-sm">
          Door update · {info.doorAge} min ago ·{' '}
          {info.wait == null ? 'Wait unknown' : info.wait + ' min wait'} ·{' '}
          {info.cover == null ? 'Cover unknown' : '$' + info.cover + ' cover'}
        </p>
      )}
    </section>
  )
}
