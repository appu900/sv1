import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RedisService } from '../../../redis/redis.service';

export const SAVERS_RATE_LIMIT = 'savers:rate-limit';

export interface RateLimitRule {
  /** Bucket name, e.g. `checkout`. */
  name: string;
  limit: number;
  windowSeconds: number;
}

/** Per-user fixed-window limit (checkout, collect, funnel events…). Apply with `@UseGuards(SaversRateLimitGuard)`. */
export const SaversRateLimit = (rule: RateLimitRule) => SetMetadata(SAVERS_RATE_LIMIT, rule);

/**
 * Counts per (rule, user, window) in Redis. Over the limit → 429. Redis down → allowed (fail open: the svforb side
 * still enforces stock, idempotency and its own limits, so an outage must not block buying).
 */
@Injectable()
export class SaversRateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<RateLimitRule | undefined>(SAVERS_RATE_LIMIT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rule) return true;
    const req = context.switchToHttp().getRequest<{ user?: { userId?: string } }>();
    const who = req.user?.userId ?? 'anon';
    const window = Math.floor(Date.now() / 1000 / rule.windowSeconds);
    const key = `savers:rl:${rule.name}:${who}:${window}`;
    let count: number;
    try {
      const client = this.redis.getClient();
      const res = await client
        .multi()
        .incr(key)
        .expire(key, rule.windowSeconds + 1)
        .exec();
      count = Number(res?.[0]?.[1] ?? 0);
    } catch {
      return true;
    }
    if (count > rule.limit) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'SAVERS_RATE_LIMITED',
          message: 'Too many requests. Please slow down.',
          details: { retryAfterSeconds: rule.windowSeconds },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
