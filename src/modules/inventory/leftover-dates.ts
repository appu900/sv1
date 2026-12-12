/**
 * Use-by dates for leftovers saved without one. Plain functions so they can
 * be tested.
 *
 * App builds before 19 Nov 2026 saved every leftover twice within seconds:
 * first with no date, then again with one. Half of all leftovers therefore
 * had no date and never triggered a reminder.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days a leftover keeps when the recipe gives no advice. */
export const DEFAULT_LEFTOVER_DAYS: Record<string, number> = {
  pantry: 1,
  fridge: 3,
  freezer: 90,
  other: 3,
};

/** A second save of the same leftover this soon after the first is the same dish. */
export const LEFTOVER_TWIN_WINDOW_MS = 2 * 60 * 1000;

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

/**
 * Days from a recipe's storage advice: "use within 3 days" → 3, "keep for up
 * to 1 months" → 30, "2-3 days" → 2 (the cautious end). Null when it names
 * no period.
 */
export function keepDaysFromAdvice(advice?: string | null): number | null {
  const match = /(\d+)(?:\s*(?:-|–|to)\s*\d+)?\s*(day|week|month|year)s?\b/i.exec(advice ?? '');
  if (!match) return null;
  const days = Number(match[1]) * UNIT_DAYS[match[2].toLowerCase()];
  return days > 0 ? Math.min(days, 365) : null;
}

/** The recipe's advice for where the leftover is stored; fridge advice covers the rest. */
export function adviceFor(
  storageLocation: string | undefined,
  recipe?: { fridgeKeepTime?: string; freezeKeepTime?: string } | null,
): string | undefined {
  if (!recipe) return undefined;
  return storageLocation === 'freezer' ? recipe.freezeKeepTime : recipe.fridgeKeepTime;
}

/** The use-by date for a leftover stored at `from`. */
export function leftoverUseBy(
  storageLocation: string | undefined,
  advice: string | null | undefined,
  from: Date,
): Date {
  const days =
    keepDaysFromAdvice(advice) ?? DEFAULT_LEFTOVER_DAYS[storageLocation ?? 'fridge'] ?? DEFAULT_LEFTOVER_DAYS.fridge;
  return new Date(from.getTime() + days * DAY_MS);
}
