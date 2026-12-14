import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';


export enum StorageLocation {
  PANTRY = 'pantry',
  FRIDGE = 'fridge',
  FREEZER = 'freezer',
  OTHER = 'other',
}

export enum FreshnessStatus {
  FRESH = 'fresh',
  EXPIRING_SOON = 'expiring_soon',
  EXPIRED = 'expired',
}

export enum WasteType {
  /** Current bins (redesign). */
  FOOD_ORGANICS = 'food_organics',
  GENERAL_WASTE = 'general_waste',
  RECYCLING = 'recycling',
  /** Older values, still accepted from older apps and found in past records. */
  WET = 'wet_waste',
  DRY = 'dry_waste',
  HAZARDOUS = 'hazardous',
}

export enum DiscardReason {
  EXPIRED = 'expired',
  SPOILED = 'spoiled',
  LEFTOVER = 'leftover',
  UNUSED = 'unused',
  COOKED = 'cooked',
  /** Eaten in a recipe (Make it). Kept for history, never counted as waste. */
  CONSUMED = 'consumed',
}

/**
 * Where an item's date came from. "entered": the person set it, or it was
 * printed on the pack (a use-by date). "estimated": Savi worked it out, so
 * past that date the food may still be fine ("Check me", not "Expired").
 */
export enum ExpiryBasis {
  ENTERED = 'entered',
  ESTIMATED = 'estimated',
}

export enum InventoryItemSource {
  MANUAL = 'manual',
  VOICE = 'voice',
  SHOPPING_LIST = 'shopping_list',
  SHOPPING_LIST_PHOTO = 'shopping_list_photo',
  RECIPE = 'recipe',
  /** Saveful Savers: added when a Savers order is collected (V4). */
  SAVERS = 'savers',
}


@Schema({ timestamps: true })
export class UserInventoryItem {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Ingredient' })
  ingredientId?: Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true, min: 0 })
  quantity: number;

  @Prop({ required: true })
  unit: string; 

  @Prop({
    type: String,
    enum: Object.values(StorageLocation),
    default: StorageLocation.PANTRY,
  })
  storageLocation: StorageLocation;

  @Prop({
    type: String,
    enum: Object.values(FreshnessStatus),
    default: FreshnessStatus.FRESH,
  })
  freshnessStatus: FreshnessStatus;

  @Prop({ type: Date })
  expiresAt?: Date;

  @Prop({ type: String, enum: Object.values(ExpiryBasis) })
  expiryBasis?: ExpiryBasis;

  @Prop({ type: Date, default: Date.now })
  addedAt: Date;

  @Prop({
    type: String,
    enum: Object.values(InventoryItemSource),
    default: InventoryItemSource.MANUAL,
  })
  source: InventoryItemSource;


  @Prop({ default: false })
  isDiscarded: boolean;

  /**
   * Set by the nightly cleanup for items left in the pantry long past their expiry
   * date, so they can be told apart from the ones the user discarded themselves.
   */
  @Prop({ default: false })
  autoDiscarded: boolean;

  @Prop({ type: String, enum: Object.values(WasteType) })
  wasteType?: WasteType;

  @Prop({ type: String, enum: Object.values(DiscardReason) })
  discardReason?: DiscardReason;

  @Prop()
  discardNotes?: string;

  @Prop({ type: Date })
  discardedAt?: Date;

  @Prop({ type: Number, min: 0 })
  discardedQuantity?: number;


  @Prop({ type: [String], default: [] })
  countries: string[];

  @Prop()
  heroImageUrl?: string;

  @Prop({ type: Types.ObjectId, ref: 'IngredientsCategory' })
  categoryId?: Types.ObjectId;

  @Prop({ default: false })
  isStaple: boolean; 

  @Prop({ type: Number, default: 0, index: true })
  position: number;

  /** Saveful Savers order this item came from (svforb order public id). Only on `source: 'savers'` items. */
  @Prop({ type: String })
  saversOrderId?: string;

  /** The Savers order line it came from; with `saversOrderId`, makes event replays add nothing twice. */
  @Prop({ type: String })
  saversLineId?: string;

  /** "Saver Bag – check contents" on a surprise bag: the person adds what was inside. */
  @Prop({ type: String })
  saversNote?: string;
}

export type UserInventoryItemDocument = UserInventoryItem & Document;
export const UserInventoryItemSchema =
  SchemaFactory.createForClass(UserInventoryItem);


UserInventoryItemSchema.index({ userId: 1, isDiscarded: 1 });
UserInventoryItemSchema.index({ userId: 1, storageLocation: 1 });
UserInventoryItemSchema.index({ userId: 1, expiresAt: 1 });
UserInventoryItemSchema.index({ userId: 1, freshnessStatus: 1 });
UserInventoryItemSchema.index({ userId: 1, ingredientId: 1 });
UserInventoryItemSchema.index({ expiresAt: 1, isDiscarded: 1 });
// Kitchen Insights: discards per user within a time window.
UserInventoryItemSchema.index({ userId: 1, isDiscarded: 1, discardedAt: -1 });
// Saveful Savers (V4): one item per (user, order line). Partial: only Savers items are in it, so building it on the
// existing collection indexes no existing document.
UserInventoryItemSchema.index(
  { userId: 1, saversOrderId: 1, saversLineId: 1 },
  { unique: true, partialFilterExpression: { saversOrderId: { $exists: true } }, name: 'savers_order_line_unique' },
); 
