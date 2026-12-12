/**
 * The kinds of push a person can switch off in Settings › Notifications
 * (client deck, 8 Dec 2026). Plain functions so they can be tested.
 *
 * Anything that fits none of these (a recipe finished building, account
 * messages) is always delivered.
 */
export const NOTIFICATION_TOPICS = ['useByReminders', 'weeklyCheckIns', 'tips'] as const;
export type NotificationTopic = (typeof NOTIFICATION_TOPICS)[number];

const USE_BY_TYPES = new Set(['inventory_expiry_summary', 'expiry_warning', 'expired_items']);
const WEEKLY_TYPES = new Set(['weekly_waste_summary', 'weekly_check_in', 'weekly_survey']);
const TIP_TYPES = new Set(['tip', 'tips', 'hack', 'kitchen_tip']);

/** The switch that governs this push, or null when none does. */
export function notificationTopicOf(notification: {
  data?: Record<string, unknown> | null;
  deepLink?: string | null;
}): NotificationTopic | null {
  const type = String(notification.data?.type ?? '').toLowerCase();
  const link = String(notification.deepLink ?? '').toLowerCase();

  if (USE_BY_TYPES.has(type)) return 'useByReminders';
  if (WEEKLY_TYPES.has(type) || /survey\/weekly/.test(link)) return 'weeklyCheckIns';
  if (TIP_TYPES.has(type) || /(^|\/)(tips|hacks)(\/|$|\?)/.test(link)) return 'tips';
  return null;
}

/** Mongo filter for users who switched this kind of push off. Unset means on. */
export function topicOffFilter(topic: NotificationTopic): Record<string, unknown> {
  return { [`savefulPreferences.notifications.${topic}`]: false };
}

interface UsersCollection {
  find(filter: Record<string, unknown>, options?: Record<string, unknown>): { toArray(): Promise<{ _id: unknown }[]> };
}

/** Ids of the users who switched this kind of push off. */
export async function usersWithTopicOff(users: UsersCollection, topic: NotificationTopic): Promise<unknown[]> {
  const rows = await users.find(topicOffFilter(topic), { projection: { _id: 1 } }).toArray();
  return rows.map((row) => row._id);
}

/** The switches to store: only real booleans for known topics, merged over what was there. */
export function mergeNotificationToggles(
  existing: Partial<Record<NotificationTopic, boolean>> | null | undefined,
  incoming: unknown,
): Partial<Record<NotificationTopic, boolean>> | undefined {
  const merged: Partial<Record<NotificationTopic, boolean>> = { ...(existing ?? {}) };
  if (incoming && typeof incoming === 'object') {
    for (const topic of NOTIFICATION_TOPICS) {
      const value = (incoming as Record<string, unknown>)[topic];
      if (typeof value === 'boolean') merged[topic] = value;
    }
  }
  return Object.keys(merged).length ? merged : undefined;
}
