import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export const SAVERS_RECEIPT_STATUSES = ['PENDING', 'PROCESSED', 'SKIPPED', 'FAILED'] as const;
export type SaversReceiptStatus = (typeof SAVERS_RECEIPT_STATUSES)[number];
/** Receipts are the dedupe record for svforb events; svforb never redelivers anywhere near this old. */
export const SAVERS_RECEIPT_TTL_SECONDS = 180 * 24 * 3600;

/**
 * One row per svforb event (CONTRACT §F). Inserted BEFORE any side effect; the unique `eventId` makes a redelivery a
 * no-op. `data` is kept only until the event is handled (then unset: it carries consumer refs and order details).
 */
@Schema({ collection: 'savers_event_receipts', versionKey: false })
export class SaversEventReceipt {
  @Prop({ required: true })
  eventId: string;

  @Prop({ required: true })
  type: string;

  @Prop({ type: Date, default: null })
  occurredAt: Date | null;

  @Prop({ type: Number, default: null })
  version: number | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: undefined })
  data?: Record<string, unknown>;

  @Prop({ type: String, enum: SAVERS_RECEIPT_STATUSES, default: 'PENDING' })
  status: SaversReceiptStatus;

  @Prop({ type: Date, required: true })
  receivedAt: Date;

  @Prop({ type: Date, default: null })
  processedAt: Date | null;

  /** Worker lease: one worker handles an event at a time (recovery may enqueue it twice). */
  @Prop({ type: Date, default: null })
  leaseUntil: Date | null;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  /** Why it was skipped (`unknown type`, `unknown user`…) or the last error (name + message, no payload). */
  @Prop({ type: String, default: null })
  error: string | null;
}

export type SaversEventReceiptDocument = HydratedDocument<SaversEventReceipt>;
export const SaversEventReceiptSchema = SchemaFactory.createForClass(SaversEventReceipt);
SaversEventReceiptSchema.index({ eventId: 1 }, { unique: true });
// Recovery sweep: PENDING rows whose job was lost.
SaversEventReceiptSchema.index({ status: 1, receivedAt: 1 });
SaversEventReceiptSchema.index({ receivedAt: 1 }, { expireAfterSeconds: SAVERS_RECEIPT_TTL_SECONDS });
