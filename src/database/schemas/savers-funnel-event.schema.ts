import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export const SAVERS_FUNNEL_TYPES = [
  'SAVERS_TAB_OPENED',
  'DISCOVER_VIEWED',
  'LISTING_VIEWED',
  'CHECKOUT_STARTED',
  'ORDER_PAID',
  'NOTIFICATION_OPENED',
] as const;
export type SaversFunnelType = (typeof SAVERS_FUNNEL_TYPES)[number];
export const SAVERS_FUNNEL_SOURCES = ['TAB', 'HOME', 'NOTIFICATION', 'LINK', 'FAVOURITE'] as const;
export type SaversFunnelSource = (typeof SAVERS_FUNNEL_SOURCES)[number];

/** SPEC R-RPT-13 consumer funnel events. New collection; kept 400 days (TTL). No PII beyond the user id. */
@Schema({ collection: 'savers_funnel_events', versionKey: false })
export class SaversFunnelEvent {
  @Prop({ type: Types.ObjectId, required: true }) userId: Types.ObjectId;
  @Prop({ type: String, enum: SAVERS_FUNNEL_TYPES, required: true }) type: SaversFunnelType;
  @Prop({ type: String, default: null }) listingId: string | null;
  @Prop({ type: String, default: null }) notificationType: string | null;
  @Prop({ type: String, enum: [...SAVERS_FUNNEL_SOURCES, null], default: null }) source: SaversFunnelSource | null;
  @Prop({ type: Date, required: true }) at: Date;
}

export type SaversFunnelEventDocument = HydratedDocument<SaversFunnelEvent>;
export const SaversFunnelEventSchema = SchemaFactory.createForClass(SaversFunnelEvent);
SaversFunnelEventSchema.index({ type: 1, at: 1 });
SaversFunnelEventSchema.index({ userId: 1, at: 1 });
SaversFunnelEventSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });
