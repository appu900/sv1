import { StorageLocation } from '../../database/schemas/user-inventory.schema';

/** A checked-off shopping-list line sent to POST /inventory/from-shopping-list. */
export interface ShoppingLine {
  name: string;
  quantity?: string;
  unit?: string;
  ingredientId?: string;
}

/**
 * Most lines per AI call. The AI's answer is capped at 2,000 tokens; a whole
 * shop (46 lines on 6 Dec 2026) overflowed it and cut the JSON short.
 */
export const SHOPPING_LINES_PER_CALL = 10;

export function chunkLines<T>(lines: readonly T[], size = SHOPPING_LINES_PER_CALL): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < lines.length; i += size) groups.push(lines.slice(i, i + size));
  return groups;
}

/** "2 kg Tomatoes, 1 Eggs", as the AI parser expects. */
export function linesToTranscript(lines: readonly ShoppingLine[]): string {
  return lines
    .map((line) => `${line.quantity || '1'} ${line.unit || ''} ${line.name}`.trim().replace(/\s+/g, ' '))
    .join(', ');
}

/**
 * The line as a My Kitchen item without AI help: its own name, quantity and
 * ingredient, default storage and a week to expiry (the AI parser's defaults).
 */
export function fallbackItem(line: ShoppingLine) {
  const quantity = Number.parseFloat(String(line.quantity ?? ''));
  return {
    ingredientId: line.ingredientId,
    name: line.name,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
    unit: line.unit?.trim() || 'piece',
    storageLocation: StorageLocation.PANTRY,
    expiryDays: 7,
    confidence: 0,
  };
}
