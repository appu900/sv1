import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export enum ShoppingListItemSource {
  RECIPE = 'RECIPE', 
  MANUAL = 'MANUAL',
}

export enum ShoppingListItemStatus {
  PENDING = 'PENDING', 
  PURCHASED = 'PURCHASED',
}

@Schema({ _id: false })
export class ShoppingListItemData {
  @Prop({ type: Types.ObjectId, ref: 'Ingredient' })
  ingredientId?: Types.ObjectId;

  @Prop()
  ingredientName?: string;

  @Prop()
  quantity?: string;

  @Prop()
  unit?: string;

  @Prop({ 
    type: String, 
    enum: Object.values(ShoppingListItemSource), 
    default: ShoppingListItemSource.MANUAL 
  })
  source: ShoppingListItemSource;

  @Prop({ 
    type: String, 
    enum: Object.values(ShoppingListItemStatus), 
    default: ShoppingListItemStatus.PENDING 
  })
  status: ShoppingListItemStatus;

  @Prop({ type: Types.ObjectId, ref: 'Recipe' })
  recipeId?: Types.ObjectId;

  @Prop()
  notes?: string;

  @Prop({ type: Date })
  purchasedAt?: Date;

  @Prop({ type: Date, default: Date.now })
  addedAt: Date;

  @Prop({ type: Number, default: 0 })
  position?: number;

  /** When it was first ticked off and queued for My Kitchen, so ticking it again adds nothing. */
  @Prop({ type: Date })
  kitchenQueuedAt?: Date;
}

export const ShoppingListItemDataSchema = SchemaFactory.createForClass(ShoppingListItemData);

/**
 * A ticked-off item on its way into My Kitchen. It lives outside `items`, so
 * deleting an item, clearing the list or archiving it never loses one; it
 * leaves the queue only once it is in My Kitchen.
 */
@Schema({ _id: false })
export class KitchenQueueEntry {
  @Prop({ type: Types.ObjectId, ref: 'Ingredient' })
  ingredientId?: Types.ObjectId;

  @Prop()
  ingredientName?: string;

  @Prop()
  quantity?: string;

  @Prop()
  unit?: string;

  @Prop({ type: Date, required: true })
  queuedAt: Date;

  /** The run adding it right now, and since when. A long-held claim is taken over. */
  @Prop({ type: String, default: null })
  claim?: string | null;

  @Prop({ type: Date, default: null })
  claimedAt?: Date | null;
}

export const KitchenQueueEntrySchema = SchemaFactory.createForClass(KitchenQueueEntry);

// Queue writes are atomic ($push, claims by array filter), so they skip the
// version bump that would make a simultaneous item edit fail with VersionError.
@Schema({ timestamps: true, skipVersioning: { kitchenQueue: true } })
export class ShoppingList {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: [ShoppingListItemDataSchema], default: [] })
  items: ShoppingListItemData[];

  @Prop({ default: false })
  isArchived: boolean;

  @Prop({ type: Date })
  archivedAt?: Date;

  /**
   * The tab the app last loaded (PENDING, PURCHASED, or null for all items).
   * Apps send item numbers counted within that tab, so edits map through it.
   */
  @Prop({ type: String, enum: [...Object.values(ShoppingListItemStatus), null], default: null })
  lastViewStatus?: ShoppingListItemStatus | null;

  /** Ticked-off items not yet in My Kitchen (see ShoppingListKitchenService). */
  @Prop({ type: [KitchenQueueEntrySchema], default: [] })
  kitchenQueue: KitchenQueueEntry[];

  @Prop({ type: Date, default: Date.now })
  createdAt: Date;

  @Prop({ type: Date, default: Date.now })
  updatedAt: Date;
}

export type ShoppingListDocument = ShoppingList & Document;
export const ShoppingListSchema = SchemaFactory.createForClass(ShoppingList);

ShoppingListSchema.index({ userId: 1, isArchived: 1, createdAt: -1 });
ShoppingListSchema.index(
  { 'kitchenQueue.queuedAt': 1 },
  { partialFilterExpression: { 'kitchenQueue.queuedAt': { $exists: true } } },
);

