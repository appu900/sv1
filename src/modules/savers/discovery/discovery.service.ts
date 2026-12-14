import { SaversFunnelSource } from '../../../database/schemas/savers-funnel-event.schema';
import { FunnelService } from '../funnel/funnel.service';
import { Inject, Injectable } from '@nestjs/common';
import { FAVOURITE_SITES, FavouriteSites } from '../favourites/favourites.port';
import { SAVERS_USERS, SaversUsers } from '../integrations/ports';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbCard, SvforbDiscoverQuery, SvforbOfferDetail, SvforbPage } from '../svforb/svforb.types';
import { DiscoverCache, round3 } from './discover-cache';
import { DiscoverQueryDto } from './discovery.dto';
import { MealIdea, MealIdeasService } from './meal-ideas.service';

export type Card = SvforbCard & { isFavourite: boolean };
export type Offer = SvforbOfferDetail & { isFavourite: boolean; mealIdeas: MealIdea[] };

/** Home "near you" looks at most this far (the svforb maximum) for the 3 nearest offers. */
export const HOME_RADIUS_KM = 25;
export const HOME_OFFERS = 3;
/** svforb accepts at most 100 `siteRefs`; favourites-only uses the 100 most recent favourites. */
export const FAVOURITES_FILTER_MAX = 100;

export const SAVI_NONE_NEARBY = { key: 'SAVERS_HOME_NONE_NEARBY', ctaKey: 'SAVERS_EXPLORE' } as const;

/** Discovery for the app (C01, C02, C06): svforb cards + `isFavourite` + meal ideas. */
@Injectable()
export class DiscoveryService {
  constructor(
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @Inject(FAVOURITE_SITES) private readonly favourites: FavouriteSites,
    @Inject(SAVERS_USERS) private readonly users: SaversUsers,
    private readonly cache: DiscoverCache,
    private readonly mealIdeas: MealIdeasService,
    private readonly funnel: FunnelService,
  ) {}

  async discover(userId: string, q: DiscoverQueryDto): Promise<SvforbPage<Card>> {
    let siteRefs: string[] | undefined;
    if (q.favouritesOnly) {
      siteRefs = await this.favourites.recentSiteRefs(userId, FAVOURITES_FILTER_MAX);
      if (siteRefs.length === 0) {
        return { rows: [], pagination: { page: q.page ?? 1, pageSize: q.pageSize ?? 25, total: 0, totalPages: 0 } };
      }
    }
    const query: SvforbDiscoverQuery = {
      lat: round3(q.lat),
      lng: round3(q.lng),
      radiusKm: q.radiusKm,
      q: q.q,
      kind: q.kind,
      categories: q.categories,
      foodType: q.foodType,
      businessTypes: q.businessTypes,
      collection: q.collection,
      maxPriceMinor: q.maxPriceMinor,
      minSavingPct: q.minSavingPct,
      useBy: q.useBy,
      dietary: q.dietary,
      siteRefs,
      sort: q.sort,
      page: q.page,
      pageSize: q.pageSize,
    };
    const page = await this.cache.getOrLoad(query, () => this.svforb.discover(query));
    this.funnel.record(userId, 'DISCOVER_VIEWED', { source: q.source ?? (q.favouritesOnly ? 'FAVOURITE' : null) });
    return { rows: await this.decorate(userId, page.rows), pagination: page.pagination };
  }

  /** C01 "Saveful Savers near you": up to 3 nearest offers, else a Savi recommendation (R-DSC-06). */
  async home(userId: string, lat: number, lng: number) {
    const query: SvforbDiscoverQuery = {
      lat: round3(lat),
      lng: round3(lng),
      radiusKm: HOME_RADIUS_KM,
      sort: 'NEAREST',
      page: 1,
      pageSize: HOME_OFFERS,
    };
    const page = await this.cache.getOrLoad(query, () => this.svforb.discover(query));
    const offers = await this.decorate(userId, page.rows.slice(0, HOME_OFFERS));
    return { offers, saviRecommendation: offers.length ? null : { ...SAVI_NONE_NEARBY } };
  }

  /** C06A/C06B. Not buyable → svforb's 404 `SAVERS_LISTING_NOT_AVAILABLE` passes through. */
  async offer(
    userId: string,
    id: string,
    point: { lat?: number; lng?: number },
    source?: SaversFunnelSource,
  ): Promise<Offer> {
    const detail = await this.svforb.listing(id, point);
    this.funnel.record(userId, 'LISTING_VIEWED', { listingId: id, source: source ?? null });
    const [decorated] = await this.decorate(userId, [detail]);
    let mealIdeas: MealIdea[] = [];
    if (detail.foodType === 'INGREDIENT') {
      const profile = await this.users.profile(userId);
      mealIdeas = await this.mealIdeas.forFoodName(detail.name, profile?.country);
    }
    return { ...(decorated as SvforbOfferDetail & { isFavourite: boolean }), mealIdeas };
  }

  async decorate<T extends { siteRef: string }>(userId: string, rows: T[]): Promise<(T & { isFavourite: boolean })[]> {
    const favs = await this.favourites.filterFavourited(
      userId,
      rows.map((r) => r.siteRef),
    );
    return rows.map((r) => ({ ...r, isFavourite: favs.has(r.siteRef) }));
  }
}
