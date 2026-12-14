import { IngredientMatch, KitchenLine } from '../integrations/ports';
import { EventLine } from '../events/handlers/event-data';

export const BAG_NOTE = 'Saver Bag – check contents';

/** `YYYY-MM-DD` → noon UTC that day: the same calendar day in every Australian / NZ timezone. */
export function foodDateToExpiry(foodDate: string | null): Date | null {
  if (!foodDate || !/^\d{4}-\d{2}-\d{2}$/.test(foodDate)) return null;
  const d = new Date(`${foodDate}T12:00:00.000Z`);
  // Reject impossible dates (2026-02-30 would roll over to March).
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== foodDate ? null : d;
}

/**
 * One My Kitchen item per order line (R-PST-01). Bags → one item named as the listing, noted "check contents" (the
 * person adds what was inside). Items → matched to an ingredient by name (category and image follow). Dates: use-by →
 * entered (printed on the pack, "Expired" after it, kept in the fridge); best-before → estimated ("Check me" after
 * it); no date → none (as an undated manual item).
 */
export function toKitchenLine(line: EventLine, match: IngredientMatch | null): KitchenLine {
  const isBag = line.kind === 'BAG';
  const dated = line.foodDateType === 'USE_BY' || line.foodDateType === 'BEST_BEFORE';
  const expiresAt = dated ? foodDateToExpiry(line.foodDate) : null;
  return {
    lineId: line.lineId,
    name: line.name,
    quantity: Math.max(1, line.quantity),
    isBag,
    ingredient: isBag ? null : match,
    expiresAt,
    expiryBasis: expiresAt ? (line.foodDateType === 'USE_BY' ? 'entered' : 'estimated') : null,
    storageLocation: line.foodDateType === 'USE_BY' ? 'fridge' : 'pantry',
    note: isBag ? BAG_NOTE : null,
  };
}
