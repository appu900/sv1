import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ExpiryBasis,
  FreshnessStatus,
  InventoryItemSource,
  StorageLocation,
  UserInventoryItem,
  UserInventoryItemDocument,
} from '../../../database/schemas/user-inventory.schema';
import { InventoryService } from '../../inventory/inventory.service';
import { KitchenAdded, KitchenLine, SaversKitchen } from './ports';

/**
 * Savers → My Kitchen. Writes `userinventoryitems` directly with an upsert per (user, order, line) (partial unique
 * index `savers_order_line_unique`), the same document shape `InventoryService.addItem` creates, then drops the
 * user's My Kitchen cache through InventoryService. Not through `addItem`, because that is not idempotent and would
 * count against the free plan's live-item limit: these items were bought, and adding them is a convenience.
 */
@Injectable()
export class SaversKitchenAdapter implements SaversKitchen {
  private readonly logger = new Logger(SaversKitchenAdapter.name);

  constructor(
    @InjectModel(UserInventoryItem.name) private readonly model: Model<UserInventoryItemDocument>,
    private readonly inventory: InventoryService,
  ) {}

  async addLines(
    userId: string,
    country: string | null,
    orderId: string,
    lines: KitchenLine[],
  ): Promise<KitchenAdded[]> {
    if (!lines.length) return [];
    const uid = new Types.ObjectId(userId);
    const now = new Date();
    type Ops = Parameters<Model<UserInventoryItemDocument>['bulkWrite']>[0];
    const ops = lines.map((l) => ({
      updateOne: {
        filter: { userId: uid, saversOrderId: orderId, saversLineId: l.lineId },
        update: {
          $setOnInsert: {
            userId: uid,
            saversOrderId: orderId,
            saversLineId: l.lineId,
            name: l.name,
            quantity: Math.max(1, l.quantity),
            unit: 'item',
            storageLocation: l.storageLocation === 'fridge' ? StorageLocation.FRIDGE : StorageLocation.PANTRY,
            ...(l.ingredient ? { ingredientId: new Types.ObjectId(l.ingredient.ingredientId) } : {}),
            ...(l.ingredient?.categoryId ? { categoryId: new Types.ObjectId(l.ingredient.categoryId) } : {}),
            ...(l.ingredient?.heroImageUrl ? { heroImageUrl: l.ingredient.heroImageUrl } : {}),
            ...(l.expiresAt ? { expiresAt: l.expiresAt } : {}),
            ...(l.expiresAt && l.expiryBasis
              ? { expiryBasis: l.expiryBasis === 'entered' ? ExpiryBasis.ENTERED : ExpiryBasis.ESTIMATED }
              : {}),
            ...(l.note ? { saversNote: l.note } : {}),
            source: InventoryItemSource.SAVERS,
            freshnessStatus: FreshnessStatus.FRESH,
            addedAt: now,
            isDiscarded: false,
            autoDiscarded: false,
            countries: country ? [country] : [],
            isStaple: false,
            position: 0,
            createdAt: now,
            updatedAt: now,
          },
        },
        upsert: true,
      },
    }));
    // timestamps: false: createdAt/updatedAt are set on insert only, so a replay leaves the item untouched.
    const res = await this.model.bulkWrite(ops as unknown as Ops, { ordered: false, timestamps: false });
    const createdIdx = new Set(Object.keys(res.upsertedIds ?? {}).map(Number));
    const rows = await this.model
      .find(
        { userId: uid, saversOrderId: orderId, saversLineId: { $in: lines.map((l) => l.lineId) } },
        { _id: 1, saversLineId: 1, name: 1, ingredientId: 1 },
      )
      .lean();
    const byLine = new Map(rows.map((r) => [r.saversLineId, r]));
    if (createdIdx.size) {
      await this.inventory
        .refreshUserCache(userId)
        .catch((e: Error) => this.logger.warn(`My Kitchen cache not refreshed: ${e.name}`));
    }
    return lines.flatMap((l, i) => {
      const r = byLine.get(l.lineId);
      return r
        ? [
            {
              inventoryItemId: String(r._id),
              lineId: l.lineId,
              name: r.name,
              ingredientId: r.ingredientId ? String(r.ingredientId) : null,
              created: createdIdx.has(i),
            },
          ]
        : [];
    });
  }

  async itemsFor(userId: string, orderId: string) {
    const rows = await this.model
      .find(
        { userId: new Types.ObjectId(userId), saversOrderId: orderId },
        { _id: 1, name: 1, ingredientId: 1, saversNote: 1 },
      )
      .sort({ _id: 1 })
      .lean();
    return rows.map((r) => ({
      inventoryItemId: String(r._id),
      name: r.name,
      ingredientId: r.ingredientId ? String(r.ingredientId) : null,
      note: r.saversNote ?? null,
    }));
  }
}
