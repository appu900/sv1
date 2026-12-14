/** BullMQ queue for svforb events and the jobs that follow from them (reminders, recovery). */
export const SAVERS_EVENTS_QUEUE = 'savers-events';
export const EVENTS_PATH = '/api/internal/savers/events';
/** CONTRACT §F / milestone V3: a batch has at most 100 events (svforb sends ≤ 50). */
export const MAX_EVENTS_PER_BATCH = 100;
export const EVENTS_BODY_LIMIT = '2mb';
export const EVENT_JOB_ATTEMPTS = 5;
export const EVENT_JOB_BACKOFF_MS = 2_000;
export const EVENT_WORKER_CONCURRENCY = 10;
/** One worker at a time per event; a crashed worker's lease expires and the event is picked up again. */
export const EVENT_LEASE_MS = 2 * 60_000;
/** Recovery sweep: re-enqueue PENDING receipts older than this (their job was lost, e.g. Redis restart). */
export const RECOVERY_AFTER_MS = 2 * 60_000;
export const RECOVERY_EVERY_MS = 5 * 60_000;
export const RECOVERY_BATCH = 500;

export const JOB = {
  EVENT: 'event',
  COLLECTION_OPENING: 'collection-opening',
  RECOVER: 'recover',
} as const;

export const eventJobId = (eventId: string) => `evt-${eventId}`;
export const collectionOpeningJobId = (orderId: string) => `savers-open-${orderId}`;
export const RECOVERY_SCHEDULER_ID = 'savers-events-recover';

export const SAVERS_DEEP_LINK = {
  order: (orderId: string) => `saveful://savers/orders/${encodeURIComponent(orderId)}`,
  offer: (listingId: string) => `saveful://savers/offer/${encodeURIComponent(listingId)}`,
};

/** V8 alerts: an event handled more than 2 min after it happened; a failed event job still failed after 10 min. */
export const EVENT_LAG_ALERT_MS = 2 * 60_000;
export const FAILED_JOB_ALERT_AFTER_MS = 10 * 60_000;
/** Failed jobs older than this are left to the `SAVERS_EVENT_FAILED` alert already raised (and the receipt row). */
export const FAILED_JOB_ALERT_WINDOW_MS = 24 * 3600_000;
