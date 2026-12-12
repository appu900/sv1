import { ExpiryBasis, InventoryItemSource } from '../../database/schemas/user-inventory.schema';
import { dateWasChanged, defaultExpiryBasis } from './expiry-basis';

describe('expiry basis', () => {
  it('treats a typed-in item as entered and everything Savi adds as estimated', () => {
    expect(defaultExpiryBasis(InventoryItemSource.MANUAL)).toBe(ExpiryBasis.ENTERED);
    expect(defaultExpiryBasis(undefined)).toBe(ExpiryBasis.ENTERED);
    expect(defaultExpiryBasis(InventoryItemSource.VOICE)).toBe(ExpiryBasis.ESTIMATED);
    expect(defaultExpiryBasis(InventoryItemSource.SHOPPING_LIST)).toBe(ExpiryBasis.ESTIMATED);
    expect(defaultExpiryBasis(InventoryItemSource.SHOPPING_LIST_PHOTO)).toBe(ExpiryBasis.ESTIMATED);
    expect(defaultExpiryBasis(InventoryItemSource.RECIPE)).toBe(ExpiryBasis.ESTIMATED);
  });

  it('sees a re-sent date as unchanged and a moved one as changed', () => {
    const stored = new Date('2026-12-20T03:00:00Z');
    expect(dateWasChanged(stored, '2026-12-20T21:00:00Z')).toBe(false);
    expect(dateWasChanged(stored, '2026-12-21T02:00:00Z')).toBe(false);
    expect(dateWasChanged(stored, '2026-12-27T03:00:00Z')).toBe(true);
    expect(dateWasChanged(stored, '2026-12-10T03:00:00Z')).toBe(true);
    expect(dateWasChanged(undefined, '2026-12-10T03:00:00Z')).toBe(true);
  });
});
