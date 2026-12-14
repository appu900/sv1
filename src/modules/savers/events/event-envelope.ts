import { BadRequestException } from '@nestjs/common';
import { MAX_EVENTS_PER_BATCH } from './events.constants';

/** CONTRACT §F envelope. */
export interface SaversEventEnvelope<D = Record<string, unknown>> {
  eventId: string;
  type: string;
  occurredAt: string | null;
  version: number | null;
  data: D;
}

const EVENT_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Parses `{ events: [...] }`. The batch itself must be well formed (else 400, nothing stored). Inside it, an event
 * with a usable `eventId` is always accepted (a malformed one is stored and skipped, so svforb never retries it
 * forever); one without a usable id cannot be acknowledged and is left out of `accepted`.
 */
export function parseBatch(body: unknown): { events: SaversEventEnvelope[]; unusable: number } {
  if (!isRecord(body) || !Array.isArray(body.events)) {
    throw new BadRequestException('Body must be { events: [...] }');
  }
  if (body.events.length > MAX_EVENTS_PER_BATCH) {
    throw new BadRequestException(`At most ${MAX_EVENTS_PER_BATCH} events per batch`);
  }
  const events: SaversEventEnvelope[] = [];
  const seen = new Set<string>();
  let unusable = 0;
  for (const raw of body.events) {
    if (!isRecord(raw) || typeof raw.eventId !== 'string' || !EVENT_ID.test(raw.eventId)) {
      unusable++;
      continue;
    }
    if (seen.has(raw.eventId)) continue; // the same event twice in one batch: once is enough
    seen.add(raw.eventId);
    const occurred =
      typeof raw.occurredAt === 'string' && !Number.isNaN(Date.parse(raw.occurredAt)) ? raw.occurredAt : null;
    events.push({
      eventId: raw.eventId,
      type: typeof raw.type === 'string' ? raw.type.slice(0, 100) : '',
      occurredAt: occurred,
      version: typeof raw.version === 'number' ? raw.version : null,
      data: isRecord(raw.data) ? raw.data : {},
    });
  }
  return { events, unusable };
}
