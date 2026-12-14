import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** One row per Melbourne day and market (user country; `UNKNOWN` when not set). Rebuilt nightly, idempotent. */
@Schema({ collection: 'savers_funnel_daily', timestamps: true, versionKey: false })
export class SaversFunnelDaily {
  /** `yyyy-mm-dd` in Australia/Melbourne. */
  @Prop({ required: true }) date: string;
  @Prop({ required: true }) market: string;
  @Prop({ default: 0 }) visitors: number;
  @Prop({ default: 0 }) discoverUsers: number;
  @Prop({ default: 0 }) listingViewers: number;
  @Prop({ default: 0 }) checkoutStarters: number;
  @Prop({ default: 0 }) purchasers: number;
  @Prop({ default: 0 }) notificationOpens: number;
  /** Opens that day followed by an ORDER_PAID from the same user within 24 h. */
  @Prop({ default: 0 }) notificationPurchases: number;
}

export type SaversFunnelDailyDocument = HydratedDocument<SaversFunnelDaily>;
export const SaversFunnelDailySchema = SchemaFactory.createForClass(SaversFunnelDaily);
SaversFunnelDailySchema.index({ date: 1, market: 1 }, { unique: true });
