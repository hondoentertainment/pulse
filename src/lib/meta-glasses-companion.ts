/**
 * Setup copy for phone-mirrored Pulse notifications on Meta glasses.
 * Not a Wearables SDK integration. Seattle only.
 */

export const META_GLASSES_COMPANION_COPY = {
  title: 'Meta glasses',
  body: 'Install Pulse on your phone and turn on Pulse notifications. Pair Ray-Ban glasses in the Meta AI app, then allow Pulse (or this browser) to mirror when Meta offers notification mirroring. Glasses see a Pulse event only after the phone gets the Web Push. Pulse stays Seattle-only.',
  quietHoursNote:
    'Surge quiet hours pause Electric alerts and friend here-now pushes. Your own I’m here glance still sends.',
} as const;
