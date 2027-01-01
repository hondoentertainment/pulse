import type { Venue, Pulse } from './types'
import { getEnergyLabel } from './pulse-engine'
import { Platform, isNative } from './platform'

/**
 * Sharing & Virality Engine
 *
 * Deep links, social media share cards, venue sharing,
 * and referral tracking.
 */

export interface ShareCard {
  title: string
  description: string
  imageText: string
  energyLabel: string
  energyColor: string
  score: number
  url: string
}

export interface ReferralInvite {
  id: string
  inviterId: string
  inviteCode: string
  createdAt: string
  acceptedByUserId?: string
  acceptedAt?: string
  status: 'pending' | 'accepted' | 'expired'
}

export interface ReferralStats {
  totalInvitesSent: number
  totalAccepted: number
  conversionRate: number
}

const ENERGY_COLORS: Record<string, string> = {
  Electric: '#E040FB',
  Buzzing: '#FF9800',
  Chill: '#4CAF50',
  Dead: '#607D8B',
}

export function getPublicAppOrigin(options: {
  env?: Record<string, string | undefined>
  locationOrigin?: string | null
} = {}): string {
  const env = options.env ?? (
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env
      : undefined
  ) ?? {}
  const locationOrigin = Object.prototype.hasOwnProperty.call(options, 'locationOrigin')
    ? options.locationOrigin
    : (typeof window !== 'undefined' ? window.location.origin : undefined)
  if (locationOrigin && /^https?:\/\//.test(locationOrigin)) {
    return locationOrigin.replace(/\/$/, '')
  }
  const fromEnv = env.VITE_PUBLIC_APP_URL
  if (fromEnv && /^https?:\/\//.test(fromEnv)) {
    return fromEnv.replace(/\/$/, '')
  }
  return 'https://pulse-chi-nine.vercel.app'
}

/**
 * Generate a deep link URL for a venue.
 */
export function getVenueDeepLink(
  venueId: string,
  baseUrl: string = getPublicAppOrigin(),
): string {
  return `${baseUrl.replace(/\/$/, '')}/venue/${venueId}`
}

export function getVenueSharePreviewUrl(
  venueId: string,
  baseUrl: string = getPublicAppOrigin(),
): string {
  return `${baseUrl.replace(/\/$/, '')}/api/share/venue?venueId=${encodeURIComponent(venueId)}`
}

export function getVenueShareOgImageUrl(
  venueId: string,
  baseUrl: string = getPublicAppOrigin(),
): string {
  return `${baseUrl.replace(/\/$/, '')}/api/share/og?venueId=${encodeURIComponent(venueId)}`
}

/** Landing used by crawlers + humans after a shared link. */
export function getVenueShareLandingPath(venueId: string): string {
  return `/venue/${venueId}?from=share`
}

/** “I'm here · open map” — focuses the home map on this pin. */
export { getImHereMapPath, parseHereVenueId, resolveImHereAction } from './im-here'

export interface ShareOgCard {
  title: string
  energyLine: string
  caption: string
  eyebrow: string
  cta: string
}

export function buildShareOgCard(input: {
  venueName: string
  energyLabel: string
  freshness?: string
  caption?: string
}): ShareOgCard {
  const freshness = input.freshness?.trim()
  const energyLine = freshness
    ? `${input.energyLabel} · ${freshness}`
    : input.energyLabel
  return {
    title: input.venueName,
    energyLine,
    caption: (input.caption ?? '').trim(),
    eyebrow: 'Someone shared a venue',
    cta: "I'm here · open map",
  }
}

/**
 * Generate a deep link URL for a pulse.
 */
export function getPulseDeepLink(
  pulseId: string,
  baseUrl: string = getPublicAppOrigin(),
): string {
  return `${baseUrl.replace(/\/$/, '')}/pulse/${encodeURIComponent(pulseId)}`
}

/**
 * Generate a share card for a venue.
 */
export function generateVenueShareCard(venue: Venue, rating?:{score:number|null; label:string}): ShareCard {
  const age=Date.now()-Date.parse(venue.lastPulseAt??'')
  const score=rating ? rating.score : age>=0 && age<5400000 ? venue.pulseScore : null
  const label=score===null ? 'Unknown' : rating?.label ?? getEnergyLabel(score).replace('Dead','Quiet')
  const detail=score===null?'No live signal':label+' · '+score+'/100'
  return {
    title: venue.name,
    description: [venue.category??'Venue',venue.city,detail].filter(Boolean).join(' · '),
    imageText: venue.name+'\n'+detail,
    energyLabel: label,
    energyColor: ENERGY_COLORS[label] ?? ENERGY_COLORS.Dead,
    score: score??0,
    url: getVenueSharePreviewUrl(venue.id),
  }
}

/**
 * Generate a share card for a pulse.
 */
export function generatePulseShareCard(pulse: Pulse, venue: Venue, username: string): ShareCard {
  const label = getEnergyLabel(venue.pulseScore)
  return {
    title: `${username} at ${venue.name}`,
    description: pulse.caption ?? `${label} energy right now`,
    imageText: `${venue.name}\n${pulse.energyRating.toUpperCase()}`,
    energyLabel: label,
    energyColor: ENERGY_COLORS[label] ?? ENERGY_COLORS.Dead,
    score: venue.pulseScore,
    url: getVenueSharePreviewUrl(venue.id),
  }
}

export function generateJustReviewedShareCard(venue: Venue, caption: string): ShareCard {
  const label = getEnergyLabel(venue.pulseScore)
  const snippet = caption.trim()
  return {
    title: `Just reviewed ${venue.name}`,
    description: snippet || `${label} right now on Pulse`,
    imageText: `${venue.name}\nJust reviewed · ${label}`,
    energyLabel: label,
    energyColor: ENERGY_COLORS[label] ?? ENERGY_COLORS.Dead,
    score: venue.pulseScore,
    url: getVenueSharePreviewUrl(venue.id),
  }
}

/**
 * Generate share text for Instagram/TikTok story.
 */
export function generateStoryShareText(venue: Venue): string {
  const label = getEnergyLabel(venue.pulseScore)
  const emoji = label === 'Electric' ? '⚡' : label === 'Buzzing' ? '🔥' : label === 'Chill' ? '😌' : '💀'
  return `${emoji} ${venue.name} is ${label} right now — ${venue.pulseScore}/100 on Pulse`
}

/**
 * Generate a branded energy card text (for image generation).
 */
export function generateEnergyCardData(venue: Venue): {
  venueName: string
  category: string
  city: string
  score: number
  label: string
  emoji: string
  color: string
  tagline: string
} {
  const label = getEnergyLabel(venue.pulseScore)
  const emojis: Record<string, string> = { Electric: '⚡', Buzzing: '🔥', Chill: '😌', Dead: '💀' }
  const taglines: Record<string, string> = {
    Electric: 'The energy is unreal',
    Buzzing: 'Things are heating up',
    Chill: 'Good vibes, low key',
    Dead: 'Pretty quiet right now',
  }
  return {
    venueName: venue.name,
    category: venue.category ?? 'Venue',
    city: venue.city ?? '',
    score: venue.pulseScore,
    label,
    emoji: emojis[label] ?? '💀',
    color: ENERGY_COLORS[label] ?? ENERGY_COLORS.Dead,
    tagline: taglines[label] ?? '',
  }
}

/**
 * Create a referral invite.
 */
export function createReferralInvite(inviterId: string): ReferralInvite {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)]
  }
  return {
    id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    inviterId,
    inviteCode: code,
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
}

/**
 * Accept a referral invite.
 */
export function acceptReferralInvite(invite: ReferralInvite, acceptorUserId: string): ReferralInvite {
  return {
    ...invite,
    acceptedByUserId: acceptorUserId,
    acceptedAt: new Date().toISOString(),
    status: 'accepted',
  }
}

/**
 * Calculate referral stats for a user.
 */
export function getReferralStats(invites: ReferralInvite[], userId: string): ReferralStats {
  const userInvites = invites.filter(i => i.inviterId === userId)
  const accepted = userInvites.filter(i => i.status === 'accepted').length
  return {
    totalInvitesSent: userInvites.length,
    totalAccepted: accepted,
    conversionRate: userInvites.length > 0 ? accepted / userInvites.length : 0,
  }
}

/**
 * Generate a native share payload (for Web Share API).
 */
export function buildNativeShareData(card: ShareCard): { title: string; text: string; url: string } {
  return {
    title: card.title,
    text: card.description,
    url: card.url,
  }
}

export type ShareVenueResult = 'shared' | 'copied' | 'cancelled' | 'failed'

/**
 * Guest-safe share from Tonight / map / venue using `/api/share/venue` + OG.
 */
export async function shareVenueFromSurface(
  venue: Venue,
  extras: {
    share?: (data: ShareData) => Promise<void>
    writeText?: (text: string) => Promise<void>
    canShare?: boolean
    url?: string
    title?: string
    text?: string
    clipboardText?: string
  } = {},
): Promise<ShareVenueResult> {
  const card = generateVenueShareCard(venue)
  const shareUrl = extras.url ?? card.url
  const payload = {
    ...buildNativeShareData(card),
    ...(extras.title ? { title: extras.title } : {}),
    ...(extras.text ? { text: extras.text } : {}),
    url: shareUrl,
  }
  if (!extras.share && extras.canShare === undefined && isNative()) {
    const shared = await Platform.share(payload)
    if (shared) return 'shared'
  }
  const shareFn = extras.share
    ?? (typeof navigator !== 'undefined' && typeof navigator.share === 'function'
      ? (data: ShareData) => navigator.share(data)
      : undefined)
  const canShare = extras.canShare
    ?? (typeof navigator !== 'undefined' && typeof navigator.share === 'function')
  if (canShare && shareFn) {
    try {
      await shareFn(payload)
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
    }
  }
  const writeText = extras.writeText
    ?? (typeof navigator !== 'undefined' && navigator.clipboard
      ? (text: string) => navigator.clipboard.writeText(text)
      : undefined)
  if (!writeText) return 'failed'
  try {
    await writeText(extras.clipboardText ?? shareUrl)
    return 'copied'
  } catch {
    return 'failed'
  }
}

/**
 * Copy-to-clipboard share text.
 */
export function buildClipboardShareText(card: ShareCard): string {
  return `${card.title} — ${card.description}\n${card.url}`
}
