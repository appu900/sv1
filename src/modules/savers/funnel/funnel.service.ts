import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  SaversFunnelEvent,
  SaversFunnelSource,
  SaversFunnelType,
} from '../../../database/schemas/savers-funnel-event.schema';
import { RedisService } from '../../../redis/redis.service';

/** Views repeated within this window (pagination, filter changes, re-opening an offer) are stored once. */
export const FUNNEL_DEDUPE_S = 5 * 60;

export interface FunnelExtra {
  listingId?: string | null;
  notificationType?: string | null;
  source?: SaversFunnelSource | null;
}

/**
 * R-RPT-13 funnel capture. `record` never throws and is not awaited by callers' responses: a failed write is logged
 * and the user request carries on. View-type events are de-duplicated per user (and listing) for 5 minutes in Redis.
 */
@Injectable()
export class FunnelService {
  private readonly logger = new Logger(FunnelService.name);

  constructor(
    @InjectModel(SaversFunnelEvent.name) private readonly model: Model<SaversFunnelEvent>,
    private readonly redis: RedisService,
  ) {}

  /** Fire-and-forget: returns at once; the write happens in the background. */
  record(userId: string, type: SaversFunnelType, extra: FunnelExtra = {}): void {
    void this.write(userId, type, extra, new Date());
  }

  /** Awaitable form (for event handlers and specs). Resolves to whether a row was written; never rejects. */
  async write(userId: string, type: SaversFunnelType, extra: FunnelExtra, at: Date): Promise<boolean> {
    try {
      if (!Types.ObjectId.isValid(userId)) return false;
      if (type === 'DISCOVER_VIEWED' || type === 'LISTING_VIEWED') {
        const key = `savers:funnel:${userId}:${type}:${extra.listingId ?? '-'}`;
        const first = await this.redis.getClient().set(key, '1', 'EX', FUNNEL_DEDUPE_S, 'NX');
        if (first !== 'OK') return false;
      }
      await this.model.create({
        userId: new Types.ObjectId(userId),
        type,
        listingId: extra.listingId ?? null,
        notificationType: extra.notificationType ?? null,
        source: extra.source ?? null,
        at,
      });
      return true;
    } catch (e) {
      this.logger.warn(JSON.stringify({ msg: 'savers funnel write failed', type, error: (e as Error).message }));
      return false;
    }
  }
}
