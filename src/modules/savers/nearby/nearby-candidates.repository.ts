import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import { SaversFavourite } from '../../../database/schemas/savers-favourite.schema';
import { SaversLocation } from '../../../database/schemas/savers-location.schema';
import { SaversDiscoveryTime, SaversPreferences } from '../../../database/schemas/savers-preferences.schema';
import { LAST_KNOWN_MAX_AGE_MS, MAX_RADIUS_M, userIdChunk } from './nearby.constants';

export interface Candidate {
  userId: string;
  maxPerDay: number;
}

export interface NearbyQuery {
  lng: number;
  lat: number;
  categoryKey: string | null;
  slot: SaversDiscoveryTime;
  now: Date;
}

type PrefRow = { userId: Types.ObjectId; discovery?: { radiusKm?: number; maxPerDay?: number } };

/**
 * Who may hear about a listing (SPEC §9, ARCHITECTURE §6). Read-only, lean, projected. Index per query path:
 * `savers_locations.location` 2dsphere, `savers_preferences.lastKnownLocation.point` 2dsphere (sparse),
 * `savers_preferences.userId` unique, `savers_favourites (siteRef, userId)`.
 */
@Injectable()
export class NearbyCandidatesRepository {
  constructor(
    @InjectModel(SaversPreferences.name) private readonly prefs: Model<SaversPreferences>,
    @InjectModel(SaversLocation.name) private readonly locations: Model<SaversLocation>,
    @InjectModel(SaversFavourite.name) private readonly favouriteModel: Model<SaversFavourite>,
  ) {}

  /** Opted in to discovery + marketing, not paused, this time slot, this category (none chosen = all). */
  private discoveryFilter(q: Pick<NearbyQuery, 'categoryKey' | 'slot' | 'now'>): Record<string, unknown> {
    return {
      'discovery.enabled': true,
      marketingConsent: true,
      'discovery.times': q.slot,
      $and: [
        { $or: [{ 'discovery.pausedUntil': null }, { 'discovery.pausedUntil': { $lte: q.now } }] },
        {
          $or: [
            { 'discovery.categories': { $size: 0 } },
            ...(q.categoryKey ? [{ 'discovery.categories': q.categoryKey }] : []),
          ],
        },
      ],
    };
  }

  /** Saved places or a consented last-known location (≤ 7 days old) within each user's own radius. */
  async nearby(q: NearbyQuery): Promise<Candidate[]> {
    const point = { type: 'Point' as const, coordinates: [q.lng, q.lat] as [number, number] };
    const out = new Map<string, Candidate>();

    // 1) Consented last-known locations: one $geoNear over preferences, radius checked per user.
    const lastKnown: PipelineStage[] = [
      {
        $geoNear: {
          near: point,
          key: 'lastKnownLocation.point',
          distanceField: 'd',
          maxDistance: MAX_RADIUS_M,
          spherical: true,
          query: {
            ...this.discoveryFilter(q),
            locationConsent: true,
            'lastKnownLocation.at': { $gte: new Date(q.now.getTime() - LAST_KNOWN_MAX_AGE_MS) },
          },
        },
      },
      { $match: { $expr: { $lte: ['$d', { $multiply: [{ $ifNull: ['$discovery.radiusKm', 5] }, 1000] }] } } },
      { $project: { _id: 0, userId: 1, 'discovery.maxPerDay': 1 } },
    ];
    for (const r of await this.prefs.aggregate<PrefRow>(lastKnown).exec()) this.add(out, r);

    // 2) Saved places: nearest place per user within the widest radius, then their preferences.
    const places = await this.locations
      .aggregate<{ _id: Types.ObjectId; d: number }>([
        {
          $geoNear: { near: point, key: 'location', distanceField: 'd', maxDistance: MAX_RADIUS_M, spherical: true },
        },
        { $group: { _id: '$userId', d: { $min: '$d' } } },
      ])
      .exec();
    const nearest = new Map(places.map((p) => [String(p._id), p.d]));
    const ids = places.map((p) => p._id).filter((id) => !out.has(String(id)));
    for (let i = 0; i < ids.length; i += userIdChunk) {
      const rows = await this.prefs
        .find(
          { userId: { $in: ids.slice(i, i + userIdChunk) }, ...this.discoveryFilter(q) },
          { _id: 0, userId: 1, 'discovery.radiusKm': 1, 'discovery.maxPerDay': 1 },
        )
        .lean<PrefRow[]>()
        .exec();
      for (const r of rows) {
        const d = nearest.get(String(r.userId)) ?? Infinity;
        if (d <= (r.discovery?.radiusKm ?? 5) * 1000) this.add(out, r);
      }
    }
    return [...out.values()];
  }

  /**
   * People who favourited the shop and want to hear about it (`notifyFavourites`): no radius or category filter,
   * but marketing consent, pause, time slot and the daily cap still apply.
   */
  async favourites(siteRef: string, slot: SaversDiscoveryTime, now: Date): Promise<Candidate[]> {
    const favs = await this.favouriteModel
      .find({ siteRef }, { _id: 0, userId: 1 })
      .lean<{ userId: Types.ObjectId }[]>()
      .exec();
    const out = new Map<string, Candidate>();
    for (let i = 0; i < favs.length; i += userIdChunk) {
      const rows = await this.prefs
        .find(
          {
            userId: { $in: favs.slice(i, i + userIdChunk).map((f) => f.userId) },
            notifyFavourites: true,
            marketingConsent: true,
            'discovery.times': slot,
            $or: [{ 'discovery.pausedUntil': null }, { 'discovery.pausedUntil': { $lte: now } }],
          },
          { _id: 0, userId: 1, 'discovery.maxPerDay': 1 },
        )
        .lean<PrefRow[]>()
        .exec();
      for (const r of rows) this.add(out, r);
    }
    return [...out.values()];
  }

  private add(out: Map<string, Candidate>, r: PrefRow): void {
    const userId = String(r.userId);
    if (!out.has(userId)) out.set(userId, { userId, maxPerDay: r.discovery?.maxPerDay ?? 2 });
  }
}
