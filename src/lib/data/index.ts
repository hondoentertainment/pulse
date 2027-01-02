/**
 * Barrel for the data layer. Components should import from `@/lib/data`
 * rather than reaching into individual modules — keeps future refactors
 * (e.g. splitting venues into `venues/read.ts` + `venues/write.ts`) local.
 */

export * as VenueData from './venues';
export * as PulseData from './pulses';
export type { PulsePage } from './pulses';
export * as ReactionData from './reactions';
export * as CheckInData from './check-ins';
export * as FollowData from './follows';
export * as PresenceData from './presence';
export * as PulseReplyData from './pulse-replies';
export * as PulseAgreeData from './pulse-agrees';
export * as UserBlockData from './user-blocks';
export * as CrewTonightData from './crew-tonight';
export * as DoorPinData from './door-pins';
export * as NotificationData from './notifications';
export * as VenueClaimData from './venue-claims';
export * as VenueFollowData from './venue-follows';
export * as WebPushData from './web-push-subscriptions';
export {
  USE_SUPABASE_BACKEND,
  hasSupabaseEnv,
  resolveBackend,
  warnIfUsingMockBackend,
} from './config';
