import { ExpiryBasis, InventoryItemSource } from '../../database/schemas/user-inventory.schema';

/**
 * Whether an item's date was entered or estimated, for apps that do not say.
 * Plain functions so they can be tested.
 *
 * Client deck, 8 Dec 2026: food with an estimated date may still be fine
 * after it, so it should read "Check me"; "Expired" is kept for dates the
 * person entered or that were printed on the pack.
 */

/** A date that came with an item added this way. Typing an item in means the person chose it. */
export function defaultExpiryBasis(source?: InventoryItemSource | string | null): ExpiryBasis {
  return !source || source === InventoryItemSource.MANUAL ? ExpiryBasis.ENTERED : ExpiryBasis.ESTIMATED;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Editing an item: a date moved by more than a day and a half was changed by
 * the person. Older apps re-send "today + days left" on every save, which
 * lands within a day of the stored date when the days were not touched.
 */
export function dateWasChanged(current: Date | string | null | undefined, next: Date | string): boolean {
  if (!current) return true;
  const before = new Date(current).getTime();
  const after = new Date(next).getTime();
  if (!Number.isFinite(before) || !Number.isFinite(after)) return true;
  return Math.abs(after - before) > 36 * HOUR_MS;
}
