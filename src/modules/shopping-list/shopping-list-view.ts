/** The fields of a stored shopping-list item that decide where the app shows it. */
export interface ShoppingListViewItem {
  status?: string | null;
  position?: number | null;
}

/**
 * Stored indices of the items in the order GET /shopping-list returns them:
 * by `position` (missing counts as 0, ties keep stored order), then only the
 * items with `status` when a tab is filtered.
 *
 * The app numbers items by this order, not by where they sit in storage.
 * After a reorder, newly added items (position 0) are shown near the top but
 * stored at the end, so delete, edit and "mark purchased" must map the app's
 * number through this list.
 */
export function viewIndices(
  items: readonly ShoppingListViewItem[],
  status?: string | null,
): number[] {
  return items
    .map((item, stored) => ({ stored, position: item.position ?? 0, status: item.status }))
    .sort((a, b) => a.position - b.position || a.stored - b.stored)
    .filter((entry) => !status || entry.status === status)
    .map((entry) => entry.stored);
}

/** The stored index for the app's item number, or undefined when there is no such item. */
export function storedIndexFor(
  items: readonly ShoppingListViewItem[],
  viewIndex: number,
  status?: string | null,
): number | undefined {
  if (!Number.isInteger(viewIndex) || viewIndex < 0) return undefined;
  return viewIndices(items, status)[viewIndex];
}
