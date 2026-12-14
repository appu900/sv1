import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SaversPreferences, SaversPreferencesDocument } from '../../../database/schemas/savers-preferences.schema';

export interface PreferencesRow {
  notifyFavourites: boolean;
  discovery: {
    enabled: boolean;
    radiusKm: number;
    categories: string[];
    times: string[];
    maxPerDay: number;
    pausedUntil: Date | null;
  };
  locationConsent: boolean;
  marketingConsent: boolean;
  lastKnownLocation: { point: { type: 'Point'; coordinates: number[] }; at: Date } | null;
}

/** The only code that touches `savers_preferences`. */
@Injectable()
export class PreferencesRepository {
  constructor(@InjectModel(SaversPreferences.name) readonly model: Model<SaversPreferencesDocument>) {}

  find(userId: string): Promise<PreferencesRow | null> {
    return this.model
      .findOne({ userId: new Types.ObjectId(userId) }, { _id: 0, userId: 0, createdAt: 0, updatedAt: 0, __v: 0 })
      .lean<PreferencesRow>()
      .exec();
  }

  /**
   * Upsert with dotted `$set` paths. A new document gets every default through `$setOnInsert` (Mongoose does not fill
   * nested defaults on an upsert that sets part of the nested object).
   */
  async patch(
    userId: string,
    set: Record<string, unknown>,
    unset: string[],
    defaults: Record<string, unknown>,
  ): Promise<PreferencesRow> {
    const $set: Record<string, unknown> = { ...set, ...Object.fromEntries(unset.map((k) => [k, null])) };
    const $setOnInsert = Object.fromEntries(Object.entries(defaults).filter(([k]) => !(k in $set)));
    const doc = await this.model
      .findOneAndUpdate(
        { userId: new Types.ObjectId(userId) },
        { ...(Object.keys($set).length ? { $set } : {}), $setOnInsert },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: false,
          projection: { _id: 0, userId: 0, createdAt: 0, updatedAt: 0, __v: 0 },
        },
      )
      .lean<PreferencesRow>()
      .exec();
    return doc;
  }

  /** Stores the location only while consent is on (single conditional update: no race with a consent change). */
  async setLastKnownIfConsented(userId: string, lat: number, lng: number, at: Date): Promise<boolean> {
    const res = await this.model
      .updateOne(
        { userId: new Types.ObjectId(userId), locationConsent: true },
        { $set: { lastKnownLocation: { point: { type: 'Point', coordinates: [lng, lat] }, at } } },
      )
      .exec();
    return res.matchedCount > 0;
  }

  async deleteForUser(userId: string): Promise<number> {
    return (await this.model.deleteMany({ userId: new Types.ObjectId(userId) }).exec()).deletedCount;
  }
}
