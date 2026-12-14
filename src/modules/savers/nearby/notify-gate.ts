import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../redis/redis.service';
import { Candidate } from './nearby-candidates.repository';
import { dayCounterKey, DAY_COUNTER_TTL_S, LISTING_SET_TTL_S, notifiedSetKey } from './nearby.constants';

/**
 * Atomic per batch: skip users already told about this listing (48 h set), skip users at their daily cap, otherwise
 * count one and remember them. Runs in Redis as one script, so two runs for the same listing can never both send,
 * and a user's cap holds across listings processed at the same time.
 * KEYS[1] = listing set; KEYS[1+i] = user i's day counter. ARGV = setTtl, counterTtl, then (userId, max) pairs.
 */
const ADMIT = `
local out = {}
local n = #KEYS - 1
for i = 1, n do
  local uid = ARGV[1 + 2 * i]
  local max = tonumber(ARGV[2 + 2 * i])
  if redis.call('SISMEMBER', KEYS[1], uid) == 0 then
    local c = tonumber(redis.call('GET', KEYS[i + 1]) or '0')
    if c < max then
      redis.call('INCR', KEYS[i + 1])
      redis.call('EXPIRE', KEYS[i + 1], ARGV[2])
      redis.call('SADD', KEYS[1], uid)
      out[#out + 1] = uid
    end
  end
end
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return out
`;

@Injectable()
export class NotifyGate {
  constructor(private readonly redis: RedisService) {}

  /** Returns the users who may be sent this listing now (already counted). */
  async admit(listingId: string, day: string, batch: Candidate[]): Promise<string[]> {
    if (!batch.length) return [];
    const keys = [notifiedSetKey(listingId), ...batch.map((c) => dayCounterKey(c.userId, day))];
    const args: Array<string | number> = [LISTING_SET_TTL_S, DAY_COUNTER_TTL_S];
    for (const c of batch) args.push(c.userId, Math.max(1, Math.floor(c.maxPerDay)));
    const res = (await this.redis.getClient().eval(ADMIT, keys.length, ...keys, ...args)) as string[] | null;
    return res ?? [];
  }
}
