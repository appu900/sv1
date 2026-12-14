import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SaversSaving, SaversSavingDocument, SaversSavingLine } from '../../../database/schemas/savers-saving.schema';

export interface SavingInput {
  userId: string;
  orderId: string;
  currency: string;
  collectedAt: Date;
  lines: SaversSavingLine[];
  retailValueMinor: number;
  paidMinor: number;
  savedMinor: number;
  refundedMinor: number;
  /** Food recipient ≠ purchaser. */
  gift?: boolean;
}

/**
 * Amounts after `refundedMinor` (R-PST: a refund reduces what the order saved). Full refund → REVERSED (all 0); partial
 * → everything scaled by what was kept: paid − refunded, retail and saving by the same share. Pure, so a refund can be
 * recomputed from the originals any number of times, in any order.
 */
export function applyRefund(original: { retail: number; paid: number; saved: number }, refundedMinor: number) {
  const refunded = Math.max(0, refundedMinor);
  if (refunded <= 0 || original.paid <= 0) {
    return {
      retailValueMinor: original.retail,
      paidMinor: original.paid,
      savedMinor: original.saved,
      status: 'ACTIVE' as const,
    };
  }
  if (refunded >= original.paid)
    return { retailValueMinor: 0, paidMinor: 0, savedMinor: 0, status: 'REVERSED' as const };
  const kept = (original.paid - refunded) / original.paid;
  return {
    retailValueMinor: Math.round(original.retail * kept),
    paidMinor: original.paid - refunded,
    savedMinor: Math.round(original.saved * kept),
    status: 'REDUCED' as const,
  };
}

@Injectable()
export class SavingsRepository {
  constructor(@InjectModel(SaversSaving.name) private readonly model: Model<SaversSavingDocument>) {}

  /** One record per (food recipient, order); a replay changes nothing except a newer refund total. */
  async record(s: SavingInput): Promise<void> {
    const original = { retail: s.retailValueMinor, paid: s.paidMinor, saved: s.savedMinor };
    const bags = s.lines.filter((l) => l.kind === 'BAG').reduce((n, l) => n + l.quantity, 0);
    const items = s.lines.filter((l) => l.kind !== 'BAG').reduce((n, l) => n + l.quantity, 0);
    await this.model.updateOne(
      { userId: new Types.ObjectId(s.userId), orderId: s.orderId },
      {
        $setOnInsert: {
          userId: new Types.ObjectId(s.userId),
          orderId: s.orderId,
          currency: s.currency,
          collectedAt: s.collectedAt,
          lines: s.lines,
          originalRetailValueMinor: original.retail,
          originalPaidMinor: original.paid,
          originalSavedMinor: original.saved,
          bags,
          items,
          gift: s.gift === true,
          refundedMinor: 0,
          ...applyRefund(original, 0),
        },
      },
      { upsert: true },
    );
    if (s.refundedMinor > 0) await this.refund(s.orderId, s.refundedMinor);
  }

  /** Applies the highest refund total seen to every saving record of the order. */
  async refund(orderId: string, totalRefundedMinor: number): Promise<void> {
    const rows = await this.model.find({ orderId }).lean();
    for (const r of rows) {
      const refunded = Math.max(r.refundedMinor ?? 0, totalRefundedMinor);
      if (refunded === r.refundedMinor) continue;
      const next = applyRefund(
        { retail: r.originalRetailValueMinor, paid: r.originalPaidMinor, saved: r.originalSavedMinor },
        refunded,
      );
      // Guarded on the value read, so two refunds handled at once cannot lose the larger one.
      await this.model.updateOne(
        { _id: r._id, refundedMinor: r.refundedMinor ?? 0 },
        { $set: { ...next, refundedMinor: refunded } },
      );
    }
  }

  find(userId: string, orderId: string) {
    return this.model.findOne({ userId: new Types.ObjectId(userId), orderId }).lean();
  }
}
