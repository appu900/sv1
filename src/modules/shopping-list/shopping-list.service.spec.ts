import { NotFoundException } from '@nestjs/common';
import { ShoppingListItemStatus } from '../../database/schemas/shopping-list.schema';
import { ShoppingListService } from './shopping-list.service';

const { PENDING, PURCHASED } = ShoppingListItemStatus;

/** A list after a reorder, then "Mint" added (position 0, stored last). */
function makeList(lastViewStatus: ShoppingListItemStatus | null = null) {
  return {
    _id: 'list-1',
    lastViewStatus,
    items: [
      { ingredientName: 'Eggs', status: PENDING, position: 0 },
      { ingredientName: 'Milk', status: PURCHASED, position: 1 },
      { ingredientName: 'Ham', status: PENDING, position: 2 },
      { ingredientName: 'Mint', status: PURCHASED, position: 0 },
    ] as any[],
    kitchenQueue: [] as any[],
    save: jest.fn().mockResolvedValue(undefined),
    populate: jest.fn().mockResolvedValue(undefined),
  };
}

function makeService(list: ReturnType<typeof makeList>) {
  const model = { updateOne: jest.fn().mockResolvedValue({}) };
  const service = new ShoppingListService(model as any, { recordFirst: jest.fn() } as any);
  jest.spyOn(service, 'getCurrentList').mockResolvedValue(list as any);
  return { service, model };
}

const names = (list: ReturnType<typeof makeList>) => list.items.map(i => i.ingredientName);

describe('ShoppingListService item numbers', () => {
  it('returns items in shown order and remembers the tab', async () => {
    const list = makeList();
    const { service, model } = makeService(list);

    const all = await service.getFilteredItems('u1');
    expect(all.items.map((i: any) => i.ingredientName)).toEqual(['Eggs', 'Mint', 'Milk', 'Ham']);
    expect(model.updateOne).not.toHaveBeenCalled();

    const purchased = await service.getFilteredItems('u1', PURCHASED);
    expect(purchased.items.map((i: any) => i.ingredientName)).toEqual(['Mint', 'Milk']);
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'list-1' },
      { $set: { lastViewStatus: PURCHASED } },
    );
  });

  it('deletes the item the app showed at that number (all items)', async () => {
    const list = makeList(null);
    const { service } = makeService(list);

    await service.deleteItemByIndex('u1', 1); // second row: Mint
    expect(names(list)).toEqual(['Eggs', 'Milk', 'Ham']);
    expect(list.save).toHaveBeenCalled();
  });

  it('deletes within the last-loaded tab', async () => {
    const list = makeList(PENDING);
    const { service } = makeService(list);

    await service.deleteItemByIndex('u1', 1); // second "To buy" row: Ham
    expect(names(list)).toEqual(['Eggs', 'Milk', 'Mint']);
  });

  it('rejects numbers outside the shown list without changing anything', async () => {
    const list = makeList(PURCHASED);
    const { service } = makeService(list);

    await expect(service.deleteItemByIndex('u1', 2)).rejects.toBeInstanceOf(NotFoundException);
    expect(list.items).toHaveLength(4);
    expect(list.save).not.toHaveBeenCalled();
  });

  it('marks the shown items purchased, mapping every number before changing any', async () => {
    const list = makeList(PENDING);
    const { service } = makeService(list);

    // Both "To buy" rows: Eggs then Ham. Ham must not shift after Eggs changes.
    await service.batchUpdateItems('u1', [
      { index: 0, status: PURCHASED },
      { index: 1, status: PURCHASED },
    ]);
    expect(list.items.map(i => i.status)).toEqual([PURCHASED, PURCHASED, PURCHASED, PURCHASED]);
    expect(list.items[2].purchasedAt).toBeInstanceOf(Date);
  });

  it('edits the item the app showed at that number', async () => {
    const list = makeList(null);
    const { service } = makeService(list);

    await service.updateItemByIndex('u1', 1, { quantity: '3' } as any);
    expect(list.items[3].quantity).toBe('3'); // Mint
    expect(list.items[1].quantity).toBeUndefined(); // Milk untouched
  });
});

describe('ShoppingListService queueing ticked items for My Kitchen', () => {
  it('queues each newly ticked item, in the same save as the tick', async () => {
    const list = makeList(PENDING);
    list.items[0].quantity = '12';
    const { service } = makeService(list);

    await service.batchUpdateItems('u1', [
      { index: 0, status: PURCHASED }, // Eggs
      { index: 1, status: PURCHASED }, // Ham
    ]);

    expect(list.kitchenQueue.map(e => [e.ingredientName, e.quantity])).toEqual([
      ['Eggs', '12'],
      ['Ham', undefined],
    ]);
    expect(list.kitchenQueue[0].queuedAt).toBeInstanceOf(Date);
    expect(list.items[0].kitchenQueuedAt).toBe(list.kitchenQueue[0].queuedAt);
    expect(list.save).toHaveBeenCalledTimes(1);
  });

  it('does not queue items that were already ticked', async () => {
    const list = makeList(PURCHASED);
    const { service } = makeService(list);

    await service.batchUpdateItems('u1', [{ index: 0, status: PURCHASED }]); // Mint
    expect(list.kitchenQueue).toEqual([]);
  });

  it('does not queue an item twice when it is unticked and ticked again', async () => {
    const list = makeList(null);
    const { service } = makeService(list);

    await service.updateItemByIndex('u1', 0, { status: PURCHASED } as any); // Eggs
    await service.updateItemByIndex('u1', 0, { status: PENDING } as any);
    await service.updateItemByIndex('u1', 0, { status: PURCHASED } as any);

    expect(list.kitchenQueue.map(e => e.ingredientName)).toEqual(['Eggs']);
    expect(list.items[0].status).toBe(PURCHASED);
  });

  it('queues nothing when items are unticked', async () => {
    const list = makeList(PURCHASED);
    const { service } = makeService(list);

    await service.batchUpdateItems('u1', [{ index: 0, status: PENDING }]);
    expect(list.kitchenQueue).toEqual([]);
  });
});
