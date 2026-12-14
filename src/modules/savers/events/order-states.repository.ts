import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  SaversOrderState,
  SaversOrderStateDoc,
  SaversOrderStateDocument,
  SaversOrderStateLine,
} from '../../../database/schemas/savers-order-state.schema';

export type OrderStateRow = SaversOrderStateDoc & { _id: Types.ObjectId };

/** Terminal states: once here, an order never goes back to PAID (late `paid` events only fill in details). */
export const FINAL_STATES: readonly SaversOrderState[] = ['COLLECTED', 'NO_SHOW', 'CANCELLED', 'REFUNDED'];

export interface CollectedDetails {
  foodRecipientUserId: Types.ObjectId | null;
  receiptAckRequired: boolean | null;
}

export interface PaidDetails {
  purchaserUserId: Types.ObjectId | null;
  reference: string | null;
  fulfilmentType: string | null;
  siteName: string | null;
  siteTimezone: string | null;
  collectionStart: Date | null;
  collectionEnd: Date | null;
  currency: string | null;
  totalMinor: number | null;
  savingMinor: number | null;
  lines: SaversOrderStateLine[];
  paidAt: Date;
}

@Injectable()
export class OrderStatesRepository {
  constructor(@InjectModel(SaversOrderStateDoc.name) private readonly model: Model<SaversOrderStateDocument>) {}

  find(orderId: string): Promise<OrderStateRow | null> {
    return this.model.findOne({ orderId }).lean<OrderStateRow>();
  }

  /**
   * `paid`: fills every detail it carries (only where still empty, so it never overwrites what a later event set)
   * and returns the row as it was BEFORE (null = first time sv1 hears of the order).
   */
  async recordPaid(orderId: string, d: PaidDetails): Promise<OrderStateRow | null> {
    return this.fill(orderId, d);
  }

  /** "I received my food" (V4). Returns the row after. */
  async markAcknowledged(orderId: string, at: Date): Promise<OrderStateRow | null> {
    await this.model.updateOne({ orderId }, { $setOnInsert: { orderId, state: 'PAID' } }, { upsert: true });
    // Not $min: the stored default is null, and null sorts below every date, so $min would keep null.
    await this.model.updateOne({ orderId, receiptAcknowledgedAt: null }, { $set: { receiptAcknowledgedAt: at } });
    return this.find(orderId);
  }

  async setKitchenAdded(orderId: string, at: Date): Promise<void> {
    await this.model.updateOne({ orderId, kitchenAddedAt: null }, { $set: { kitchenAddedAt: at } });
  }

  /**
   * Fills details only where still empty (any event may come first; none overwrites another). Returns the row as it
   * was before (null = first time sv1 hears of the order).
   */
  async fill(orderId: string, d: Partial<PaidDetails & CollectedDetails>): Promise<OrderStateRow | null> {
    const before = await this.model
      .findOneAndUpdate({ orderId }, { $setOnInsert: { orderId, state: 'PAID' } }, { upsert: true, new: false })
      .lean<OrderStateRow>();
    const fill: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) {
      const current = before?.[k as keyof OrderStateRow];
      if (
        v !== null &&
        v !== undefined &&
        (current === null || current === undefined || (Array.isArray(current) && !current.length))
      ) {
        fill[k] = v;
      }
    }
    if (Object.keys(fill).length) await this.model.updateOne({ orderId }, { $set: fill });
    return before;
  }

  /**
   * Moves the order to a final state (first final state wins, except REFUNDED, which follows CANCELLED or a
   * collected order's refund). Returns the row before the change.
   */
  async markFinal(
    orderId: string,
    state: Exclude<SaversOrderState, 'PAID'>,
    at: Date,
    extra: Partial<Pick<SaversOrderStateDoc, 'purchaserUserId'>> = {},
  ): Promise<OrderStateRow | null> {
    const atField = { COLLECTED: 'collectedAt', NO_SHOW: 'noShowAt', CANCELLED: 'cancelledAt', REFUNDED: null }[state];
    const before = await this.model
      .findOneAndUpdate({ orderId }, { $setOnInsert: { orderId, state: 'PAID' } }, { upsert: true, new: false })
      .lean<OrderStateRow>();
    const current = before?.state ?? 'PAID';
    const set: Record<string, unknown> = {};
    if (current === 'PAID' || (state === 'REFUNDED' && current === 'CANCELLED')) set.state = state;
    if (atField && !before?.[atField as keyof OrderStateRow]) set[atField] = at;
    if (extra.purchaserUserId && !before?.purchaserUserId) set.purchaserUserId = extra.purchaserUserId;
    if (Object.keys(set).length) await this.model.updateOne({ orderId }, { $set: set });
    return before;
  }

  /** Highest refunded total wins (refund events may arrive out of order). Returns the previous value. */
  async recordRefund(orderId: string, totalRefundedMinor: number): Promise<number> {
    const before = await this.model
      .findOneAndUpdate(
        { orderId },
        { $setOnInsert: { orderId, state: 'PAID' }, $max: { refundedMinor: totalRefundedMinor } },
        { upsert: true, new: false },
      )
      .lean<OrderStateRow>();
    return before?.refundedMinor ?? 0;
  }
}
