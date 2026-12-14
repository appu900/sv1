import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/** Saveful Savers favourite shops (C15). New collection; one row per (user, shop). */
@Schema({ collection: 'savers_favourites', timestamps: { createdAt: true, updatedAt: false } })
export class SaversFavourite {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  /** `site_<id>` (CONTRACT §A). */
  @Prop({ required: true })
  siteRef: string;

  createdAt?: Date;
}

export type SaversFavouriteDocument = HydratedDocument<SaversFavourite>;
export const SaversFavouriteSchema = SchemaFactory.createForClass(SaversFavourite);
SaversFavouriteSchema.index({ userId: 1, siteRef: 1 }, { unique: true });
SaversFavouriteSchema.index({ userId: 1, createdAt: -1 });
// V6: "favourite shop has a new listing" → users who favourited a site.
SaversFavouriteSchema.index({ siteRef: 1, userId: 1 });
