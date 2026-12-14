import { randomUUID } from 'crypto';
import { signedHeaders } from '../../../src/modules/savers/svforb/hmac';
import { EVENTS_PATH } from '../../../src/modules/savers/events/events.constants';

/** Signs an event batch exactly like svforb's Sv1EventsClient (path of SV1_EVENTS_URL, sha256 of the raw body). */
export function signBatch(
  raw: string,
  opts: { keyId?: string; secret?: string; now?: Date; nonce?: string; path?: string } = {},
): Record<string, string> {
  return {
    ...signedHeaders({
      keyId: opts.keyId ?? process.env.SVFORB_EVENTS_KEY_ID!,
      secret: opts.secret ?? process.env.SVFORB_EVENTS_HMAC_SECRET!,
      method: 'POST',
      pathWithQuery: opts.path ?? EVENTS_PATH,
      body: raw,
      now: opts.now ?? new Date(),
      nonce: opts.nonce,
    }),
    'Content-Type': 'application/json',
  };
}

type Envelope = {
  eventId?: string;
  type: string;
  occurredAt?: string;
  version?: number;
  data: Record<string, unknown>;
};

/** A fixture event (or a bare envelope fixture) with a NEW eventId (unless given) and overrides on `data`. */
export function envelope(base: Envelope, data: Record<string, unknown> = {}, eventId?: string): Required<Envelope> {
  return {
    eventId: eventId ?? randomUUID(),
    type: base.type,
    occurredAt: base.occurredAt ?? new Date().toISOString(),
    version: base.version ?? 1,
    data: { ...base.data, ...data },
  };
}

export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
  everyMs = 50,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
