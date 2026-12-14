import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { SaversLocation, SaversLocationDocument } from '../../../database/schemas/savers-location.schema';

export interface LocationRow {
  _id: Types.ObjectId;
  label: string;
  address: string;
  location: { type: 'Point'; coordinates: number[] };
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocationPatch {
  label?: string;
  address?: string;
  lat?: number;
  lng?: number;
  isDefault?: boolean;
}

/** The only code that touches `savers_locations`. Default switching runs in a transaction. */
@Injectable()
export class LocationsRepository {
  constructor(
    @InjectModel(SaversLocation.name) private readonly model: Model<SaversLocationDocument>,
    @InjectConnection() private readonly conn: Connection,
  ) {}

  count(userId: string): Promise<number> {
    return this.model.countDocuments({ userId: new Types.ObjectId(userId) }).exec();
  }

  async page(userId: string, skip: number, limit: number): Promise<{ rows: LocationRow[]; total: number }> {
    const filter = { userId: new Types.ObjectId(userId) };
    const rows = await this.model
      .find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean<LocationRow[]>();
    const total = await this.model.countDocuments(filter).exec();
    return { rows, total };
  }

  async create(
    userId: string,
    p: Required<Omit<LocationPatch, 'isDefault'>> & { isDefault: boolean },
  ): Promise<LocationRow> {
    const uid = new Types.ObjectId(userId);
    return this.tx(async (session) => {
      const first = (await this.model.countDocuments({ userId: uid }).session(session)) === 0;
      const isDefault = first || p.isDefault;
      if (isDefault) await this.model.updateMany({ userId: uid }, { $set: { isDefault: false } }, { session });
      const [doc] = await this.model.create(
        [
          {
            userId: uid,
            label: p.label,
            address: p.address,
            location: { type: 'Point', coordinates: [p.lng, p.lat] },
            isDefault,
          },
        ],
        { session },
      );
      return doc.toObject() as unknown as LocationRow;
    });
  }

  /** null when the location is not the caller's (→ 404). */
  async update(userId: string, id: string, p: LocationPatch): Promise<LocationRow | null> {
    const uid = new Types.ObjectId(userId);
    const _id = new Types.ObjectId(id);
    return this.tx(async (session) => {
      const current = await this.model.findOne({ _id, userId: uid }).session(session).lean<LocationRow>();
      if (!current) return null;
      const set: Record<string, unknown> = {};
      if (p.label !== undefined) set.label = p.label;
      if (p.address !== undefined) set.address = p.address;
      if (p.lat !== undefined || p.lng !== undefined) {
        const [lng0, lat0] = current.location.coordinates;
        set.location = { type: 'Point', coordinates: [p.lng ?? lng0, p.lat ?? lat0] };
      }
      if (p.isDefault === true) {
        await this.model.updateMany({ userId: uid, _id: { $ne: _id } }, { $set: { isDefault: false } }, { session });
        set.isDefault = true;
      }
      // isDefault:false on the default is ignored: there is always one default while places exist.
      return this.model
        .findOneAndUpdate({ _id, userId: uid }, { $set: set }, { new: true, session })
        .lean<LocationRow>()
        .exec();
    });
  }

  /** Deleting the default promotes the oldest remaining place. False when not the caller's. */
  async delete(userId: string, id: string): Promise<boolean> {
    const uid = new Types.ObjectId(userId);
    return this.tx(async (session) => {
      const gone = await this.model
        .findOneAndDelete({ _id: new Types.ObjectId(id), userId: uid }, { session })
        .lean<LocationRow>();
      if (!gone) return false;
      if (gone.isDefault) {
        const next = await this.model
          .findOne({ userId: uid })
          .sort({ createdAt: 1, _id: 1 })
          .session(session)
          .lean<LocationRow>();
        if (next) await this.model.updateOne({ _id: next._id }, { $set: { isDefault: true } }, { session });
      }
      return true;
    });
  }

  async deleteAllForUser(userId: string): Promise<number> {
    return (await this.model.deleteMany({ userId: new Types.ObjectId(userId) }).exec()).deletedCount;
  }

  private async tx<T>(fn: (s: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.conn.startSession();
    try {
      let out: T | undefined;
      await session.withTransaction(async () => {
        out = await fn(session);
      });
      return out as T;
    } finally {
      await session.endSession();
    }
  }
}
