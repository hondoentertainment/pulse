import { venueCoverUrl } from '@/lib/venue-cover';

export function VenueCoverPhoto({ venue }: { venue: unknown }) {
  const src = venueCoverUrl(venue);
  if (!src) return null;
  return (
    <div className="mb-3 aspect-[2/1] w-full overflow-hidden rounded-xl bg-card">
      <img
        src={src}
        alt=""
        width={800}
        height={400}
        decoding="async"
        fetchPriority="high"
        className="h-full w-full object-cover"
      />
    </div>
  );
}
