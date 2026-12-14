import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  SaversEventReceipt,
  SaversEventReceiptDocument,
  SaversReceiptStatus,
} from '../../../database/schemas/savers-event-receipt.schema';
import { EVENT_LEASE_MS, RECOVERY_BATCH } from './events.constants';
import { SaversEventEnvelope } from './event-envelope';

export interface StoredEvent {
  eventId: string;
  status: SaversReceiptStatus;
}

@Injectable()
export class EventReceiptsRepository {
  constructor(@InjectModel(SaversEventReceipt.name) private readonly model: Model<SaversEventReceiptDocument>) {}

  /**
   * Stores every event once (unique eventId), before any side effect. Returns the stored state of each: new rows are
   * PENDING; a redelivery returns the existing row's status unchanged.
   */
  async store(events: SaversEventEnvelope[], now: Date): Promise<StoredEvent[]> {
    if (!events.length) return [];
    await this.model.bulkWrite(
      events.map((e) => ({
        updateOne: {
          filter: { eventId: e.eventId },
          update: {
            $setOnInsert: {
              eventId: e.eventId,
              type: e.type,
              occurredAt: e.occurredAt ? new Date(e.occurredAt) : null,
              version: e.version,
              data: e.data,
              status: 'PENDING',
              receivedAt: now,
              processedAt: null,
              leaseUntil: null,
              attempts: 0,
              error: null,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    const rows = await this.model
      .find({ eventId: { $in: events.map((e) => e.eventId) } }, { eventId: 1, status: 1, _id: 0 })
      .lean<StoredEvent[]>();
    return rows;
  }

  /** Takes the event for one worker (lease); null when it is done, skipped or another worker holds it. */
  async lease(eventId: string, now: Date): Promise<(SaversEventReceipt & { data?: Record<string, unknown> }) | null> {
    return this.model
      .findOneAndUpdate(
        {
          eventId,
          status: { $in: ['PENDING', 'FAILED'] },
          $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }],
        },
        { $set: { leaseUntil: new Date(now.getTime() + EVENT_LEASE_MS) }, $inc: { attempts: 1 } },
        { new: true },
      )
      .lean<SaversEventReceipt>();
  }

  /** Done: the payload is dropped (it carries consumer refs and order details). */
  async finish(eventId: string, status: 'PROCESSED' | 'SKIPPED', reason: string | null, now: Date): Promise<void> {
    await this.model.updateOne(
      { eventId },
      { $set: { status, processedAt: now, leaseUntil: null, error: reason }, $unset: { data: 1 } },
    );
  }

  /** A failed attempt: the job retries (BullMQ backoff); `final` marks it FAILED for the alert and the sweep. */
  async fail(eventId: string, error: string, final: boolean): Promise<void> {
    await this.model.updateOne(
      { eventId },
      { $set: { leaseUntil: null, error: error.slice(0, 500), ...(final ? { status: 'FAILED' } : {}) } },
    );
  }

  /** PENDING rows whose job may have been lost. */
  async stalePending(olderThan: Date): Promise<string[]> {
    const rows = await this.model
      .find({ status: 'PENDING', receivedAt: { $lt: olderThan } }, { eventId: 1, _id: 0 })
      .sort({ receivedAt: 1 })
      .limit(RECOVERY_BATCH)
      .lean<Array<{ eventId: string }>>();
    return rows.map((r) => r.eventId);
  }
}
