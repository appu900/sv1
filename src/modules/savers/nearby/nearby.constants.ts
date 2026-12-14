export const SAVERS_DISCOVERY_QUEUE = 'savers-discovery';
export const DISCOVERY_JOB = 'discovery-run';
/** Furthest anyone can ask for (preferences radiusKm max 25). */
export const MAX_RADIUS_M = 25_000;
/** A last-known location older than this is ignored (ARCHITECTURE §6). */
export const LAST_KNOWN_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** Fan-out batch (users per NotificationService.send; also per Redis gate call). */
export const DISCOVERY_BATCH = 500;
/** Repeat suppression per listing. */
export const LISTING_SET_TTL_S = 48 * 3600;
/** Daily counters outlive their local day in every timezone. */
export const DAY_COUNTER_TTL_S = 48 * 3600;
export const userIdChunk = 2_000;

export const notifiedSetKey = (listingId: string) => `savers:notif:listing:${listingId}`;
export const dayCounterKey = (userId: string, day: string) => `savers:notif:${userId}:${day}`;
/** BullMQ ids cannot contain ":". One deferred run per listing, slot and local day. */
export const discoveryJobId = (listingId: string, slot: string, day: string) =>
  `savers-disc-${listingId}-${slot}-${day}`;
