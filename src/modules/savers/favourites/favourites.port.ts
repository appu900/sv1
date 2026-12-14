/** What other Savers features may ask about favourites (discovery decorates cards with `isFavourite`). */
export const FAVOURITE_SITES = Symbol('SAVERS_FAVOURITE_SITES');

export interface FavouriteSites {
  filterFavourited(userId: string, siteRefs: string[]): Promise<Set<string>>;
  recentSiteRefs(userId: string, limit: number): Promise<string[]>;
}
