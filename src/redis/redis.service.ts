import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis, { RedisOptions } from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private readonly JOIN_CODE_SET_KEY = 'community:join_codes';
  private hadError = false;
  private errorCount = 0;

  constructor() {
    // TLS stays on by default (production). REDIS_TLS=false is only for the local Docker Redis (.env.test).
    const useTls = process.env.REDIS_TLS !== 'false';
    const options: RedisOptions = {
      maxRetriesPerRequest: 2,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      connectTimeout: 10_000,
      retryStrategy: (attempt) => {
        this.logReconnect(attempt);
        return Math.min(attempt * 500, 30_000);
      },
      ...(useTls ? { tls: {} } : {}),
      username: process.env.REDIS_USERNAME,
      password: process.env.REDIS_PASSWORD,
    };

    if (process.env.REDIS_URL) {
      const url = useTls
        ? process.env.REDIS_URL.replace(/^redis:\/\//, 'rediss://')
        : process.env.REDIS_URL;
      this.client = new Redis(url, options);
    } else {
      this.client = new Redis({
        host: process.env.REDIS_HOST || '127.0.0.1',
        port: Number(process.env.REDIS_PORT) || 6379,
        db: Number(process.env.REDIS_DB) || 0,
        ...options,
      });
    }

    this.setupEventHandlers();
  }

  private logReconnect(attempt: number) {
    if (attempt <= 3 || attempt % 50 === 0) {
      this.logger.warn(
        `Redis: reconnect attempt #${attempt}${attempt > 3 ? ' (further attempts logged every 50th)' : ''}`,
      );
    }
  }

  private setupEventHandlers() {
    this.client.on('connect', () => {
      if (this.hadError) this.logger.log('Redis: reconnected');
      this.hadError = false;
      this.errorCount = 0;
    });
    this.client.on('ready', () => {
      console.log('[RedisService] Redis connection established');
      this.logger.log('Redis connection established');
    });
    this.client.on('end', () => this.logger.log('Redis: closed'));
    this.client.on('error', (err) => {
      this.errorCount += 1;
      if (!this.hadError || this.errorCount % 50 === 0) {
        this.logger.error(
          `Redis: error (${this.errorCount} since last healthy): ${err?.message ?? err}`,
        );
      }
      this.hadError = true;
    });
  }

  /** The underlying ioredis client, for callers that need commands this service does not wrap (Savers counters). */
  getClient(): Redis {
    return this.client;
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.client.ping();
      return true;
    } catch {
      return false;
    }
  }


  async isJoinCodeUsed(code: string): Promise<boolean> {
    return (await this.client.sismember(this.JOIN_CODE_SET_KEY, code)) === 1;
  }

  async resetJoinCodes(): Promise<void> {
    await this.client.del(this.JOIN_CODE_SET_KEY);
  }
async expire(key: string, ttlSeconds: number) {
  await this.client.expire(key, ttlSeconds);
}
  async releaseJoinCode(code: string): Promise<void> {
    await this.client.srem(this.JOIN_CODE_SET_KEY, code);
  }

  async addJoinCodes(codes: string[]): Promise<void> {
    if (!codes.length) return;
    await this.client.sadd(this.JOIN_CODE_SET_KEY, ...codes);
  }

  async set(key: string, value: any, ttlSeconds: number) {
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async get<T = any>(key: string): Promise<T | null> {
    const value = await this.client.get(key);
    return value ? JSON.parse(value) : null;
  }

  async del(key: string) {
    await this.client.del(key);
  }

  async setIfAbsent(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.client.set(
      key,
      value,
      'EX',
      ttlSeconds,
      'NX',
    );
    return result === 'OK';
  }

  async releaseLock(key: string, value: string): Promise<boolean> {
    const result = await this.client.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      1,
      key,
      value,
    );
    return Number(result) === 1;
  }

  async incr(key: string): Promise<number> {
    return this.client.incr(key);
  }

  async decr(key: string): Promise<number> {
    return this.client.decr(key);
  }

  async delByPattern(pattern: string): Promise<void> {
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await Promise.all(keys.map((key) => this.client.del(key)));
      }
    } while (cursor !== '0');
  }

  async setSession(sessionId: string, userId: string, ttlSeconds: number) {
    await this.client.set(
      `auth:session:${sessionId}`,
      userId,
      'EX',
      ttlSeconds,
    );
  }

  async getVersion(baseKey: string): Promise<number> {
    const v = await this.client.get(`${baseKey}:version`);
    if (!v) return 0;
    const parsed = Number(v);
    return isNaN(parsed) ? 0 : parsed;
  }

  async incrementVersion(baseKey: string) {
    return this.client.incr(`${baseKey}:version`);
  }

  async getVersioned<T>(baseKey: string) :Promise<T | null>{
    const version = await this.getVersion(baseKey);
    if(version === 0) return null;
    const data = await this.client.get(`${baseKey}:v${version}`);
    return data ? JSON.parse(data) : null
  }

  async setVersioned(baseKey:string,value:any,ttlSeconds:number):Promise<{oldVersion:number,newVersion:number}>{
    const oldVersion = await this.getVersion(baseKey)
    const newVersion = await this.incrementVersion(baseKey);
    await this.client.set(`${baseKey}:v${newVersion}`,JSON.stringify(value),'EX',ttlSeconds)
    await this.client.expire(`${baseKey}:version`, ttlSeconds)
    return{oldVersion,newVersion}
  }

  async deleteVersion(baseKey:string,version:number){
    await this.client.del(`${baseKey}:v${version}`)
  }



  async getSession(sessionId: string) {
    return this.client.get(`auth:session:${sessionId}`);
  }

  async deleteSession(sessionId: string) {
    return this.client.del(`auth:session:${sessionId}`);
  }

  async setOTP(email: string, otp: string, ttlSeconds: number = 600): Promise<void> {
    await this.client.set(`auth:otp:${email}`, otp, 'EX', ttlSeconds);
  }

  async getOTP(email: string): Promise<string | null> {
    return this.client.get(`auth:otp:${email}`);
  }

  async deleteOTP(email: string): Promise<void> {
    await this.client.del(`auth:otp:${email}`);
  }

  async setPendingSignup(email: string, data: any, ttlSeconds: number = 900): Promise<void> {
    await this.client.set(`auth:pending:${email}`, JSON.stringify(data), 'EX', ttlSeconds);
  }

  async getPendingSignup(email: string): Promise<any | null> {
    const data = await this.client.get(`auth:pending:${email}`);
    return data ? JSON.parse(data) : null;
  }

  async deletePendingSignup(email: string): Promise<void> {
    await this.client.del(`auth:pending:${email}`);
  }

  async incrementOTPRequests(email: string, ttlSeconds: number = 3600): Promise<number> {
    const key = `auth:otp:rate:${email}`;
    const count = await this.client.eval(
      `local count = redis.call('INCR', KEYS[1])
       if count == 1 then
         redis.call('EXPIRE', KEYS[1], ARGV[1])
       end
       return count`,
      1, key, String(ttlSeconds),
    ) as number;
    return count;
  }

  async getOTPRequestCount(email: string): Promise<number> {
    const count = await this.client.get(`auth:otp:rate:${email}`);
    return count ? parseInt(count, 10) : 0;
  }

  async resetOTPRequests(email: string): Promise<void> {
    await this.client.del(`auth:otp:rate:${email}`);
  }

  async addUserSession(userId: string, sessionId: string, ttlSeconds: number): Promise<void> {
    const key = `auth:user-sessions:${userId}`;
    await this.client.sadd(key, sessionId);
    await this.client.expire(key, ttlSeconds + 60);
  }

  async deleteAllUserSessions(userId: string): Promise<void> {
    const key = `auth:user-sessions:${userId}`;
    const sessionIds = await this.client.smembers(key);
    if (sessionIds.length > 0) {
      const pipeline = this.client.pipeline();
      for (const sid of sessionIds) {
        pipeline.del(`auth:session:${sid}`);
      }
      pipeline.del(key);
      await pipeline.exec();
    } else {
      await this.client.del(key);
    }
  }

  async incrementResetAttempts(email: string): Promise<number> {
    const key = `auth:reset-attempts:${email}`;
    const count = await this.client.eval(
      `local count = redis.call('INCR', KEYS[1])
       if count == 1 then
         redis.call('EXPIRE', KEYS[1], ARGV[1])
       end
       return count`,
      1, key, '900',
    ) as number;
    return count;
  }

  async deleteResetAttempts(email: string): Promise<void> {
    await this.client.del(`auth:reset-attempts:${email}`);
  }

  async setNX(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  async sAdd(key: string, ...members: string[]): Promise<number> {
    if (!members.length) return 0;
    return this.client.sadd(key, ...members);
  }

  async sRem(key: string, ...members: string[]): Promise<number> {
    if (!members.length) return 0;
    return this.client.srem(key, ...members);
  }

  async sMembers(key: string): Promise<string[]> {
    return this.client.smembers(key);
  }

  async sIsMember(key: string, member: string): Promise<boolean> {
    return (await this.client.sismember(key, member)) === 1;
  }

  async sCard(key: string): Promise<number> {
    return this.client.scard(key);
  }

  async getRaw(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.client.exists(key)) === 1;
  }

  async mGet(keys: string[]): Promise<(string | null)[]> {
    if (!keys.length) return [];
    return this.client.mget(...keys);
  }

  async setRaw(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds != null) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
