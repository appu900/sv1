import { Types } from 'mongoose';

/** `consumerRef` = `"usr_" + <sv1 user ObjectId>` (ARCHITECTURE §4). svforb never sees anything else about a user. */
export const CONSUMER_REF = /^usr_([0-9a-f]{24})$/;

export function toConsumerRef(userId: string | Types.ObjectId): string {
  const id = String(userId);
  if (!Types.ObjectId.isValid(id) || !/^[0-9a-f]{24}$/i.test(id)) throw new Error('invalid user id for consumerRef');
  return `usr_${id.toLowerCase()}`;
}

/** The sv1 user id inside a consumerRef, or null when it is not one of ours. */
export function userIdFromConsumerRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  const m = CONSUMER_REF.exec(ref);
  return m ? m[1] : null;
}

/** First word of `User.name`, as svforb stores it for gifts (SPEC D13); null when empty. */
export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0];
  return first ? first.slice(0, 80) : null;
}
