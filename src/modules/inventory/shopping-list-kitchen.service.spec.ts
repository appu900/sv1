import { ForbiddenException } from '@nestjs/common';
import mongoose, { Model, Types } from 'mongoose';
import {
  ShoppingList,
  ShoppingListDocument,
  ShoppingListItemStatus,
  ShoppingListSchema,
} from '../../database/schemas/shopping-list.schema';
import { Ingredient, IngredientSchema } from '../../database/schemas/ingredient.schema';
import { User, UserSchema } from '../../database/schemas/user.auth.schema';
import { ShoppingListService } from '../shopping-list/shopping-list.service';
import {
  CLAIM_STALE_MS,
  GIVE_UP_MS,
  ShoppingListKitchenService,
} from './shopping-list-kitchen.service';

/**
 * The queue relies on MongoDB's array updates, so these run against a real
 * server and are skipped without one:
 *   MONGO_TEST_URI=mongodb://127.0.0.1:27017 npx jest shopping-list-kitchen
 */
const uri = process.env.MONGO_TEST_URI;
const describeWithMongo = uri ? describe : describe.skip;

const { PENDING, PURCHASED } = ShoppingListItemStatus;
const MINUTE = 60 * 1000;

const asKitchenItems = (lines: any[]) =>
  lines.map((line) => ({
    ingredientId: line.ingredientId,
    name: line.name,
    quantity: Number(line.quantity) || 1,
    unit: line.unit || 'piece',
    storageLocation: 'pantry',
    expiryDays: 7,
    confidence: 1,
  }));

const slowly = (lines: any[]) =>
  new Promise<any[]>((resolve) => setTimeout(() => resolve(asKitchenItems(lines)), 100));

describeWithMongo('ShoppingListKitchenService (MongoDB)', () => {
  let conn: mongoose.Connection;
  let lists: Model<ShoppingListDocument>;
  let ingredients: Model<any>;
  let users: Model<any>;
  let kitchen: any[];
  const userId = new Types.ObjectId().toString();

  beforeAll(async () => {
    conn = await mongoose
      .createConnection(uri!, { dbName: `sv1-kitchen-test-${process.pid}` })
      .asPromise();
    lists = conn.model(ShoppingList.name, ShoppingListSchema) as any;
    ingredients = conn.model(Ingredient.name, IngredientSchema);
    users = conn.model(User.name, UserSchema);
    await lists.init();
  });

  afterAll(async () => {
    await conn.dropDatabase();
    await conn.close();
  });

  beforeEach(async () => {
    await lists.deleteMany({});
    kitchen = [];
  });

  function make(overrides: Record<string, any> = {}) {
    const deps = {
      inventoryService: {
        countActiveItems: jest.fn(async () => kitchen.length),
        addBatch: jest.fn(async (_user: string, dto: any) => {
          kitchen.push(...dto.items);
          return dto.items;
        }),
      },
      inventoryAi: { parseShoppingLines: jest.fn(async (lines: any[]) => asKitchenItems(lines)) },
      subscriptionService: {
        enforceLiveLimit: jest.fn(async (_u: string, _k: string, current: number, delta: number) => ({
          used: current + delta,
        })),
      },
      redis: { setIfAbsent: jest.fn(async () => true), releaseLock: jest.fn(async () => true) },
      ...overrides,
    };
    const service = new ShoppingListKitchenService(
      lists as any,
      ingredients as any,
      users as any,
      deps.inventoryService as any,
      deps.inventoryAi as any,
      deps.subscriptionService as any,
      deps.redis as any,
    );
    const shopping = new ShoppingListService(lists as any, { recordFirst: jest.fn() } as any);
    return { service, shopping, ...deps };
  }

  const listOf = (names: string[], owner = userId) =>
    lists.create({
      userId: new Types.ObjectId(owner),
      items: names.map((name, position) => ({ ingredientName: name, quantity: '2', position })),
    });

  const queue = async () =>
    (await lists.find({ userId: new Types.ObjectId(userId) }).lean()).flatMap((l) => l.kitchenQueue);

  const tick = (shopping: ShoppingListService, ...indices: number[]) =>
    shopping.batchUpdateItems(
      userId,
      indices.map((index) => ({ index, status: PURCHASED })),
    );

  it('queues ticked items and adds each once', async () => {
    const { service, shopping } = make();
    await listOf(['Eggs', 'Milk', 'Ham']);

    await tick(shopping, 0, 2);
    expect((await queue()).map((e) => [e.ingredientName, e.quantity])).toEqual([
      ['Eggs', '2'],
      ['Ham', '2'],
    ]);

    const result = await service.addQueued(userId, 'Australia');
    expect(result.items.map((i: any) => i.name)).toEqual(['Eggs', 'Ham']);
    expect(await queue()).toEqual([]);

    await service.addQueued(userId);
    expect(kitchen.map((i) => i.name)).toEqual(['Eggs', 'Ham']);
    expect(kitchen[0].source).toBe('shopping_list');
  });

  it('adds each item once when several runs overlap', async () => {
    const { service, shopping } = make({ inventoryAi: { parseShoppingLines: jest.fn(slowly) } });
    await listOf(['Eggs', 'Milk', 'Ham']);
    await tick(shopping, 0, 1, 2);

    const runs = await Promise.all([
      service.addQueued(userId),
      service.addQueued(userId),
      service.addQueuedBeforeLoad(userId),
    ]);
    expect(kitchen.map((i) => i.name).sort()).toEqual(['Eggs', 'Ham', 'Milk']);
    expect(runs[0].items.length + runs[1].items.length).toBeLessThanOrEqual(3);
    expect(await queue()).toEqual([]);
  });

  it('keeps items ticked while a run is adding others', async () => {
    const { service, shopping } = make({ inventoryAi: { parseShoppingLines: jest.fn(slowly) } });
    await listOf(['Eggs', 'Milk', 'Ham']);
    await tick(shopping, 0);

    const first = service.addQueued(userId);
    await new Promise((r) => setTimeout(r, 30));
    await tick(shopping, 1);
    await first;

    expect((await queue()).map((e) => e.ingredientName)).toEqual(['Milk']);
    await service.addQueued(userId);
    expect(kitchen.map((i) => i.name)).toEqual(['Eggs', 'Milk']);
  });

  it('leaves items queued when adding fails, and the next try adds them', async () => {
    const addBatch = jest
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockImplementation(async (_u: string, dto: any) => {
        kitchen.push(...dto.items);
        return dto.items;
      });
    const { service, shopping } = make({
      inventoryService: { countActiveItems: jest.fn(async () => 0), addBatch },
    });
    await listOf(['Eggs', 'Ham']);
    await tick(shopping, 0, 1);

    await expect(service.addQueued(userId)).rejects.toThrow('database unavailable');
    expect((await queue()).map((e) => [e.ingredientName, e.claim])).toEqual([
      ['Eggs', null],
      ['Ham', null],
    ]);

    await service.addQueued(userId);
    expect(kitchen.map((i) => i.name)).toEqual(['Eggs', 'Ham']);
  });

  it('at the plan limit claims nothing, so the items wait for room', async () => {
    const enforceLiveLimit = jest.fn(async () => {
      throw new ForbiddenException({ code: 'LIMIT_REACHED' });
    });
    const { service, shopping } = make({ subscriptionService: { enforceLiveLimit } });
    await listOf(['Eggs', 'Ham']);
    await tick(shopping, 0, 1);

    await expect(service.addQueued(userId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(enforceLiveLimit).toHaveBeenCalledWith(userId, 'ingredients', 0, 2);
    expect((await queue()).every((e) => e.claim === null)).toBe(true);

    await expect(service.addQueuedBeforeLoad(userId)).resolves.toBeUndefined();
    expect(kitchen).toEqual([]);
  });

  it('still adds items deleted from the list or archived after ticking (6 Dec 2026)', async () => {
    const { service, shopping } = make();
    await listOf(['Eggs', 'Milk', 'Ham']);
    await tick(shopping, 0, 1, 2);

    await shopping.deleteItemByIndex(userId, 0);
    await shopping.updateItemByIndex(userId, 0, { status: PENDING } as any);
    await shopping.archiveCurrentList(userId);

    await service.addQueuedBeforeLoad(userId);
    expect(kitchen.map((i) => i.name)).toEqual(['Eggs', 'Milk', 'Ham']);
  });

  it('takes over items from a run that died, but not from one still working', async () => {
    const { service } = make();
    const now = Date.now();
    await lists.create({
      userId: new Types.ObjectId(userId),
      kitchenQueue: [
        { ingredientName: 'Dead', queuedAt: new Date(now - 30 * MINUTE), claim: 'a', claimedAt: new Date(now - CLAIM_STALE_MS - MINUTE) },
        { ingredientName: 'Busy', queuedAt: new Date(now - MINUTE), claim: 'b', claimedAt: new Date(now - MINUTE) },
      ],
    });

    await service.addQueued(userId);
    expect(kitchen.map((i) => i.name)).toEqual(['Dead']);
    expect((await queue()).map((e) => e.ingredientName)).toEqual(['Busy']);
  });

  it('names items saved with only an ingredient', async () => {
    const { service, shopping } = make();
    const { insertedId } = await ingredients.collection.insertOne({ name: 'Tomato' });
    await lists.create({
      userId: new Types.ObjectId(userId),
      items: [{ ingredientId: insertedId, quantity: '3', unit: 'piece' }],
    });

    await tick(shopping, 0);
    await service.addQueued(userId);
    expect(kitchen.map((i) => [i.name, i.quantity, String(i.ingredientId)])).toEqual([
      ['Tomato', 3, String(insertedId)],
    ]);
  });

  it('sweeps up items left behind, leaves just-ticked ones to the app, drops week-old ones', async () => {
    const { service } = make();
    const now = new Date();
    const other = new Types.ObjectId();
    await lists.create({
      userId: new Types.ObjectId(userId),
      kitchenQueue: [
        { ingredientName: 'Forgotten', queuedAt: new Date(now.getTime() - GIVE_UP_MS - MINUTE) },
        { ingredientName: 'Stuck', queuedAt: new Date(now.getTime() - 10 * MINUTE) },
      ],
    });
    await lists.create({
      userId: other,
      kitchenQueue: [{ ingredientName: 'Just ticked', queuedAt: new Date(now.getTime() - 10 * 1000) }],
    });

    const result = await service.sweepOnce(now);
    expect(result).toEqual({ users: 1, added: 1, dropped: 1 });
    expect(kitchen.map((i) => i.name)).toEqual(['Stuck']);
    expect(await queue()).toEqual([]);
    expect((await lists.findOne({ userId: other }).lean())!.kitchenQueue).toHaveLength(1);
  });
});
