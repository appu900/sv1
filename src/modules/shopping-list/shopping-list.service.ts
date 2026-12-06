import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ShoppingList,
  ShoppingListDocument,
  ShoppingListItemData,
  ShoppingListItemSource,
  ShoppingListItemStatus,
} from '../../database/schemas/shopping-list.schema';
import { AddShoppingListItemDto } from './dto/add-shopping-list-item.dto';
import { UpdateShoppingListItemDto } from './dto/update-shopping-list-item.dto';
import { AddIngredientsFromRecipeDto } from './dto/add-ingredients-from-recipe.dto';
import { storedIndexFor, viewIndices } from './shopping-list-view';

import { UserEventService } from '../user-events/user-event.service';
import { UserEventType } from '../../database/schemas/user-event.schema';

@Injectable()
export class ShoppingListService {
  private readonly logger = new Logger(ShoppingListService.name);

  constructor(
    @InjectModel(ShoppingList.name)
    private shoppingListModel: Model<ShoppingListDocument>,
    private readonly userEventService: UserEventService,
  ) {}

  /** Count of all shopping lists (active + archived) owned by the user. */
  async countUserLists(userId: string): Promise<number> {
    return this.shoppingListModel.countDocuments({
      userId: new Types.ObjectId(userId),
    });
  }

  async getCurrentList(userId: string): Promise<ShoppingListDocument> {
    let list = await this.shoppingListModel
      .findOne({
        userId: new Types.ObjectId(userId),
        isArchived: false,
      })
      .sort({ createdAt: -1 })
      .exec();

    if (!list) {
      list = await this.shoppingListModel.create({
        userId: new Types.ObjectId(userId),
        items: [],
        isArchived: false,
      });
      this.logger.log(`Created new shopping list for user ${userId}`);
    }

    return list;
  }

  /**
   * Sets an item's status. The first time an item is ticked off it is also
   * queued for My Kitchen, in the same save; the server adds it from there and
   * retries until it lands (ShoppingListKitchenService). Unticking leaves the
   * queue alone, as the app always added on tick.
   */
  private setStatus(
    list: ShoppingListDocument,
    stored: number,
    status: ShoppingListItemStatus,
    now: Date,
  ): void {
    const item = list.items[stored];
    const ticked =
      status === ShoppingListItemStatus.PURCHASED &&
      item.status !== ShoppingListItemStatus.PURCHASED;

    item.status = status;
    if (status === ShoppingListItemStatus.PURCHASED) item.purchasedAt = now;
    if (!ticked || item.kitchenQueuedAt) return;

    item.kitchenQueuedAt = now;
    list.kitchenQueue.push({
      ingredientId: (item.ingredientId as any)?._id ?? item.ingredientId,
      ingredientName: item.ingredientName,
      quantity: item.quantity,
      unit: item.unit,
      queuedAt: now,
    });
  }

  /** The stored index of the item the app numbered `index` in its last-loaded tab. */
  private requireStoredIndex(list: ShoppingListDocument, index: number): number {
    const stored = storedIndexFor(list.items, index, list.lastViewStatus);
    if (stored === undefined) {
      throw new NotFoundException(`Item at index ${index} not found`);
    }
    return stored;
  }

  async getFilteredItems(
    userId: string,
    status?: ShoppingListItemStatus,
  ): Promise<any> {
    const list = await this.getCurrentList(userId);

    const filteredItems = viewIndices(list.items, status).map((i) => list.items[i]);

    // Remember the tab: the app's item numbers for delete/edit count within it.
    const viewStatus = status ?? null;
    if ((list.lastViewStatus ?? null) !== viewStatus) {
      await this.shoppingListModel.updateOne(
        { _id: list._id },
        { $set: { lastViewStatus: viewStatus } },
      );
    }

    await list.populate('items.ingredientId');
    await list.populate('items.recipeId');

    return {
      listId: list._id,
      items: filteredItems,
      totalItems: list.items.length,
      pendingItems: list.items.filter(i => i.status === ShoppingListItemStatus.PENDING).length,
      purchasedItems: list.items.filter(i => i.status === ShoppingListItemStatus.PURCHASED).length,
    };
  }

  async addItem(
    userId: string,
    dto: AddShoppingListItemDto,
  ): Promise<ShoppingListDocument> {
    if (!dto.ingredientId && !dto.ingredientName) {
      throw new BadRequestException('Either ingredientId or ingredientName must be provided');
    }

    const list = await this.getCurrentList(userId);

    const newItem: ShoppingListItemData = {
      ingredientId: dto.ingredientId ? new Types.ObjectId(dto.ingredientId) : undefined,
      ingredientName: dto.ingredientName,
      quantity: dto.quantity,
      unit: dto.unit,
      source: dto.source || ShoppingListItemSource.MANUAL,
      status: ShoppingListItemStatus.PENDING,
      recipeId: dto.recipeId ? new Types.ObjectId(dto.recipeId) : undefined,
      notes: dto.notes,
      addedAt: new Date(),
      purchasedAt: undefined,
    };

    list.items.push(newItem);
    list.updatedAt = new Date();
    await list.save();

    // Funnel event: first time this user added any shopping-list item.
    void this.userEventService.recordFirst(
      userId,
      UserEventType.FIRST_SHOPPING_LIST_CREATED,
      { source: newItem.source },
    );

    this.logger.log(`Added item to shopping list for user ${userId}`);
    return list;
  }

  async addIngredientsFromRecipe(
    userId: string,
    dto: AddIngredientsFromRecipeDto,
  ): Promise<ShoppingListDocument> {
    try {
      const list = await this.getCurrentList(userId);

      this.logger.log(
        `Processing ${dto.ingredients.length} ingredients from recipe ${dto.recipeId} for user ${userId}`,
      );

      const newItems: ShoppingListItemData[] = dto.ingredients.map(ing => {
        if (!ing.ingredientName && !ing.ingredientId) {
          this.logger.error(`Invalid ingredient data: ${JSON.stringify(ing)}`);
          throw new BadRequestException('Ingredient must have either ingredientName or ingredientId');
        }

        return {
          ingredientId: ing.ingredientId ? new Types.ObjectId(ing.ingredientId) : undefined,
          ingredientName: ing.ingredientName || undefined,
          quantity: ing.quantity || '',
          source: ShoppingListItemSource.RECIPE,
          status: ShoppingListItemStatus.PENDING,
          recipeId: new Types.ObjectId(dto.recipeId),
          addedAt: new Date(),
        } as ShoppingListItemData;
      });

      list.items.push(...newItems);
      list.updatedAt = new Date();
      await list.save();
      
      // Populate ingredient and recipe details
      // Funnel event: first time this user added any shopping-list item.
      void this.userEventService.recordFirst(
        userId,
        UserEventType.FIRST_SHOPPING_LIST_CREATED,
        { source: 'recipe', recipeId: dto.recipeId },
      );

      await list.populate('items.ingredientId');
      await list.populate('items.recipeId');

      this.logger.log(
        `Successfully added ${newItems.length} ingredients from recipe ${dto.recipeId} to shopping list for user ${userId}`,
      );

      return list;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to add ingredients from recipe ${dto.recipeId} for user ${userId}: ${(error as Error)?.message}`,
        (error as Error)?.stack,
      );
      throw error;
    }
  }

  async batchUpdateItems(
    userId: string,
    updates: { index: number; status: ShoppingListItemStatus }[],
  ): Promise<ShoppingListDocument> {
    const list = await this.getCurrentList(userId);

    // Map every number before changing anything: a status change can move an
    // item out of the filtered tab the numbers were counted in.
    const targets = updates.map(update => ({
      stored: storedIndexFor(list.items, update.index, list.lastViewStatus),
      status: update.status,
    }));

    const now = new Date();
    targets.forEach(({ stored, status }) => {
      if (stored === undefined) return;
      this.setStatus(list, stored, status, now);
    });

    list.updatedAt = new Date();
    await list.save();

    this.logger.log(
      `Batch updated ${updates.length} items for user ${userId}`,
    );

    return list;
  }

  async updateItemByIndex(
    userId: string,
    index: number,
    dto: UpdateShoppingListItemDto,
  ): Promise<ShoppingListDocument> {
    const list = await this.getCurrentList(userId);
    const stored = this.requireStoredIndex(list, index);
    const item = list.items[stored];

    if (dto.quantity !== undefined) item.quantity = dto.quantity;
    if (dto.unit !== undefined) item.unit = dto.unit;
    if (dto.notes !== undefined) item.notes = dto.notes;

    if (dto.status !== undefined) {
      this.setStatus(list, stored, dto.status, new Date());
    }

    list.updatedAt = new Date();
    await list.save();

    this.logger.log(`Updated item at index ${index} for user ${userId}`);
    return list;
  }

  async deleteItemByIndex(
    userId: string,
    index: number,
  ): Promise<ShoppingListDocument> {
    const list = await this.getCurrentList(userId);
    const stored = this.requireStoredIndex(list, index);

    list.items.splice(stored, 1);
    list.updatedAt = new Date();
    await list.save();

    this.logger.log(`Deleted item at index ${index} for user ${userId}`);
    return list;
  }

  async clearPurchasedItems(userId: string): Promise<{ deletedCount: number }> {
    const list = await this.getCurrentList(userId);
    
    const beforeCount = list.items.length;
    list.items = list.items.filter(item => item.status !== ShoppingListItemStatus.PURCHASED);
    const deletedCount = beforeCount - list.items.length;

    list.updatedAt = new Date();
    await list.save();

    this.logger.log(
      `Cleared ${deletedCount} purchased items for user ${userId}`,
    );

    return { deletedCount };
  }

  async archiveCurrentList(userId: string): Promise<ShoppingListDocument> {
    const list = await this.getCurrentList(userId);
    
    list.isArchived = true;
    list.archivedAt = new Date();
    await list.save();

    this.logger.log(`Archived shopping list for user ${userId}`);
    return list;
  }

  async getStatistics(userId: string): Promise<{
    currentList: {
      total: number;
      pending: number;
      purchased: number;
      fromRecipes: number;
      manual: number;
    };
    totalListsCreated: number;
    totalListsArchived: number;
  }> {
    const currentList = await this.getCurrentList(userId);
    const totalLists = await this.shoppingListModel.countDocuments({
      userId: new Types.ObjectId(userId),
    });
    const archivedLists = await this.shoppingListModel.countDocuments({
      userId: new Types.ObjectId(userId),
      isArchived: true,
    });

    return {
      currentList: {
        total: currentList.items.length,
        pending: currentList.items.filter(i => i.status === ShoppingListItemStatus.PENDING).length,
        purchased: currentList.items.filter(i => i.status === ShoppingListItemStatus.PURCHASED).length,
        fromRecipes: currentList.items.filter(i => i.source === ShoppingListItemSource.RECIPE).length,
        manual: currentList.items.filter(i => i.source === ShoppingListItemSource.MANUAL).length,
      },
      totalListsCreated: totalLists,
      totalListsArchived: archivedLists,
    };
  }

  async reorderItems(
    userId: string,
    orderedKeys: string[],
  ): Promise<{ success: boolean; reorderedCount: number }> {
    if (!Array.isArray(orderedKeys) || orderedKeys.length === 0) {
      return { success: true, reorderedCount: 0 };
    }
    // Defensive cap to prevent abuse on very large arrays.
    const MAX = 5000;
    const keys = orderedKeys.slice(0, MAX);

    const buildKey = (item: ShoppingListItemData): string => {
      const idPart = item.ingredientId
        ? item.ingredientId.toString()
        : item.ingredientName || 'x';
      const ts = item.addedAt ? new Date(item.addedAt).toISOString() : '';
      return `${idPart}:${ts}`;
    };

    // Optimistic-concurrency retry on Mongoose VersionError.
    const MAX_RETRIES = 3;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const list = await this.getCurrentList(userId);
      const originalItems = list.items;
      const n = originalItems.length;

      // Map composite key -> array index (first occurrence wins).
      const keyToIndex = new Map<string, number>();
      for (let i = 0; i < n; i++) {
        const k = buildKey(originalItems[i]);
        if (!keyToIndex.has(k)) keyToIndex.set(k, i);
      }

      // De-dupe incoming keys & pick the touched indices in the requested order.
      const seenKeys = new Set<string>();
      const touchedIndicesInNewOrder: number[] = [];
      for (const k of keys) {
        if (typeof k !== 'string' || seenKeys.has(k)) continue;
        const idx = keyToIndex.get(k);
        if (idx === undefined) continue;
        seenKeys.add(k);
        touchedIndicesInNewOrder.push(idx);
      }

      if (touchedIndicesInNewOrder.length === 0) {
        return { success: true, reorderedCount: 0 };
      }

      // Slots the touched items currently occupy (sorted ascending preserves
      // un-touched items' absolute positions, so filtered-view reorders don't
      // disturb purchased/other items the user didn't drag).
      const slots = [...touchedIndicesInNewOrder].sort((a, b) => a - b);

      const newItems = originalItems.slice();
      for (let i = 0; i < slots.length; i++) {
        newItems[slots[i]] = originalItems[touchedIndicesInNewOrder[i]];
      }

      // Recompute positions so subsequent sort-by-position is stable.
      newItems.forEach((item, i) => {
        (item as any).position = i;
      });

      list.items = newItems;
      list.updatedAt = new Date();

      try {
        await list.save();
        return {
          success: true,
          reorderedCount: touchedIndicesInNewOrder.length,
        };
      } catch (err: any) {
        // Mongoose throws VersionError on concurrent writes; retry with fresh doc.
        if (err?.name === 'VersionError' && attempt < MAX_RETRIES - 1) {
          this.logger.warn(
            `Shopping list reorder: VersionError, retry ${attempt + 1}/${MAX_RETRIES} for user ${userId}`,
          );
          continue;
        }
        throw err;
      }
    }
    return { success: false, reorderedCount: 0 };
  }
}
