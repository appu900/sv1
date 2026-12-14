import { Inject, Injectable } from '@nestjs/common';
import { userIdFromConsumerRef } from '../../common/consumer-ref';
import { SAVERS_USERS, SaversUserProfile, SaversUsers } from '../../integrations/ports';

/** `usr_<ObjectId>` → the sv1 user, or null when the ref is malformed or the user no longer exists (deleted). */
@Injectable()
export class ConsumerResolver {
  constructor(@Inject(SAVERS_USERS) private readonly users: SaversUsers) {}

  async resolve(ref: unknown): Promise<SaversUserProfile | null> {
    const userId = userIdFromConsumerRef(ref);
    if (!userId) return null;
    return this.users.profile(userId);
  }
}
