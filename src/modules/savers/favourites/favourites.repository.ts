import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SaversFavourite, SaversFavouriteDocument } from '../../../database/schemas/savers-favourite.schema';

export interface FavouriteRow {
  siteRef: string;
  createdAt: Date;
}

/** The only code that touches `savers_favourites`. */
@Injectable()
export class FavouritesRepository {
  constructor(@InjectModel(SaversFavourite.name) private readonly model: Model<SaversFavouriteDocument>) {}

  /** Idempotent: returns `created: false` when the favourite already existed (unique userId+siteRef). */
  async add(userId: string, siteRef: string): Promise<{ row: FavouriteRow; created: boolean }> {
    const uid = new Types.ObjectId(userId);
    try {
      const doc = await this.model.create({ userId: uid, siteRef });
      return { row: { siteRef, createdAt: doc.createdAt ?? new Date() }, created: true };
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const existing = await this.model.findOne({ userId: uid, siteRef }, { siteRef: 1, createdAt: 1 }).lean().exec();
      return { row: { siteRef, createdAt: existing?.createdAt ?? new Date() }, created: false };
    }
  }

  async remove(userId: string, siteRef: string): Promise<boolean> {
    const res = await this.model.deleteOne({ userId: new Types.ObjectId(userId), siteRef }).exec();
    return res.deletedCount > 0;
  }

  async page(userId: string, skip: number, limit: number): Promise<{ rows: FavouriteRow[]; total: number }> {
    const filter = { userId: new Types.ObjectId(userId) };
    const [rows, total] = [
      await this.model
        .find(filter, { _id: 0, siteRef: 1, createdAt: 1 })
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean<FavouriteRow[]>()
        .exec(),
      await this.model.countDocuments(filter).exec(),
    ];
    return { rows, total };
  }

  /** Most recent first, at most `limit`. */
  async recentSiteRefs(userId: string, limit: number): Promise<string[]> {
    const rows = await this.model
      .find({ userId: new Types.ObjectId(userId) }, { _id: 0, siteRef: 1 })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean<{ siteRef: string }[]>()
      .exec();
    return rows.map((r) => r.siteRef);
  }

  /** Which of `siteRefs` the user has favourited. */
  async filterFavourited(userId: string, siteRefs: string[]): Promise<Set<string>> {
    if (siteRefs.length === 0) return new Set();
    const rows = await this.model
      .find({ userId: new Types.ObjectId(userId), siteRef: { $in: [...new Set(siteRefs)] } }, { _id: 0, siteRef: 1 })
      .lean<{ siteRef: string }[]>()
      .exec();
    return new Set(rows.map((r) => r.siteRef));
  }

  /** V6: users who favourited a shop, in batches by _id. */
  async usersForSite(siteRef: string, afterId: Types.ObjectId | null, limit: number) {
    return this.model
      .find({ siteRef, ...(afterId ? { _id: { $gt: afterId } } : {}) }, { userId: 1 })
      .sort({ _id: 1 })
      .limit(limit)
      .lean<{ _id: Types.ObjectId; userId: Types.ObjectId }[]>()
      .exec();
  }

  async deleteAllForUser(userId: string): Promise<number> {
    return (await this.model.deleteMany({ userId: new Types.ObjectId(userId) }).exec()).deletedCount;
  }
}
