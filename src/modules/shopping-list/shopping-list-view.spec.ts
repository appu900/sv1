import { storedIndexFor, viewIndices } from './shopping-list-view';

// After a reorder every item has position = its slot; an item added later gets
// position 0 and is stored last, but GET shows it second.
const afterReorderThenAdd = [
  { name: 'Eggs', status: 'PENDING', position: 0 },
  { name: 'Milk', status: 'PURCHASED', position: 1 },
  { name: 'Ham', status: 'PENDING', position: 2 },
  { name: 'Mint', status: 'PURCHASED', position: 0 },
];

describe('viewIndices', () => {
  it('lists stored indices in the order GET returns items', () => {
    expect(viewIndices(afterReorderThenAdd)).toEqual([0, 3, 1, 2]);
  });

  it('keeps stored order for equal or missing positions', () => {
    expect(viewIndices([{}, { position: null }, { position: 0 }])).toEqual([0, 1, 2]);
  });

  it('counts within a filtered tab', () => {
    expect(viewIndices(afterReorderThenAdd, 'PURCHASED')).toEqual([3, 1]);
    expect(viewIndices(afterReorderThenAdd, 'PENDING')).toEqual([0, 2]);
  });
});

describe('storedIndexFor', () => {
  it('maps the app number to the item it shows, not the storage slot', () => {
    // The app's second row is Mint (stored last), not Milk (stored second).
    expect(storedIndexFor(afterReorderThenAdd, 1)).toBe(3);
    expect(storedIndexFor(afterReorderThenAdd, 1, 'PENDING')).toBe(2);
  });

  it('returns undefined for numbers outside the shown list', () => {
    expect(storedIndexFor(afterReorderThenAdd, 4)).toBeUndefined();
    expect(storedIndexFor(afterReorderThenAdd, 2, 'PURCHASED')).toBeUndefined();
    expect(storedIndexFor(afterReorderThenAdd, -1)).toBeUndefined();
    expect(storedIndexFor(afterReorderThenAdd, 1.5)).toBeUndefined();
    expect(storedIndexFor(afterReorderThenAdd, Number.NaN)).toBeUndefined();
  });
});
