import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  SaversDelivery,
  SaversDeliveryDocument,
  SaversDeliveryStatus,
} from '../../../database/schemas/savers-delivery.schema';

const DUPLICATE_KEY = 11000;
/** A claim left SENDING this long (worker crashed mid-send) may be taken again. */
const STALE_CLAIM_MS = 5 * 60_000;

/**
 * Exactly-once-ish side effects per (source, channel, recipient). `once(key, send)`:
 * claim (insert SENDING) → send → mark SENT/NO_DEVICES/SKIPPED. Already claimed and finished → no-op. If `send`
 * throws, the claim is released so the job's retry sends it. Only a crash between "sent" and "marked" can repeat a
 * message, and only after STALE_CLAIM_MS.
 */
@Injectable()
export class DeliveriesService {
  constructor(@InjectModel(SaversDelivery.name) private readonly model: Model<SaversDeliveryDocument>) {}

  static key(source: string, channel: 'push' | 'email', userId: string): string {
    return `${source}:${channel}:${userId}`;
  }

  async once(key: string, send: () => Promise<SaversDeliveryStatus>): Promise<'DONE' | 'ALREADY'> {
    if (!(await this.claim(key))) return 'ALREADY';
    let status: SaversDeliveryStatus;
    try {
      status = await send();
    } catch (e) {
      await this.model.deleteOne({ key, status: 'SENDING' });
      throw e;
    }
    await this.model.updateOne({ key }, { $set: { status } });
    return 'DONE';
  }

  private async claim(key: string): Promise<boolean> {
    try {
      await this.model.create({ key, status: 'SENDING' });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code !== DUPLICATE_KEY) throw e;
    }
    const stale = await this.model.findOneAndUpdate(
      { key, status: 'SENDING', updatedAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } },
      { $set: { status: 'SENDING' } },
      { timestamps: true },
    );
    return !!stale;
  }
}
