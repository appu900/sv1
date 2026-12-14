import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export const SAVERS_ORDER_STATES = ['PAID', 'COLLECTED', 'NO_SHOW', 'CANCELLED', 'REFUNDED'] as const;
export type SaversOrderState = (typeof SAVERS_ORDER_STATES)[number];

@Schema({ _id: false, versionKey: false })
export class SaversOrderStateLine {
  @Prop({ required: true }) lineId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) quantity: number;
  @Prop({ type: String, default: null }) kind: string | null;
  @Prop({ type: String, default: null }) foodType: string | null;
  @Prop({ type: String, default: null }) categoryKey: string | null;
  @Prop({ type: Number, default: null }) unitPriceMinor: number | null;
  @Prop({ type: Number, default: null }) referencePriceMinor: number | null;
  @Prop({ type: String, default: null }) foodDateType: string | null;
  @Prop({ type: String, default: null }) foodDate: string | null;
}
const LineSchema = SchemaFactory.createForClass(SaversOrderStateLine);

/**
 * What sv1 has learnt about one Savers order from svforb events (svforb owns the order; this is sv1's own memory
 * for notifications, out-of-order handling, savings and My Kitchen). Fields only ever fill in or move forward:
 * a late `paid` after `collected` never moves the state back.
 */
@Schema({ collection: 'savers_order_states', versionKey: false, timestamps: true })
export class SaversOrderStateDoc {
  @Prop({ required: true }) orderId: string;
  @Prop({ type: Types.ObjectId, default: null }) purchaserUserId: Types.ObjectId | null;
  @Prop({ type: String, enum: SAVERS_ORDER_STATES, default: 'PAID' }) state: SaversOrderState;
  @Prop({ type: String, default: null }) reference: string | null;
  @Prop({ type: String, default: null }) fulfilmentType: string | null;
  @Prop({ type: String, default: null }) siteName: string | null;
  @Prop({ type: String, default: null }) siteTimezone: string | null;
  @Prop({ type: Date, default: null }) collectionStart: Date | null;
  @Prop({ type: Date, default: null }) collectionEnd: Date | null;
  @Prop({ type: String, default: null }) currency: string | null;
  @Prop({ type: Number, default: null }) totalMinor: number | null;
  @Prop({ type: Number, default: null }) savingMinor: number | null;
  @Prop({ type: [LineSchema], default: undefined }) lines?: SaversOrderStateLine[];
  @Prop({ type: Date, default: null }) paidAt: Date | null;
  @Prop({ type: Date, default: null }) collectedAt: Date | null;
  @Prop({ type: Date, default: null }) noShowAt: Date | null;
  @Prop({ type: Date, default: null }) cancelledAt: Date | null;
  /** V4: who gets the food (accepted gift recipient, else the purchaser). */
  @Prop({ type: Types.ObjectId, default: null }) foodRecipientUserId: Types.ObjectId | null;
  /** V4: staff handover → My Kitchen waits for "I received my food". */
  @Prop({ type: Boolean, default: null }) receiptAckRequired: boolean | null;
  @Prop({ type: Date, default: null }) receiptAcknowledgedAt: Date | null;
  @Prop({ type: Date, default: null }) kitchenAddedAt: Date | null;
  /** Highest `totalRefundedMinor` seen (refund events can arrive out of order). */
  @Prop({ type: Number, default: 0 }) refundedMinor: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export type SaversOrderStateDocument = HydratedDocument<SaversOrderStateDoc>;
export const SaversOrderStateSchema = SchemaFactory.createForClass(SaversOrderStateDoc);
SaversOrderStateSchema.index({ orderId: 1 }, { unique: true });
SaversOrderStateSchema.index({ purchaserUserId: 1, createdAt: -1 });
// Account deletion (V7) nulls the recipient id: sparse, only gift / nominee orders carry it.
SaversOrderStateSchema.index({ foodRecipientUserId: 1 }, { sparse: true });
