import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { RedisService } from '../../../redis/redis.service';
import { SvforbCard, SvforbDiscoverQuery, SvforbPage } from '../svforb/svforb.types';

export const DISCOVER_CACHE_TTL_SECONDS = 30;

/** Rounds a coordinate to 3 decimal places (~110 m), the discover cache granularity (V1 task 6). */
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * The cache key for a discover query: every filter + page, with the point rounded to 3 dp. It never contains the
 * user (cards are shared between users; `isFavourite` is applied after the cache).
 */
export function discoverCacheKey(q: SvforbDiscoverQuery): string {
  const norm: Record<string, unknown> = {};
  for (const k of Object.keys(q).sort()) {
    const v = (q as unknown as Record<string, unknown>)[k];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    norm[k] = Array.isArray(v) ? [...(v as string[])].sort() : v;
  }
  const digest = createHash('sha1').update(JSON.stringify(norm)).digest('hex');
  return `savers:discover:v1:${digest}`;
}

/** Redis read-through cache for discover (30 s). Redis down → straight to svforb. */
@Injectable()
export class DiscoverCache {
  private readonly logger = new Logger('SaversDiscoverCache');

  constructor(private readonly redis: RedisService) {}

  async getOrLoad(
    q: SvforbDiscoverQuery,
    load: () => Promise<SvforbPage<SvforbCard>>,
  ): Promise<SvforbPage<SvforbCard>> {
    const key = discoverCacheKey(q);
    try {
      const hit = await this.redis.get<SvforbPage<SvforbCard>>(key);
      if (hit) return hit;
    } catch (e) {
      this.logger.warn(`discover cache read failed: ${(e as Error).message}`);
    }
    const fresh = await load();
    this.redis
      .set(key, fresh, DISCOVER_CACHE_TTL_SECONDS)
      .catch((e: Error) => this.logger.warn(`discover cache write failed: ${e.message}`));
    return fresh;
  }
}
