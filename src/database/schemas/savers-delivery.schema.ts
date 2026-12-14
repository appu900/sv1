import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const SAVERS_DELIVERY_STATUSES = ['SENDING', 'SENT', 'NO_DEVICES', 'SKIPPED'] as const;
export type SaversDeliveryStatus = (typeof SAVERS_DELIVERY_STATUSES)[number];
export const SAVERS_DELIVERY_TTL_SECONDS = 60 * 24 * 3600;

/**
 * One row per side effect (push or email) per (event, channel, recipient): claimed before sending, so retries of a
 * job never notify anyone twice. A claim left SENDING by a crash is retried after a few minutes.
 */
@Schema({ collection: 'savers_deliveries', versionKey: false, timestamps: true })
export class SaversDelivery {
  /** `<source id>:<channel>:<userId>`, e.g. `<eventId>:push:<userId>`. */
  @Prop({ required: true }) key: string;
  @Prop({ type: String, enum: SAVERS_DELIVERY_STATUSES, default: 'SENDING' }) status: SaversDeliveryStatus;
  createdAt?: Date;
  updatedAt?: Date;
}

export type SaversDeliveryDocument = HydratedDocument<SaversDelivery>;
export const SaversDeliverySchema = SchemaFactory.createForClass(SaversDelivery);
SaversDeliverySchema.index({ key: 1 }, { unique: true });
SaversDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: SAVERS_DELIVERY_TTL_SECONDS });
