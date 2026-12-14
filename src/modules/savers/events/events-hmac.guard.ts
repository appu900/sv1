import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { RedisService } from '../../../redis/redis.service';
import { SaversConfig } from '../common/savers.config';
import { internalAuthInvalid } from '../common/savers.errors';
import {
  canonicalString,
  HMAC_HEADER,
  HMAC_MAX_SKEW_MS,
  HMAC_NONCE_TTL_SECONDS,
  hmacHex,
  sha256Hex,
  signatureMatches,
} from '../svforb/hmac';
import { RequestWithRawBody } from './events-body';

const header = (req: Request, name: string): string | undefined => {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Verifies svforb's signature on event batches (ARCHITECTURE §4, the same scheme sv1 uses towards svforb):
 * key id = SVFORB_EVENTS_KEY_ID → timestamp within ±300 s → signature over METHOD, path (as svforb signed it: the
 * path of its SV1_EVENTS_URL), timestamp, nonce and sha256(raw body), compared in constant time → nonce unused
 * (Redis SET NX, 10 min; checked last so a forged request cannot burn a real nonce). Any failure: 401
 * `INTERNAL_AUTH_INVALID`, logged with the reason only (never a header value). Redis down → refused (fail closed).
 */
@Injectable()
export class SaversEventsHmacGuard implements CanActivate {
  private readonly logger = new Logger(SaversEventsHmacGuard.name);
  now: () => number = () => Date.now();

  constructor(
    private readonly config: SaversConfig,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & RequestWithRawBody>();
    const keyId = header(req, HMAC_HEADER.keyId);
    const timestamp = header(req, HMAC_HEADER.timestamp);
    const nonce = header(req, HMAC_HEADER.nonce);
    const signature = header(req, HMAC_HEADER.signature);
    const expectedKeyId = this.config.eventsKeyId;
    const secret = this.config.eventsSecret;

    if (!expectedKeyId || !secret) return this.deny('receiver not configured');
    if (!keyId || !timestamp || !nonce || !signature) return this.deny('missing header');
    if (keyId !== expectedKeyId) return this.deny('unknown key id');
    if (!/^\d{1,16}$/.test(timestamp)) return this.deny('bad timestamp');
    if (Math.abs(this.now() - Number(timestamp)) > HMAC_MAX_SKEW_MS) return this.deny('stale timestamp');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(nonce) || !/^[0-9a-f]{64}$/i.test(signature)) return this.deny('bad format');

    const raw = req.rawBody ?? Buffer.alloc(0);
    const path = req.originalUrl ?? req.url;
    const expected = hmacHex(secret, canonicalString(req.method, path, timestamp, nonce, sha256Hex(raw)));
    if (!signatureMatches(expected, signature)) return this.deny('bad signature');

    let fresh: boolean;
    try {
      fresh =
        (await this.redis
          .getClient()
          .set(`savers:events:nonce:${keyId}:${nonce}`, '1', 'EX', HMAC_NONCE_TTL_SECONDS, 'NX')) === 'OK';
    } catch {
      return this.deny('nonce store unavailable');
    }
    if (!fresh) return this.deny('replayed nonce');
    return true;
  }

  private deny(reason: string): never {
    this.logger.warn(JSON.stringify({ msg: 'savers events refused', reason, alert: 'SAVERS_EVENTS_AUTH' }));
    throw internalAuthInvalid();
  }
}
