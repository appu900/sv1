import { Types } from 'mongoose';

/**
 * Removes a person's data when their account is deleted. Until Dec 2026 both
 * "Delete my account" and the admin delete removed only the user row, leaving
 * kitchen items, shopping lists, surveys, events and mailing-list records.
 *
 * Kept on purpose: subscription, order and points records (financial records
 * that must be retained). They hold the user id only, which no longer
 * resolves to a person once the user row is gone; the one that also stores an
 * email (perks memberships) has it removed.
 */

/** Collections where every document with this field set to the user belongs to them. */
export const PERSONAL_COLLECTIONS: Record<string, string> = {
  tracksurveys: 'userId',
  campaign_survey_responses: 'userId',
  feedbacks: 'userId',
  health_profiles: 'userId',
  ingredientsearchevents: 'userId',
  daily_intakes: 'userId',
  devicetokens: 'userId',
  perkscarts: 'userId',
  cheffavourites: 'userId',
  mealplans: 'userId',
  qantasffns: 'userId',
  favourites: 'userId',
  userfoodanalyticsprofiles: 'userId',
  perkscalculatorprofiles: 'userId',
  perksfavourites: 'userId',
  perksmembershipevents: 'userId',
  user_custom_foods: 'userId',
  featureusageevents: 'userId',
  aiinteractionevents: 'userId',
  foodsavedeventlogs: 'userId',
  kitchenscanusages: 'userId',
  clientanalyticsevents: 'userId',
  userbadges: 'userId',
  userevents: 'userId',
  communitychallengeparticipants: 'userId',
  communitygroupmembers: 'userId',
  leaderboardprofiles: 'userId',
  shoppinglists: 'userId',
  userinventoryitems: 'userId',
  recipeviews: 'userId',
  subscriptionusages: 'userId',
  subscription_daily_states: 'userId',
  userrecipes: 'userid',
  sharedrecipes: 'sharedBy',
  recipe_ratings: 'userId',
  reciperatings: 'userId',
  sharedrecipelikes: 'userId',
  userdietaryprofiles: 'userId',
  referralcodes: 'userId',
};

/** Retained financial records that also store the email: the email is removed. */
export const ANONYMISED_COLLECTIONS: Record<string, { userField: string; unset: string[] }> = {
  perksmemberships: { userField: 'userId', unset: ['email', 'wmadEmail', 'contactEmail'] },
};

interface CollectionLike {
  deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount?: number }>;
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ modifiedCount?: number }>;
  find(filter: Record<string, unknown>): { toArray(): Promise<any[]> };
  findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<any>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>;
  deleteOne(filter: Record<string, unknown>): Promise<unknown>;
}

export interface DbLike {
  collection(name: string): CollectionLike;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Deletes everything personal for one user. The user row itself is left for
 * the caller, so a failure here never half-deletes an account silently.
 * Returns how many documents went from each collection.
 */
export async function eraseUserData(
  db: DbLike,
  userId: string,
  email?: string | null,
): Promise<Record<string, number>> {
  const ids: unknown[] = [userId];
  if (Types.ObjectId.isValid(userId)) ids.push(new Types.ObjectId(userId));
  const removed: Record<string, number> = {};
  const note = (name: string, count?: number) => {
    if (count) removed[name] = (removed[name] ?? 0) + count;
  };

  // Groups they own pass to the longest-standing other member, or go if empty.
  const ownedGroups = await db.collection('communitygroups').find({ ownerId: { $in: ids } }).toArray();
  for (const group of ownedGroups) {
    const heir = await db
      .collection('communitygroupmembers')
      .findOne({ groupId: group._id, userId: { $nin: ids } }, { sort: { createdAt: 1 } });
    if (heir) {
      await db.collection('communitygroups').updateOne({ _id: group._id }, { $set: { ownerId: heir.userId } });
      await db.collection('communitygroupmembers').updateOne({ _id: heir._id }, { $set: { role: 'OWNER' } });
    } else {
      await db.collection('communitygroups').deleteOne({ _id: group._id });
      note('communitygroups', 1);
    }
  }

  for (const [name, field] of Object.entries(PERSONAL_COLLECTIONS)) {
    const result = await db.collection(name).deleteMany({ [field]: { $in: ids } });
    note(name, result.deletedCount);
  }

  const emailMatch = email?.trim() ? new RegExp(`^\\s*${escapeRegex(email.trim())}\\s*$`, 'i') : null;
  const mailing = await db
    .collection('marketingsubscribers')
    .deleteMany(emailMatch ? { $or: [{ userId: { $in: ids } }, { email: emailMatch }] } : { userId: { $in: ids } });
  note('marketingsubscribers', mailing.deletedCount);
  const delivered = await db
    .collection('emaildeliveryevents')
    .deleteMany(emailMatch ? { $or: [{ recipientUserId: { $in: ids } }, { to: emailMatch }] } : { recipientUserId: { $in: ids } });
  note('emaildeliveryevents', delivered.deletedCount);

  for (const [name, { userField, unset }] of Object.entries(ANONYMISED_COLLECTIONS)) {
    await db
      .collection(name)
      .updateMany({ [userField]: { $in: ids } }, { $unset: Object.fromEntries(unset.map((field) => [field, ''])) });
  }

  return removed;
}
