import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  UserInventoryItem,
  UserInventoryItemDocument,
  StorageLocation,
  FreshnessStatus,
  ExpiryBasis,
  InventoryItemSource,
  WasteType,
  DiscardReason,
} from '../../database/schemas/user-inventory.schema';
import {
  Ingredient,
  IngredientDocument,
} from '../../database/schemas/ingredient.schema';
import {
  ShoppingList,
  ShoppingListDocument,
  ShoppingListItemSource,
  ShoppingListItemStatus,
} from '../../database/schemas/shopping-list.schema';
import {
  User,
  UserDocument,
} from '../../database/schemas/user.auth.schema';
import { Recipe, RecipeDocument } from '../../database/schemas/recipe.schema';
import {
  buildNameIndex,
  IngredientNameIndex,
} from '../ingredients/ingredient-image-match';
import { ingredientImageFor, leftoverRecipeName } from './item-images';
import { adviceFor, leftoverUseBy, LEFTOVER_TWIN_WINDOW_MS } from './leftover-dates';
import { dateWasChanged, defaultExpiryBasis } from './expiry-basis';
import { AddInventoryItemDto } from './dto/add-inventory-item.dto';
import { BatchAddInventoryItemsDto } from './dto/batch-add-inventory-items.dto';
import { UpdateInventoryItemDto } from './dto/update-inventory-item.dto';
import { DiscardInventoryItemDto } from './dto/discard-inventory-item.dto';
import { ConsumeInventoryItemsDto } from './dto/consume-inventory-items.dto';
import {
  normaliseWasteType,
  NOT_WASTE_REASONS,
  periodStart,
  rekeyCounts,
  toLegacyWasteType,
  WasteAnalyticsPeriod,
} from './waste-types';
import { GetInventoryQueryDto } from './dto/get-inventory-query.dto';
import { RedisService } from '../../redis/redis.service';
import { UserEventService } from '../user-events/user-event.service';
import { UserEventType } from '../../database/schemas/user-event.schema';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);
  private readonly CACHE_PREFIX = 'inventory';
  private readonly CACHE_TTL = 300; // 5 minutes

  constructor(
    @InjectModel(UserInventoryItem.name)
    private inventoryModel: Model<UserInventoryItemDocument>,
    @InjectModel(Ingredient.name)
    private ingredientModel: Model<IngredientDocument>,
    @InjectModel(ShoppingList.name)
    private shoppingListModel: Model<ShoppingListDocument>,
    @InjectModel(User.name)
    private userModel: Model<UserDocument>,
    @InjectModel(Recipe.name)
    private recipeModel: Model<RecipeDocument>,
    private readonly redisService: RedisService,
    private readonly userEventService: UserEventService,
  ) {}


  async getInventory(
    userId: string,
    query: GetInventoryQueryDto,
  ): Promise<UserInventoryItemDocument[]> {
    const filter: any = {
      userId: new Types.ObjectId(userId),
      isDiscarded: false,
    };

    if (query.storageLocation) {
      filter.storageLocation = query.storageLocation;
    }

    if (query.freshnessStatus) {
      filter.freshnessStatus = query.freshnessStatus;
    }

    if (query.search) {
      filter.name = { $regex: query.search, $options: 'i' };
    }

    if (query.expiringWithinDays) {
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + query.expiringWithinDays);
      filter.expiresAt = { $lte: futureDate, $gte: new Date() };
    }

    const items = await this.inventoryModel
      .find(filter)
      .populate('ingredientId', 'name heroImageUrl theme categoryId')
      .populate('categoryId', 'name isProduce')
      .sort({ position: 1, expiresAt: 1, createdAt: -1 })
      .lean()
      .exec();

    try {
      await this.fillMissingImages(items);
    } catch (e: unknown) {
      this.logger.warn('Kitchen item pictures failed:', (e as Error)?.message);
    }

    return items as UserInventoryItemDocument[];
  }

  async getInventoryGroupedByStorage(userId: string): Promise<{
    pantry: UserInventoryItemDocument[];
    fridge: UserInventoryItemDocument[];
    freezer: UserInventoryItemDocument[];
    other: UserInventoryItemDocument[];
    summary: {
      total: number;
      expiringSoon: number;
      expired: number;
    };
  }> {
    const cacheKey = `${this.CACHE_PREFIX}:grouped:v2:${userId}`;
    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch (e: unknown) {
      this.logger.warn('Cache read failed:', (e as Error)?.message);
    }

    const items = await this.inventoryModel
      .find({
        userId: new Types.ObjectId(userId),
        isDiscarded: false,
      })
      .populate('ingredientId', 'name heroImageUrl theme categoryId')
      .populate('categoryId', 'name isProduce')
      .sort({ position: 1, expiresAt: 1, createdAt: -1 })
      .lean()
      .exec();

    // Update freshness statuses in-memory before grouping
    const now = new Date();
    const threeDaysFromNow = new Date();
    threeDaysFromNow.setDate(now.getDate() + 3);

    const itemsWithStatus = items.map((item) => {
      if (item.expiresAt) {
        const expiresAt = new Date(item.expiresAt);
        if (expiresAt < now) {
          item.freshnessStatus = FreshnessStatus.EXPIRED;
        } else if (expiresAt <= threeDaysFromNow) {
          item.freshnessStatus = FreshnessStatus.EXPIRING_SOON;
        } else {
          item.freshnessStatus = FreshnessStatus.FRESH;
        }
      }
      return item;
    });

    const grouped = {
      pantry: itemsWithStatus.filter(
        (i) => i.storageLocation === StorageLocation.PANTRY,
      ),
      fridge: itemsWithStatus.filter(
        (i) => i.storageLocation === StorageLocation.FRIDGE,
      ),
      freezer: itemsWithStatus.filter(
        (i) => i.storageLocation === StorageLocation.FREEZER,
      ),
      other: itemsWithStatus.filter(
        (i) => i.storageLocation === StorageLocation.OTHER,
      ),
      summary: {
        total: itemsWithStatus.length,
        expiringSoon: itemsWithStatus.filter(
          (i) => i.freshnessStatus === FreshnessStatus.EXPIRING_SOON,
        ).length,
        expired: itemsWithStatus.filter(
          (i) => i.freshnessStatus === FreshnessStatus.EXPIRED,
        ).length,
      },
    };

    try {
      await this.redisService.set(cacheKey, JSON.stringify(grouped), this.CACHE_TTL);
    } catch (e: unknown) {
      this.logger.warn('Cache write failed:', (e as Error)?.message);
    }

    return grouped as any;
  }


  async countActiveItems(userId: string): Promise<number> {
    return this.inventoryModel.countDocuments({
      userId: new Types.ObjectId(userId),
      isDiscarded: { $ne: true },
    });
  }

  async addItem(
    userId: string,
    dto: AddInventoryItemDto,
  ): Promise<UserInventoryItemDocument> {
    const leftoverTitle = leftoverRecipeName(dto.name ?? '');
    let serverDatedLeftover = false;
    if (leftoverTitle) {
      const twin = await this.updateLeftoverTwin(userId, dto);
      if (twin) return twin;
      if (!dto.expiresAt) {
        serverDatedLeftover = true;
        dto = { ...dto, expiresAt: (await this.leftoverUseByDate(leftoverTitle, dto.storageLocation)).toISOString() };
      }
    }

    let enrichedData: any = { ...dto };
    if (dto.ingredientId && Types.ObjectId.isValid(dto.ingredientId)) {
      const ingredient = await this.ingredientModel
        .findById(dto.ingredientId)
        .lean()
        .exec();
      if (ingredient) {
        enrichedData.heroImageUrl = enrichedData.heroImageUrl || ingredient.heroImageUrl;
        enrichedData.categoryId = enrichedData.categoryId || ingredient.categoryId;
        enrichedData.name = enrichedData.name || ingredient.name;
      }
    }

    const item = await this.inventoryModel.create({
      ...enrichedData,
      userId: new Types.ObjectId(userId),
      ingredientId: dto.ingredientId && Types.ObjectId.isValid(dto.ingredientId)
        ? new Types.ObjectId(dto.ingredientId)
        : undefined,
      categoryId: enrichedData.categoryId && Types.ObjectId.isValid(enrichedData.categoryId)
        ? new Types.ObjectId(enrichedData.categoryId)
        : undefined,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      expiryBasis: dto.expiresAt
        ? serverDatedLeftover
          ? ExpiryBasis.ESTIMATED
          : dto.expiryBasis ?? defaultExpiryBasis(dto.source)
        : undefined,
      addedAt: new Date(),
      source: dto.source || InventoryItemSource.MANUAL,
      countries: dto.country ? [dto.country] : [],
    });

    try {
      await this.invalidateCache(userId);
    } catch (e) {
      this.logger.warn(`Cache invalidation failed after addItem: ${(e as Error).message}`);
    }
    this.logger.log(`Added inventory item "${item.name}" for user ${userId}`);

    // Funnel event: first time this user added any ingredient (idempotent)
    void this.userEventService.recordFirst(
      userId,
      UserEventType.FIRST_INGREDIENT_ADDED,
      { ingredientName: item.name, source: item.source },
    );

    return item;
  }

  /**
   * App builds before 19 Nov 2026 save a leftover twice within seconds (first
   * with no date, then with one). The second save updates the first instead
   * of adding a duplicate.
   */
  private async updateLeftoverTwin(
    userId: string,
    dto: AddInventoryItemDto,
  ): Promise<UserInventoryItemDocument | null> {
    const twin = await this.inventoryModel
      .findOne({
        userId: new Types.ObjectId(userId),
        name: dto.name,
        isDiscarded: { $ne: true },
        createdAt: { $gte: new Date(Date.now() - LEFTOVER_TWIN_WINDOW_MS) },
      })
      .sort({ createdAt: -1 })
      .exec();
    if (!twin) return null;

    if (dto.storageLocation) twin.storageLocation = dto.storageLocation as StorageLocation;
    if (dto.expiresAt) twin.expiresAt = new Date(dto.expiresAt);
    await twin.save();
    try {
      await this.invalidateCache(userId);
    } catch (e) {
      this.logger.warn(`Cache invalidation failed after leftover update: ${(e as Error).message}`);
    }
    return twin;
  }

  /** A leftover's use-by date from its recipe's storage advice, else by where it is stored. */
  private async leftoverUseByDate(recipeTitle: string, storageLocation?: string): Promise<Date> {
    let recipe: { fridgeKeepTime?: string; freezeKeepTime?: string } | null = null;
    try {
      recipe = (await this.recipeModel
        .findOne({ title: recipeTitle }, 'fridgeKeepTime freezeKeepTime')
        .collation({ locale: 'en', strength: 2 })
        .lean()
        .exec()) as any;
    } catch (e) {
      this.logger.warn(`Leftover advice lookup failed for "${recipeTitle}": ${(e as Error).message}`);
    }
    return leftoverUseBy(storageLocation, adviceFor(storageLocation, recipe), new Date());
  }

  async addBatch(
    userId: string,
    dto: BatchAddInventoryItemsDto,
  ): Promise<UserInventoryItemDocument[]> {
    const items = await Promise.all(
      dto.items.map((itemDto) => this.addItem(userId, itemDto)),
    );

    this.logger.log(
      `Batch added ${items.length} inventory items for user ${userId}`,
    );
    return items;
  }

  async updateItem(
    userId: string,
    itemId: string,
    dto: UpdateInventoryItemDto,
  ): Promise<UserInventoryItemDocument> {
    if (!Types.ObjectId.isValid(itemId)) {
      throw new BadRequestException('Invalid item ID');
    }

    const filter = {
      _id: new Types.ObjectId(itemId),
      userId: new Types.ObjectId(userId),
      isDiscarded: false,
    };

    // A date the person moved is theirs from then on ("entered"). Apps that
    // know say so; for the rest, compare with the stored date.
    let expiryBasis = dto.expiryBasis;
    if (dto.expiresAt && !expiryBasis) {
      const current = await this.inventoryModel.findOne(filter).select('expiresAt').lean().exec();
      if (current && dateWasChanged(current.expiresAt, dto.expiresAt)) {
        expiryBasis = ExpiryBasis.ENTERED;
      }
    }

    const item = await this.inventoryModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            ...dto,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
            expiryBasis,
          },
        },
        { new: true },
      )
      .exec();

    if (!item) {
      throw new NotFoundException('Inventory item not found');
    }

    try {
      await this.invalidateCache(userId);
    } catch (e) {
      this.logger.warn(`Cache invalidation failed after updateItem: ${(e as Error).message}`);
    }
    this.logger.log(`Updated inventory item ${itemId} for user ${userId}`);
    return item;
  }


  async deleteItem(userId: string, itemId: string): Promise<void> {
    if (!Types.ObjectId.isValid(itemId)) {
      throw new BadRequestException('Invalid item ID');
    }

    const result = await this.inventoryModel
      .findOneAndDelete({
        _id: new Types.ObjectId(itemId),
        userId: new Types.ObjectId(userId),
      })
      .exec();

    if (!result) {
      throw new NotFoundException('Inventory item not found');
    }

    try {
      await this.invalidateCache(userId);
    } catch (e) {
      this.logger.warn(`Cache invalidation failed after deleteItem: ${(e as Error).message}`);
    }
    this.logger.log(`Deleted inventory item ${itemId} for user ${userId}`);
  }


  async discardItem(
    userId: string,
    dto: DiscardInventoryItemDto,
  ): Promise<UserInventoryItemDocument> {
    if (!Types.ObjectId.isValid(dto.itemId)) {
      throw new BadRequestException('Invalid item ID');
    }

    const item = await this.inventoryModel
      .findOne({
        _id: new Types.ObjectId(dto.itemId),
        userId: new Types.ObjectId(userId),
        isDiscarded: false,
      })
      .exec();

    if (!item) {
      throw new NotFoundException('Inventory item not found');
    }

    const isPartialDiscard =
      dto.discardedQuantity !== undefined &&
      dto.discardedQuantity > 0 &&
      dto.discardedQuantity < item.quantity;

    if (isPartialDiscard) {
      item.quantity -= dto.discardedQuantity!;
      await item.save();

      const discardRecord = await this.inventoryModel.create({
        userId: new Types.ObjectId(userId),
        ingredientId: item.ingredientId,
        name: item.name,
        quantity: dto.discardedQuantity,
        unit: item.unit,
        storageLocation: item.storageLocation,
        source: item.source,
        isDiscarded: true,
        wasteType: normaliseWasteType(dto.wasteType),
        discardReason: dto.reason,
        discardNotes: dto.notes,
        discardedAt: new Date(),
        discardedQuantity: dto.discardedQuantity,
        heroImageUrl: item.heroImageUrl,
        categoryId: item.categoryId,
        countries: item.countries,
      });

      if (dto.addToShoppingList) {
        await this.addToShoppingList(userId, item);
      }

      try {
        await this.invalidateCache(userId);
      } catch (e) {
        this.logger.warn(`Cache invalidation failed after partial discard: ${(e as Error).message}`);
      }
      this.logger.log(
        `Partially discarded ${dto.discardedQuantity} ${item.unit} of "${item.name}" for user ${userId}`,
      );
      return discardRecord;
    }

    item.isDiscarded = true;
    item.wasteType = normaliseWasteType(dto.wasteType);
    item.discardReason = dto.reason;
    item.discardNotes = dto.notes;
    item.discardedAt = new Date();
    item.discardedQuantity = item.quantity;
    await item.save();

    if (dto.addToShoppingList) {
      await this.addToShoppingList(userId, item);
    }

    try {
      await this.invalidateCache(userId);
    } catch (e) {
      this.logger.warn(`Cache invalidation failed after full discard: ${(e as Error).message}`);
    }
    this.logger.log(
      `Fully discarded "${item.name}" (${dto.reason}, ${dto.wasteType}) for user ${userId}`,
    );
    return item;
  }


  /**
   * Consume inventory items after cooking a recipe.
   * For each ingredient in the list, finds the matching inventory item
   * (preferring the one expiring soonest to reduce waste) and marks it
   * as discarded with reason COOKED.
   */
  async consumeItems(
    userId: string,
    dto: ConsumeInventoryItemsDto,
  ): Promise<{ consumed: number; items: UserInventoryItemDocument[] }> {
    const userOid = new Types.ObjectId(userId);
    const consumedItems: UserInventoryItemDocument[] = [];

    for (const ingredient of dto.ingredients) {
      if (!Types.ObjectId.isValid(ingredient.ingredientId)) {
        this.logger.warn(
          `Skipping invalid ingredientId: ${ingredient.ingredientId}`,
        );
        continue;
      }

      const ingredientOid = new Types.ObjectId(ingredient.ingredientId);

      // Find the inventory item with this ingredientId, preferring the one expiring soonest
      const item = await this.inventoryModel
        .findOne({
          userId: userOid,
          ingredientId: ingredientOid,
          isDiscarded: false,
        })
        .sort({ expiresAt: 1 }) // expiring soonest first to reduce waste
        .exec();

      if (item) {
        // Eaten in a recipe: leaves the kitchen, but is not waste.
        item.isDiscarded = true;
        item.discardReason = DiscardReason.CONSUMED;
        item.wasteType = undefined;
        item.discardedAt = new Date();
        item.discardedQuantity = item.quantity;
        await item.save();
        consumedItems.push(item);
      }
    }

    if (consumedItems.length > 0) {
      try {
        await this.invalidateCache(userId);
      } catch (e) {
        this.logger.warn(`Cache invalidation failed after consume: ${(e as Error).message}`);
      }
      this.logger.log(
        `Consumed ${consumedItems.length} inventory items for user ${userId} (recipe: ${dto.recipeId || 'unknown'})`,
      );
    }

    return {
      consumed: consumedItems.length,
      items: consumedItems,
    };
  }


  async getExpiringItems(
    userId: string,
    withinDays = 3,
  ): Promise<UserInventoryItemDocument[]> {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + withinDays);

    return this.inventoryModel
      .find({
        userId: new Types.ObjectId(userId),
        isDiscarded: false,
        expiresAt: { $lte: futureDate, $gte: new Date() },
      })
      .populate('ingredientId', 'name heroImageUrl theme')
      .sort({ expiresAt: 1 })
      .lean()
      .exec();
  }


  /**
   * Personal waste analytics. `period` limits it to a rolling window on
   * discardedAt; items eaten through a recipe are never counted as waste.
   * Bin keys use the current categories unless `legacyKeys` is set (for
   * apps older than NEW_WASTE_KEYS_MIN_VERSION).
   */
  async getWasteAnalytics(
    userId: string,
    options: { period?: WasteAnalyticsPeriod; legacyKeys?: boolean } = {},
  ): Promise<{
    period: WasteAnalyticsPeriod;
    totalDiscarded: number;
    byWasteType: Record<string, number>;
    byReason: Record<string, number>;
    byMonth: { month: string; count: number; quantity: number }[];
    topWastedItems: { name: string; count: number; totalQuantity: number }[];
    summary: {
      itemsNotUsed: number;
      itemsUsed: number;
      foodOrganics: number;
      generalWaste: number;
      recycling: number;
    };
  }> {
    const userOid = new Types.ObjectId(userId);
    const period = options.period ?? 'all';
    const from = periodStart(period);
    const inWindow = from ? { discardedAt: { $gte: from } } : {};
    const wasteMatch = {
      userId: userOid,
      isDiscarded: true,
      discardReason: { $nin: NOT_WASTE_REASONS },
      ...inWindow,
    };

    const [byWasteType, byReason, byMonth, topWasted, totalCount, usedCount] =
      await Promise.all([
        this.inventoryModel.aggregate([
          { $match: wasteMatch },
          { $group: { _id: '$wasteType', count: { $sum: 1 } } },
        ]),
        this.inventoryModel.aggregate([
          { $match: wasteMatch },
          { $group: { _id: '$discardReason', count: { $sum: 1 } } },
        ]),
        this.inventoryModel.aggregate([
          { $match: wasteMatch },
          {
            $group: {
              _id: {
                year: { $year: '$discardedAt' },
                month: { $month: '$discardedAt' },
              },
              count: { $sum: 1 },
              quantity: { $sum: '$discardedQuantity' },
            },
          },
          { $sort: { '_id.year': -1, '_id.month': -1 } },
          { $limit: 12 },
        ]),
        this.inventoryModel.aggregate([
          { $match: wasteMatch },
          {
            $group: {
              _id: '$name',
              count: { $sum: 1 },
              totalQuantity: { $sum: '$discardedQuantity' },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 10 },
        ]),
        this.inventoryModel.countDocuments(wasteMatch),
        this.inventoryModel.countDocuments({
          userId: userOid,
          isDiscarded: true,
          discardReason: { $in: NOT_WASTE_REASONS },
          ...inWindow,
        }),
      ]);

    const rawByType: Record<string, number> = Object.fromEntries(
      byWasteType.map((r) => [r._id || 'unknown', r.count]),
    );
    // Old records hold the old bins; report everything under the current ones.
    const current = rekeyCounts(rawByType, (key) => normaliseWasteType(key));

    return {
      period,
      totalDiscarded: totalCount,
      byWasteType: options.legacyKeys
        ? rekeyCounts(current, (key) => toLegacyWasteType(key))
        : current,
      byReason: Object.fromEntries(
        byReason.map((r) => [r._id || 'unknown', r.count]),
      ),
      byMonth: byMonth.map((r) => ({
        month: `${r._id.year}-${String(r._id.month).padStart(2, '0')}`,
        count: r.count,
        quantity: r.quantity,
      })),
      topWastedItems: topWasted.map((r) => ({
        name: r._id,
        count: r.count,
        totalQuantity: r.totalQuantity,
      })),
      summary: {
        itemsNotUsed: totalCount,
        itemsUsed: usedCount,
        foodOrganics: current[WasteType.FOOD_ORGANICS] ?? 0,
        generalWaste: current[WasteType.GENERAL_WASTE] ?? 0,
        recycling: current[WasteType.RECYCLING] ?? 0,
      },
    };
  }

  async getOutOfStockStaples(userId: string): Promise<string[]> {
    const staples = await this.inventoryModel
      .find({
        userId: new Types.ObjectId(userId),
        isStaple: true,
        isDiscarded: false,
      })
      .lean()
      .exec();

    const outOfStock = staples.filter((item) => item.quantity <= 0);
    return outOfStock.map((item) => item.name);
  }


  async getInventoryIngredientIds(userId: string): Promise<string[]> {
    const items = await this.inventoryModel
      .find({
        userId: new Types.ObjectId(userId),
        isDiscarded: false,
        ingredientId: { $exists: true, $ne: null },
      })
      .select('ingredientId')
      .lean()
      .exec();

    return items
      .map((i) => i.ingredientId?.toString())
      .filter(Boolean) as string[];
  }


  private async addToShoppingList(
    userId: string,
    item: UserInventoryItemDocument,
  ): Promise<void> {
    try {
      // Leftover dishes / cooked meals (InventoryItemSource.RECIPE) should not be
      // added to the shopping list — they're not items you go buy at the store.
      if (item.source === InventoryItemSource.RECIPE) {
        this.logger.log(
          `Skipping shopping-list add for recipe leftover "${item.name}" (user ${userId})`,
        );
        return;
      }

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
      }

      list.items.push({
        ingredientId: item.ingredientId,
        ingredientName: item.name,
        quantity: String(item.quantity),
        unit: item.unit,
        source: ShoppingListItemSource.MANUAL,
        status: ShoppingListItemStatus.PENDING,
        addedAt: new Date(),
      } as any);

      list.updatedAt = new Date();
      await list.save();

      this.logger.log(
        `Auto-added "${item.name}" to shopping list for user ${userId}`,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to auto-add to shopping list: ${(error as Error)?.message}`,
      );
    }
  }

  /** Ingredient names and pictures, rebuilt at most every 10 minutes. */
  private ingredientImages: {
    at: number;
    index: IngredientNameIndex;
    imageById: Map<string, string>;
  } | null = null;

  private async getIngredientImages() {
    const TEN_MINUTES = 10 * 60 * 1000;
    if (this.ingredientImages && Date.now() - this.ingredientImages.at < TEN_MINUTES) {
      return this.ingredientImages;
    }
    const docs = await this.ingredientModel
      .find({ heroImageUrl: { $nin: [null, ''] } }, 'name aliases heroImageUrl')
      .lean()
      .exec();
    const imageById = new Map<string, string>();
    const matchable = docs.map((d: any) => {
      const id = String(d._id);
      imageById.set(id, d.heroImageUrl);
      return { id, name: d.name ?? '', aliases: d.aliases ?? [] };
    });
    this.ingredientImages = { at: Date.now(), index: buildNameIndex(matchable), imageById };
    return this.ingredientImages;
  }

  /**
   * Items with no picture (not linked to an ingredient: receipt scans, voice,
   * typed names, leftovers) get one: the recipe's for a leftover, otherwise the
   * best-matching ingredient's. Saved on the item so it's only worked out once.
   */
  private async fillMissingImages(items: any[]): Promise<void> {
    const missing = items.filter(
      (i) => !i.heroImageUrl && !(i.ingredientId && typeof i.ingredientId === 'object' && i.ingredientId.heroImageUrl),
    );
    if (!missing.length) return;

    const titles = [...new Set(missing.map((i) => leftoverRecipeName(i.name ?? '')).filter(Boolean) as string[])];
    const recipeImage = new Map<string, string>();
    if (titles.length) {
      const recipes = await this.recipeModel
        .find({ title: { $in: titles }, heroImageUrl: { $nin: [null, ''] } }, 'title heroImageUrl')
        .collation({ locale: 'en', strength: 2 })
        .lean()
        .exec();
      for (const r of recipes as any[]) recipeImage.set(String(r.title).toLowerCase(), r.heroImageUrl);
    }

    const { index, imageById } = await this.getIngredientImages();
    const updates: any[] = [];
    for (const item of missing) {
      const title = leftoverRecipeName(item.name ?? '');
      const url =
        (title && recipeImage.get(title.toLowerCase())) || ingredientImageFor(item.name ?? '', index, imageById);
      if (!url) continue;
      item.heroImageUrl = url;
      updates.push({
        updateOne: {
          filter: { _id: item._id, heroImageUrl: { $in: [null, ''] } },
          update: { $set: { heroImageUrl: url } },
        },
      });
    }
    if (updates.length) await this.inventoryModel.bulkWrite(updates, { ordered: false });
  }

  /** For writers outside this service (Saveful Savers auto-add): drop the user's My Kitchen caches. */
  async refreshUserCache(userId: string): Promise<void> {
    await this.invalidateCache(userId);
  }

  private async invalidateCache(userId: string): Promise<void> {
    try {
      await this.redisService.del(`${this.CACHE_PREFIX}:grouped:v2:${userId}`);
    } catch (e: unknown) {
      this.logger.warn('Cache invalidation failed:', (e as Error)?.message);
    }
    // Also clear the AI meal-suggestions cache so the next fetch re-computes
    // against the updated inventory instead of returning stale suggestions.
    try {
      await this.redisService.delByPattern(`inventory-ai:suggestions:quick:${userId}*`);
    } catch (e: unknown) {
      this.logger.warn('AI suggestions cache invalidation failed:', (e as Error)?.message);
    }
  }

  async adminGetInventoryOverview(): Promise<{
    totalUsers: number;
    totalItems: number;
    totalDiscarded: number;
    avgItemsPerUser: number;
    topWastedIngredients: { name: string; count: number }[];
    wasteByType: { type: string; count: number }[];
  }> {
    const [totalItems, totalDiscarded, distinctUsers, topWasted, wasteByType] =
      await Promise.all([
        this.inventoryModel.countDocuments({ isDiscarded: false }),
        this.inventoryModel.countDocuments({ isDiscarded: true }),
        this.inventoryModel.distinct('userId', { isDiscarded: false }),
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true } },
          { $group: { _id: '$name', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 10 },
        ]),
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true, wasteType: { $exists: true } } },
          { $group: { _id: '$wasteType', count: { $sum: 1 } } },
        ]),
      ]);

    const totalUsers = distinctUsers.length;

    return {
      totalUsers,
      totalItems,
      totalDiscarded,
      avgItemsPerUser: totalUsers > 0 ? Math.round(totalItems / totalUsers) : 0,
      topWastedIngredients: topWasted.map((r) => ({
        name: r._id,
        count: r.count,
      })),
      wasteByType: wasteByType.map((r) => ({
        type: r._id || 'unknown',
        count: r.count,
      })),
    };
  }

  async adminGetGlobalWasteAnalytics(): Promise<{
    totalDiscarded: number;
    byWasteType: Record<string, number>;
    byReason: Record<string, number>;
    byMonth: { month: string; count: number; quantity: number }[];
    topWastedItems: { name: string; count: number; totalQuantity: number }[];
  }> {
    const [byWasteType, byReason, byMonth, topWasted, totalCount] =
      await Promise.all([
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true } },
          { $group: { _id: '$wasteType', count: { $sum: 1 } } },
        ]),
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true } },
          { $group: { _id: '$discardReason', count: { $sum: 1 } } },
        ]),
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true } },
          {
            $group: {
              _id: {
                year: { $year: '$discardedAt' },
                month: { $month: '$discardedAt' },
              },
              count: { $sum: 1 },
              quantity: { $sum: '$discardedQuantity' },
            },
          },
          { $sort: { '_id.year': -1, '_id.month': -1 } },
          { $limit: 12 },
        ]),
        this.inventoryModel.aggregate([
          { $match: { isDiscarded: true } },
          {
            $group: {
              _id: '$name',
              count: { $sum: 1 },
              totalQuantity: { $sum: '$discardedQuantity' },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 10 },
        ]),
        this.inventoryModel.countDocuments({ isDiscarded: true }),
      ]);

    return {
      totalDiscarded: totalCount,
      byWasteType: Object.fromEntries(
        byWasteType.map((r) => [r._id || 'unknown', r.count]),
      ),
      byReason: Object.fromEntries(
        byReason.map((r) => [r._id || 'unknown', r.count]),
      ),
      byMonth: byMonth.map((r) => ({
        month: `${r._id.year}-${String(r._id.month).padStart(2, '0')}`,
        count: r.count,
        quantity: r.quantity,
      })),
      topWastedItems: topWasted.map((r) => ({
        name: r._id,
        count: r.count,
        totalQuantity: r.totalQuantity,
      })),
    };
  }

  async adminGetGlobalExpiringItems(days = 3): Promise<{
    total: number;
    users: { userId: string; email: string; expiringCount: number }[];
  }> {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    const results = await this.inventoryModel.aggregate([
      {
        $match: {
          isDiscarded: false,
          expiresAt: { $lte: futureDate, $gte: new Date() },
        },
      },
      {
        $group: {
          _id: '$userId',
          expiringCount: { $sum: 1 },
        },
      },
      { $sort: { expiringCount: -1 } },
      { $limit: 50 },
    ]);

    const userIds = results.map((r) => r._id);
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('email')
      .lean()
      .exec();
    const userMap = new Map(users.map((u) => [u._id.toString(), u.email]));

    return {
      total: results.reduce((sum, r) => sum + r.expiringCount, 0),
      users: results.map((r) => ({
        userId: r._id.toString(),
        email: userMap.get(r._id.toString()) || 'unknown',
        expiringCount: r.expiringCount,
      })),
    };
  }

  async adminDeleteItem(itemId: string): Promise<void> {
    const item = await this.inventoryModel.findByIdAndDelete(itemId).exec();
    if (!item) {
      throw new NotFoundException('Inventory item not found');
    }
    await this.invalidateCache(item.userId.toString()).catch((e) =>
      this.logger.warn(`Cache invalidation failed after adminDelete: ${(e as Error).message}`),
    );
  }

  async reorderItems(
    userId: string,
    itemIds: string[],
  ): Promise<{ success: boolean; updated: number }> {
    if (!Array.isArray(itemIds) || itemIds.length === 0) {
      return { success: true, updated: 0 };
    }
    const MAX = 5000;
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const id of itemIds) {
      if (typeof id !== 'string') continue;
      if (!Types.ObjectId.isValid(id)) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      deduped.push(id);
      if (deduped.length >= MAX) break;
    }
    if (deduped.length === 0) {
      return { success: true, updated: 0 };
    }

    const userOid = new Types.ObjectId(userId);
    const ops = deduped.map((id, index) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(id), userId: userOid },
        update: { $set: { position: index } },
      },
    }));

    const result = await this.inventoryModel.bulkWrite(ops, { ordered: false });
    await this.invalidateCache(userId).catch((e) =>
      this.logger.warn(
        `Cache invalidation failed after reorder: ${(e as Error).message}`,
      ),
    );
    return {
      success: true,
      updated: result.modifiedCount ?? deduped.length,
    };
  }
}
