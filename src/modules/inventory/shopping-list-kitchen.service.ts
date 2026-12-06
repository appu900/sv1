import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import {
  KitchenQueueEntry,
  ShoppingList,
  ShoppingListDocument,
} from '../../database/schemas/shopping-list.schema';
import {
  Ingredient,
  IngredientDocument,
} from '../../database/schemas/ingredient.schema';
import { User, UserDocument } from '../../database/schemas/user.auth.schema';
import {
  InventoryItemSource,
  UserInventoryItemDocument,
} from '../../database/schemas/user-inventory.schema';
import { InventoryService } from './inventory.service';
import { InventoryAiService } from './inventory-ai.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { RedisService } from '../../redis/redis.service';
import { ShoppingLine } from './shopping-list-parse';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A run that has held items this long is taken to have died; its items are retried. */
export const CLAIM_STALE_MS = 15 * MINUTE_MS;

/** Items still waiting after this long (in practice: plan limit never freed) are dropped. */
export const GIVE_UP_MS = 7 * DAY_MS;

/** The sweep leaves just-ticked items to the app's own request, which shows the upgrade prompt. */
export const SWEEP_GRACE_MS = 2 * MINUTE_MS;

/** My Kitchen waits at most this long for waiting items before loading without them. */
const LOAD_WAIT_MS = 12 * 1000;

const SWEEP_LOCK_KEY = 'lock:shopping-list-kitchen-sweep';
const SWEEP_LOCK_TTL_SECONDS = 9 * 60;
const SWEEP_MAX_USERS = 500;

export interface AddQueuedResult {
  items: UserInventoryItemDocument[];
  quota: Awaited<ReturnType<SubscriptionService['enforceLiveLimit']>> | null;
}

function isLimitReached(error: unknown): boolean {
  return (
    error instanceof ForbiddenException &&
    (error.getResponse() as { code?: string })?.code === 'LIMIT_REACHED'
  );
}

/**
 * Gets ticked-off shopping-list items into My Kitchen.
 *
 * Ticking an item queues it on its list (ShoppingListService). This empties
 * the queue: when the app asks (straight after ticking), before My Kitchen
 * loads, and every ten minutes. Each item is claimed by one run at a time and
 * leaves the queue only once it is in My Kitchen, so a failed request, a
 * closed app or a server restart delays it rather than losing it.
 */
@Injectable()
export class ShoppingListKitchenService {
  private readonly logger = new Logger(ShoppingListKitchenService.name);

  constructor(
    @InjectModel(ShoppingList.name)
    private readonly listModel: Model<ShoppingListDocument>,
    @InjectModel(Ingredient.name)
    private readonly ingredientModel: Model<IngredientDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly inventoryService: InventoryService,
    private readonly inventoryAi: InventoryAiService,
    private readonly subscriptionService: SubscriptionService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Adds everything the user has waiting. Throws LIMIT_REACHED when the plan
   * has no room, before claiming anything, so the items wait for an upgrade.
   */
  async addQueued(userId: string, country?: string): Promise<AddQueuedResult> {
    const uid = new Types.ObjectId(userId);
    const now = new Date();
    const fresh = new Date(now.getTime() - GIVE_UP_MS);

    const lists = await this.listModel
      .find({ userId: uid, 'kitchenQueue.queuedAt': { $gte: fresh } }, { kitchenQueue: 1 })
      .lean()
      .exec();
    const waiting = lists.reduce(
      (n, list) => n + list.kitchenQueue.filter((e) => e.queuedAt >= fresh).length,
      0,
    );
    if (waiting === 0) return { items: [], quota: null };

    // Counts items another run holds too, so the person who just ticked them
    // still gets the upgrade prompt even if a background run got there first.
    const current = await this.inventoryService.countActiveItems(userId);
    const quota = await this.subscriptionService.enforceLiveLimit(
      userId,
      'ingredients',
      current,
      waiting,
    );

    const token = randomUUID();
    const listIds = lists.map((list) => list._id);
    await this.listModel
      .updateMany(
        { _id: { $in: listIds } },
        { $set: { 'kitchenQueue.$[q].claim': token, 'kitchenQueue.$[q].claimedAt': now } },
        {
          arrayFilters: [
            {
              'q.queuedAt': { $gte: fresh },
              // Unclaimed (claimedAt is set and cleared with claim), or held too long.
              'q.claimedAt': { $not: { $gte: new Date(now.getTime() - CLAIM_STALE_MS) } },
            },
          ],
        },
      )
      .exec();

    const claimed = (
      await this.listModel.find({ _id: { $in: listIds } }, { kitchenQueue: 1 }).lean().exec()
    ).flatMap((list) => list.kitchenQueue.filter((e) => e.claim === token));
    if (claimed.length === 0) return { items: [], quota };

    let items: UserInventoryItemDocument[];
    try {
      const lines = await this.toLines(claimed);
      const parsed = lines.length
        ? await this.inventoryAi.parseShoppingLines(
            lines,
            country ?? (await this.countryOf(uid)),
            userId,
          )
        : [];
      items = parsed.length
        ? await this.inventoryService.addBatch(userId, {
            items: parsed.map((item) => ({
              ...item,
              expiresAt: new Date(Date.now() + item.expiryDays * DAY_MS).toISOString(),
              source: InventoryItemSource.SHOPPING_LIST,
            })),
          } as any)
        : [];
    } catch (error) {
      await this.release(listIds, token);
      throw error;
    }

    try {
      await this.listModel
        .updateMany({ _id: { $in: listIds } }, { $pull: { kitchenQueue: { claim: token } } })
        .exec();
    } catch (error) {
      // The items are in My Kitchen; leaving them claimed only risks a repeat
      // after CLAIM_STALE_MS, which beats undoing the add.
      this.logger.error(
        `Added ${items.length} items for user ${userId} but could not clear them from the queue: ${(error as Error)?.message}`,
      );
    }

    this.logger.log(
      `Added ${claimed.length} ticked-off shopping-list items to My Kitchen for user ${userId} (${items.length} kitchen items)`,
    );
    return { items, quota };
  }

  /**
   * Before My Kitchen loads: adds anything still waiting (a request that
   * failed, an app closed mid-add). Never fails or long-delays the load.
   */
  async addQueuedBeforeLoad(userId: string): Promise<void> {
    const run = this.addQueued(userId).catch((error) => {
      if (!isLimitReached(error)) {
        this.logger.warn(
          `Could not add waiting shopping-list items for user ${userId}: ${(error as Error)?.message}`,
        );
      }
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LOAD_WAIT_MS);
    });
    await Promise.race([run, timeout]);
    clearTimeout(timer);
  }

  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'shopping-list-to-kitchen' })
  async sweep(): Promise<void> {
    const token = randomUUID();
    try {
      if (!(await this.redis.setIfAbsent(SWEEP_LOCK_KEY, token, SWEEP_LOCK_TTL_SECONDS))) return;
    } catch (error) {
      this.logger.warn(`Skipping shopping-list sweep, no lock: ${(error as Error)?.message}`);
      return;
    }
    try {
      await this.sweepOnce();
    } catch (error) {
      this.logger.error(`Shopping-list sweep failed: ${(error as Error)?.message}`);
    } finally {
      try {
        await this.redis.releaseLock(SWEEP_LOCK_KEY, token);
      } catch {
        // Expires on its own.
      }
    }
  }

  /** Adds items whose own request never finished, and drops ones waiting past GIVE_UP_MS. */
  async sweepOnce(now = new Date()): Promise<{ users: number; added: number; dropped: number }> {
    const fresh = new Date(now.getTime() - GIVE_UP_MS);

    const old = await this.listModel
      .updateMany(
        { 'kitchenQueue.queuedAt': { $lt: fresh } },
        { $pull: { kitchenQueue: { queuedAt: { $lt: fresh } } } },
      )
      .exec();

    const userIds: Types.ObjectId[] = await this.listModel
      .distinct('userId', {
        kitchenQueue: {
          $elemMatch: { queuedAt: { $gte: fresh, $lte: new Date(now.getTime() - SWEEP_GRACE_MS) } },
        },
      })
      .exec();

    let added = 0;
    for (const userId of userIds.slice(0, SWEEP_MAX_USERS)) {
      try {
        added += (await this.addQueued(String(userId))).items.length;
      } catch (error) {
        if (!isLimitReached(error)) {
          this.logger.warn(
            `Shopping-list sweep could not add items for user ${userId}: ${(error as Error)?.message}`,
          );
        }
      }
    }

    if (userIds.length || old.modifiedCount) {
      this.logger.log(
        `Shopping-list sweep: ${userIds.length} users, ${added} kitchen items added, ${old.modifiedCount} lists had items dropped after ${GIVE_UP_MS / DAY_MS} days`,
      );
    }
    return { users: userIds.length, added, dropped: old.modifiedCount };
  }

  /** Lets another run take the items straight away. */
  private async release(listIds: Types.ObjectId[], token: string): Promise<void> {
    try {
      await this.listModel
        .updateMany(
          { _id: { $in: listIds }, 'kitchenQueue.claim': token },
          { $set: { 'kitchenQueue.$[q].claim': null, 'kitchenQueue.$[q].claimedAt': null } },
          { arrayFilters: [{ 'q.claim': token }] },
        )
        .exec();
    } catch (error) {
      this.logger.warn(
        `Could not release shopping-list items (retried after ${CLAIM_STALE_MS / MINUTE_MS} min): ${(error as Error)?.message}`,
      );
    }
  }

  /** Queue entries as the lines the app used to send. Entries with no name are skipped. */
  private async toLines(entries: KitchenQueueEntry[]): Promise<ShoppingLine[]> {
    const ids = entries.filter((e) => !e.ingredientName && e.ingredientId).map((e) => e.ingredientId);
    const names = new Map(
      (ids.length
        ? await this.ingredientModel.find({ _id: { $in: ids } }, { name: 1 }).lean().exec()
        : []
      ).map((ingredient) => [String(ingredient._id), ingredient.name]),
    );

    return entries.flatMap((entry) => {
      const name = entry.ingredientName || names.get(String(entry.ingredientId));
      if (!name) return [];
      return [
        {
          ingredientId: entry.ingredientId ? String(entry.ingredientId) : undefined,
          name,
          quantity: entry.quantity || '1',
          unit: entry.unit || '',
        },
      ];
    });
  }

  private async countryOf(uid: Types.ObjectId): Promise<string | undefined> {
    const user = await this.userModel.findById(uid, { country: 1 }).lean().exec();
    return user?.country || undefined;
  }
}
