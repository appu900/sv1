import { Inject, Injectable } from '@nestjs/common';
import { pageParams, toPage } from '../common/pagination';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbSiteBatchRow } from '../svforb/svforb.types';
import { FavouritesQueryDto } from './favourites.dto';
import { FavouriteSites } from './favourites.port';
import { FavouritesRepository } from './favourites.repository';

/** C15 favourites: shops stored in sv1 Mongo, names/offer counts and offers from svforb. */
@Injectable()
export class FavouritesService implements FavouriteSites {
  constructor(
    private readonly repo: FavouritesRepository,
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
  ) {}

  async add(userId: string, siteRef: string) {
    const { row, created } = await this.repo.add(userId, siteRef);
    return { created, body: { siteRef: row.siteRef, createdAt: row.createdAt.toISOString() } };
  }

  async remove(userId: string, siteRef: string): Promise<void> {
    await this.repo.remove(userId, siteRef);
  }

  filterFavourited(userId: string, siteRefs: string[]): Promise<Set<string>> {
    return this.repo.filterFavourited(userId, siteRefs);
  }

  recentSiteRefs(userId: string, limit: number): Promise<string[]> {
    return this.repo.recentSiteRefs(userId, limit);
  }

  async list(userId: string, q: FavouritesQueryDto) {
    return (q.tab ?? 'SHOPS') === 'OFFERS' ? this.offers(userId, q) : this.shops(userId, q);
  }

  /** SHOPS: the caller's favourites (newest first) + name/distance/live offer count; unknown shops greyed. */
  private async shops(userId: string, q: FavouritesQueryDto) {
    const { page, pageSize, skip } = pageParams(q);
    const { rows, total } = await this.repo.page(userId, skip, pageSize);
    let byRef = new Map<string, SvforbSiteBatchRow>();
    if (rows.length) {
      // svforb down → 503 SAVERS_UPSTREAM_UNAVAILABLE (greying every shop would wrongly read "not on Savers").
      const batch = await this.svforb.sitesBatch(
        rows.map((r) => r.siteRef),
        q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined,
      );
      byRef = new Map(batch.rows.map((b) => [b.siteRef, b]));
    }
    return toPage(
      rows.map((r) => {
        const s = byRef.get(r.siteRef);
        return {
          siteRef: r.siteRef,
          available: !!s,
          name: s?.name ?? null,
          businessName: s?.businessName ?? null,
          businessType: s?.businessType ?? null,
          distanceMeters: s?.distanceMeters ?? null,
          liveOfferCount: s?.liveOfferCount ?? 0,
          favouritedAt: r.createdAt.toISOString(),
        };
      }),
      total,
      page,
      pageSize,
    );
  }

  /** OFFERS: live offers of the caller's favourite shops (100 most recent), nearest first. */
  private async offers(userId: string, q: FavouritesQueryDto) {
    const { page, pageSize } = pageParams(q);
    const siteRefs = await this.repo.recentSiteRefs(userId, 100);
    if (siteRefs.length === 0) return toPage([], 0, page, pageSize);
    const res = await this.svforb.discover({
      lat: q.lat!,
      lng: q.lng!,
      radiusKm: 25,
      siteRefs,
      sort: 'NEAREST',
      page,
      pageSize,
    });
    return { rows: res.rows.map((c) => ({ ...c, isFavourite: true })), pagination: res.pagination };
  }
}
