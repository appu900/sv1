import { InventoryService } from './inventory.service';

const USER = '6b1d0f27b2bbe9d8acfe833b';
const DAY = 24 * 60 * 60 * 1000;

function makeService(options: { twin?: any; recipe?: any } = {}) {
  const created: any[] = [];
  const inventoryModel = {
    findOne: jest.fn(() => ({ sort: () => ({ exec: async () => options.twin ?? null }) })),
    create: jest.fn(async (doc: any) => {
      created.push(doc);
      return { ...doc, _id: 'new-item' };
    }),
  };
  const recipeModel = {
    findOne: jest.fn(() => ({
      collation: () => ({ lean: () => ({ exec: async () => options.recipe ?? null }) }),
    })),
  };
  const redis = { del: jest.fn(), delByPattern: jest.fn() };
  const service = new InventoryService(
    inventoryModel as any,
    {} as any,
    {} as any,
    {} as any,
    recipeModel as any,
    redis as any,
    { recordFirst: jest.fn().mockResolvedValue(undefined) } as any,
  );
  return { service, inventoryModel, recipeModel, created };
}

const leftover = (extra: Record<string, unknown> = {}) =>
  ({ name: 'DIY Fried Rice (leftover)', quantity: 1, unit: 'portion', source: 'recipe', storageLocation: 'fridge', ...extra }) as any;

const daysFromNow = (date: Date) => Math.round((date.getTime() - Date.now()) / DAY);

describe('InventoryService leftovers', () => {
  it('dates a leftover saved without a date from the recipe\'s storage advice', async () => {
    const { service, created, recipeModel } = makeService({
      recipe: { fridgeKeepTime: 'Store in an airtight container and use within 4 days.' },
    });

    await service.addItem(USER, leftover());

    expect(recipeModel.findOne).toHaveBeenCalledWith({ title: 'DIY Fried Rice' }, 'fridgeKeepTime freezeKeepTime');
    expect(daysFromNow(created[0].expiresAt)).toBe(4);
  });

  it('falls back to 3 days in the fridge and 90 in the freezer', async () => {
    const fridge = makeService();
    await fridge.service.addItem(USER, leftover());
    expect(daysFromNow(fridge.created[0].expiresAt)).toBe(3);

    const freezer = makeService();
    await freezer.service.addItem(USER, leftover({ storageLocation: 'freezer' }));
    expect(daysFromNow(freezer.created[0].expiresAt)).toBe(90);
  });

  it('keeps a date the app sent', async () => {
    const { service, created, recipeModel } = makeService();
    const sent = new Date(Date.now() + 2 * DAY).toISOString();

    await service.addItem(USER, leftover({ expiresAt: sent }));

    expect(created[0].expiresAt.toISOString()).toBe(sent);
    expect(recipeModel.findOne).not.toHaveBeenCalled();
  });

  it('updates the first save when an older app saves the same leftover again', async () => {
    const twin = { _id: 'first', storageLocation: 'fridge', expiresAt: new Date(Date.now() + 3 * DAY), save: jest.fn().mockResolvedValue(undefined) };
    const { service, inventoryModel } = makeService({ twin });
    const sent = new Date(Date.now() + 5 * DAY).toISOString();

    const result = await service.addItem(USER, leftover({ storageLocation: 'freezer', expiresAt: sent }));

    expect(result).toBe(twin);
    expect(twin.storageLocation).toBe('freezer');
    expect(twin.expiresAt.toISOString()).toBe(sent);
    expect(twin.save).toHaveBeenCalled();
    expect(inventoryModel.create).not.toHaveBeenCalled();
  });

  it('leaves ordinary items alone', async () => {
    const { service, created, inventoryModel } = makeService();

    await service.addItem(USER, { name: 'Eggs', quantity: 12, unit: 'piece' } as any);

    expect(created[0].expiresAt).toBeUndefined();
    expect(inventoryModel.findOne).not.toHaveBeenCalled();
  });
});
