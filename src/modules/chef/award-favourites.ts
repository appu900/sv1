/**
 * The Community Impact awards are worked out once for everyone, so each
 * chef card arrives with `isFavourited: false`. This marks the cards for the
 * person asking, so a chef they have favourited shows the same heart here as
 * on every other chef page.
 */
type AwardCard = { id: unknown; isFavourited?: boolean } & Record<string, unknown>;

export function withFavouriteFlags<T extends Record<string, AwardCard | null | undefined>>(
  awards: T,
  favouriteIds: Set<string>,
): T {
  const marked: Record<string, AwardCard | null | undefined> = {};
  for (const [key, card] of Object.entries(awards)) {
    marked[key] = card ? { ...card, isFavourited: favouriteIds.has(String(card.id)) } : card;
  }
  return marked as T;
}
