/**
 * Small rules for meal plan days, kept apart from the service so they can be
 * tested without a database.
 */

/** "Day 2". The plan does not know which weekday the person will cook on. */
export function plainDayLabel(dayNumber: number): string {
  return `Day ${dayNumber}`;
}

/** Replaces labels such as "Day 1 — Monday" with "Day 1" on every day. */
export function withPlainDayLabels<T extends { dayNumber: number; label?: string }>(
  days: T[],
): (T & { label: string })[] {
  return (days ?? []).map((day, i) => {
    const dayNumber = Number.isInteger(day.dayNumber) && day.dayNumber > 0 ? day.dayNumber : i + 1;
    return { ...day, dayNumber, label: plainDayLabel(dayNumber) };
  });
}

/**
 * Which meal of a day a request means. A day can hold two meals in one slot
 * (after "Add a meal"), so the app sends the meal's position as well; the
 * position is used only when it really is a meal in that slot.
 */
export function pickMealIndex(
  meals: { slot: string }[],
  slot: string,
  mealIndex?: number,
): number {
  if (
    typeof mealIndex === 'number' &&
    Number.isInteger(mealIndex) &&
    mealIndex >= 0 &&
    meals?.[mealIndex]?.slot === slot
  ) {
    return mealIndex;
  }
  return (meals ?? []).findIndex((m) => m.slot === slot);
}
