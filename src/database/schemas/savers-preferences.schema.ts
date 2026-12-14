import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { GeoPoint } from './savers-location.schema';

export const SAVERS_DISCOVERY_TIMES = ['LUNCH', 'DINNER'] as const;
export type SaversDiscoveryTime = (typeof SAVERS_DISCOVERY_TIMES)[number];

export class SaversDiscoveryPrefs {
  @Prop({ default: false })
  enabled: boolean;

  /** 1–25, default 5. */
  @Prop({ default: 5, min: 1, max: 25 })
  radiusKm: number;

  /** categoryKey list; empty = every category. */
  @Prop({ type: [String], default: [] })
  categories: string[];

  @Prop({ type: [String], enum: SAVERS_DISCOVERY_TIMES, default: () => [...SAVERS_DISCOVERY_TIMES] })
  times: SaversDiscoveryTime[];

  /** 1–5, default 2. */
  @Prop({ default: 2, min: 1, max: 5 })
  maxPerDay: number;

  @Prop({ type: Date, default: null })
  pausedUntil: Date | null;
}

export class SaversLastKnownLocation {
  @Prop({ type: GeoPoint, required: true, _id: false })
  point: GeoPoint;

  @Prop({ type: Date, required: true })
  at: Date;
}

/**
 * Savers notification + consent preferences, one per user (CONTRACT §G). New collection.
 * `lastKnownLocation` is only kept while `locationConsent` is true; overwritten, never a history (R-SEC-04, D8).
 */
@Schema({ collection: 'savers_preferences', timestamps: true })
export class SaversPreferences {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ default: true })
  notifyFavourites: boolean;

  @Prop({ type: SaversDiscoveryPrefs, default: () => ({}), _id: false })
  discovery: SaversDiscoveryPrefs;

  @Prop({ default: false })
  locationConsent: boolean;

  @Prop({ default: false })
  marketingConsent: boolean;

  @Prop({ type: SaversLastKnownLocation, default: null, _id: false })
  lastKnownLocation: SaversLastKnownLocation | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export type SaversPreferencesDocument = HydratedDocument<SaversPreferences>;
export const SaversPreferencesSchema = SchemaFactory.createForClass(SaversPreferences);
SaversPreferencesSchema.index({ userId: 1 }, { unique: true });
// V6 matcher: $geoNear over consented last-known locations (sparse: only users who have one).
SaversPreferencesSchema.index({ 'lastKnownLocation.point': '2dsphere' }, { sparse: true });
