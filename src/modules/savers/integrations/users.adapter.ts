import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../../../database/schemas/user.auth.schema';
import { SaversUserProfile, SaversUsers } from './ports';

/** Reads only what Savers needs from `users` (name, email, country), lean + projection. */
@Injectable()
export class SaversUsersAdapter implements SaversUsers {
  constructor(@InjectModel(User.name) private readonly users: Model<UserDocument>) {}

  async profile(userId: string): Promise<SaversUserProfile | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const u = await this.users
      .findById(userId, { name: 1, email: 1, country: 1 })
      .lean<{ _id: Types.ObjectId; name?: string; email?: string; country?: string }>()
      .exec();
    if (!u) return null;
    return { userId: String(u._id), name: u.name ?? '', email: u.email ?? '', country: u.country ?? null };
  }
}
