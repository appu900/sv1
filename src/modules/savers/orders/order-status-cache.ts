import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../../redis/redis.service';
import { SvforbOrderStatus } from '../svforb/svforb.types';

export const ORDER_STATUS_TTL_SECONDS = 2;
const keyFor = (orderId: string, userId: string) => `savers:order-status:v1:${orderId}:${userId}`;
/** Every per-user key cached for one order, so an event can drop them all without SCAN. */
const indexFor = (orderId: string) => `savers:order-status:v1:keys:${orderId}`;

/**
 * C10 polls `GET /savers/orders/:id/status` every 5 s; svforb is asked at most once per 2 s per order and user.
 * The value differs per user (`canSwipeNow` depends on the caller's authorisation), hence the per-user key. Events
 * (V3) and the user's own cancel / acknowledge call `invalidate(orderId)`. Redis down → no caching (fail open).
 * Works on any Redis version (no EXPIRE NX), because sv1's production Redis version is not pinned.
 */
@Injectable()
export class OrderStatusCache {
  private readonly logger = new Logger(OrderStatusCache.name);

  constructor(private readonly redis: RedisService) {}

  async get(orderId: string, userId: string): Promise<SvforbOrderStatus | null> {
    try {
      const raw = await this.redis.getClient().get(keyFor(orderId, userId));
      return raw ? (JSON.parse(raw) as SvforbOrderStatus) : null;
    } catch {
      return null;
    }
  }

  async set(orderId: string, userId: string, value: SvforbOrderStatus): Promise<void> {
    try {
      const key = keyFor(orderId, userId);
      await this.redis
        .getClient()
        .multi()
        .set(key, JSON.stringify(value), 'EX', ORDER_STATUS_TTL_SECONDS)
        .sadd(indexFor(orderId), key)
        .expire(indexFor(orderId), ORDER_STATUS_TTL_SECONDS * 5)
        .exec();
    } catch (e) {
      this.logger.warn(`order status cache set failed: ${(e as Error).name}`);
    }
  }

  async invalidate(orderId: string): Promise<void> {
    try {
      const client = this.redis.getClient();
      const keys = await client.smembers(indexFor(orderId));
      await client.del(indexFor(orderId), ...keys);
    } catch (e) {
      this.logger.warn(`order status cache invalidate failed: ${(e as Error).name}`);
    }
  }
}
