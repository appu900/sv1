import { EventLine } from '../events/handlers/event-data';
import { BAG_NOTE, foodDateToExpiry, toKitchenLine } from './kitchen-lines';

const base: EventLine = {
  lineId: 'l1',
  name: 'Milk',
  quantity: 2,
  kind: 'ITEM',
  foodType: 'INGREDIENT',
  categoryKey: 'DAIRY',
  referencePriceMinor: 400,
  unitPriceMinor: 200,
  netWeightKg: null,
  productId: null,
  foodDateType: 'USE_BY',
  foodDate: '2026-12-03',
};
const match = { ingredientId: 'a'.repeat(24), name: 'Milk', categoryId: null, heroImageUrl: null };

describe('toKitchenLine (R-PST-01)', () => {
  it('use-by item: matched, dated (entered), fridge', () => {
    expect(toKitchenLine(base, match)).toEqual({
      lineId: 'l1',
      name: 'Milk',
      quantity: 2,
      isBag: false,
      ingredient: match,
      expiresAt: new Date('2026-12-03T12:00:00.000Z'),
      expiryBasis: 'entered',
      storageLocation: 'fridge',
      note: null,
    });
  });
  it('best-before → estimated, pantry; no date type → no date', () => {
    expect(toKitchenLine({ ...base, foodDateType: 'BEST_BEFORE' }, null)).toMatchObject({
      expiryBasis: 'estimated',
      storageLocation: 'pantry',
    });
    expect(toKitchenLine({ ...base, foodDateType: 'NOT_APPLICABLE' }, null)).toMatchObject({
      expiresAt: null,
      expiryBasis: null,
    });
  });
  it('bag: never matched, noted "check contents"', () => {
    expect(toKitchenLine({ ...base, kind: 'BAG', name: 'Bakery Bag' }, match)).toMatchObject({
      isBag: true,
      ingredient: null,
      note: BAG_NOTE,
    });
  });
  it('foodDate parsing', () => {
    expect(foodDateToExpiry('2026-02-30')).toBeNull();
    expect(foodDateToExpiry('2026-02-28')).toEqual(new Date('2026-02-28T12:00:00.000Z'));
    expect(foodDateToExpiry('soon')).toBeNull();
    expect(foodDateToExpiry(null)).toBeNull();
  });
});
