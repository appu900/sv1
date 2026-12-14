import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false, versionKey: false })
export class SaversSavingLine {
  @Prop({ required: true }) lineId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) quantity: number;
  @Prop({ type: String, default: null }) kind: string | null;
  @Prop({ type: String, default: null }) categoryKey: string | null;
  @Prop({ type: Number, default: null }) unitPriceMinor: number | null;
  @Prop({ type: Number, default: null }) referencePriceMinor: number | null;
}
const LineSchema = SchemaFactory.createForClass(SaversSavingLine);

export const SAVERS_SAVING_STATUSES = ['ACTIVE', 'REDUCED', 'REVERSED'] as const;

/**
 * What one collected Savers order saved its food recipient (C13 savings, V4/V7). Amounts after refunds; the
 * original* fields keep the values at collection so a refund can always be recomputed (any order, any repeat).
 */
@Schema({ collection: 'savers_savings', versionKey: false, timestamps: true })
export class SaversSaving {
  @Prop({ type: Types.ObjectId, required: true }) userId: Types.ObjectId;
  @Prop({ required: true }) orderId: string;
  @Prop({ required: true }) currency: string;
  @Prop({ type: Date, required: true }) collectedAt: Date;
  @Prop({ type: [LineSchema], default: [] }) lines: SaversSavingLine[];
  @Prop({ required: true }) retailValueMinor: number;
  @Prop({ required: true }) paidMinor: number;
  @Prop({ required: true }) savedMinor: number;
  @Prop({ required: true }) originalRetailValueMinor: number;
  @Prop({ required: true }) originalPaidMinor: number;
  @Prop({ required: true }) originalSavedMinor: number;
  @Prop({ default: 0 }) refundedMinor: number;
  @Prop({ default: 0 }) bags: number;
  @Prop({ default: 0 }) items: number;
  /** V7: received as a gift (food recipient ≠ purchaser): never counted as the recipient's purchase or spend. */
  @Prop({ default: false }) gift: boolean;
  @Prop({ type: String, enum: SAVERS_SAVING_STATUSES, default: 'ACTIVE' }) status: (typeof SAVERS_SAVING_STATUSES)[number];
  createdAt?: Date;
  updatedAt?: Date;
}

export type SaversSavingDocument = HydratedDocument<SaversSaving>;
export const SaversSavingSchema = SchemaFactory.createForClass(SaversSaving);
SaversSavingSchema.index({ userId: 1, orderId: 1 }, { unique: true });
// V7 savings totals and the weekly chart: one user's records by collection time.
SaversSavingSchema.index({ userId: 1, collectedAt: -1 });
// Refund events find the record by order.
SaversSavingSchema.index({ orderId: 1 });
