import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';

/**
 * Service-to-service signing (ARCHITECTURE §4, R-SEC-03), byte-for-byte the same as svforb
 * `src/modules/internal-api/hmac.ts`. Shared test vector: docs/savers/contracts/fixtures/hmac.json.
 *
 * signature = hex(HMAC-SHA256(secret, `${METHOD}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${sha256hex(rawBody)}`))
 */
export const HMAC_HEADER = {
  keyId: 'x-saveful-key-id',
  timestamp: 'x-saveful-timestamp',
  nonce: 'x-saveful-nonce',
  signature: 'x-saveful-signature',
  consumer: 'x-saveful-consumer',
  consumerName: 'x-saveful-consumer-name',
} as const;

/** |now − timestamp| allowed, in ms. */
export const HMAC_MAX_SKEW_MS = 300_000;
/** A nonce is remembered for twice the skew window, so a replay is caught while its timestamp is still valid. */
export const HMAC_NONCE_TTL_SECONDS = 600;

export function sha256Hex(body: Buffer | string): string {
  return createHash('sha256').update(body).digest('hex');
}

export function canonicalString(
  method: string,
  pathWithQuery: string,
  timestamp: string,
  nonce: string,
  bodySha256: string,
): string {
  return `${method.toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${bodySha256}`;
}

export function hmacHex(secret: string, canonical: string): string {
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

/** Constant-time comparison of two hex signatures; false for anything that is not 64 hex chars. */
export function signatureMatches(expectedHex: string, givenHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(givenHex)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(givenHex.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SignInput {
  keyId: string;
  secret: string;
  method: string;
  pathWithQuery: string;
  body: Buffer | string;
  now: Date;
  nonce?: string;
}

/** Headers for an outgoing signed request (names as in ARCHITECTURE §4). */
export function signedHeaders(input: SignInput): Record<string, string> {
  const timestamp = String(input.now.getTime());
  const nonce = input.nonce ?? randomUUID();
  const signature = hmacHex(
    input.secret,
    canonicalString(input.method, input.pathWithQuery, timestamp, nonce, sha256Hex(input.body)),
  );
  return {
    'X-Saveful-Key-Id': input.keyId,
    'X-Saveful-Timestamp': timestamp,
    'X-Saveful-Nonce': nonce,
    'X-Saveful-Signature': signature,
  };
}
