import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export class GeoPoint {
  @Prop({ type: String, enum: ['Point'], required: true, default: 'Point' })
  type: 'Point';

  /** [lng, lat] (GeoJSON order). */
  @Prop({ type: [Number], required: true })
  coordinates: number[];
}

/** Saved places (Home/Work/…, C02.1/C03). New collection. */
@Schema({ collection: 'savers_locations', timestamps: true })
export class SaversLocation {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 40 })
  label: string;

  @Prop({ required: true, trim: true, maxlength: 200 })
  address: string;

  @Prop({ type: GeoPoint, required: true, _id: false })
  location: GeoPoint;

  @Prop({ default: false })
  isDefault: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export type SaversLocationDocument = HydratedDocument<SaversLocation>;
export const SaversLocationSchema = SchemaFactory.createForClass(SaversLocation);
SaversLocationSchema.index({ userId: 1, createdAt: 1 });
// V6 matcher: $geoNear over saved places.
SaversLocationSchema.index({ location: '2dsphere' });
