import { mergeNotificationToggles, notificationTopicOf, topicOffFilter, usersWithTopicOff } from './notification-topics';

describe('notification topics', () => {
  it('puts the nightly kitchen reminders under use-by reminders', () => {
    for (const type of ['inventory_expiry_summary', 'expiry_warning', 'expired_items']) {
      expect(notificationTopicOf({ data: { type }, deepLink: 'inventory' })).toBe('useByReminders');
    }
  });

  it('puts the weekly summary and check-in links under weekly check-ins', () => {
    expect(notificationTopicOf({ data: { type: 'weekly_waste_summary' }, deepLink: 'track' })).toBe('weeklyCheckIns');
    expect(notificationTopicOf({ deepLink: 'saveful://survey/weekly' })).toBe('weeklyCheckIns');
  });

  it('puts pushes that open a tip under tips', () => {
    expect(notificationTopicOf({ deepLink: 'saveful://tips' })).toBe('tips');
    expect(notificationTopicOf({ deepLink: '/hacks/abc123' })).toBe('tips');
    expect(notificationTopicOf({ data: { type: 'tip' } })).toBe('tips');
  });

  it('leaves everything else always on', () => {
    expect(notificationTopicOf({ data: { type: 'recipe_ready' }, deepLink: 'cookbook/123' })).toBeNull();
    expect(notificationTopicOf({ deepLink: 'inventory' })).toBeNull();
    expect(notificationTopicOf({})).toBeNull();
    expect(notificationTopicOf({ deepLink: 'saveful://tipsy-cake' })).toBeNull();
  });

  it('finds the users who switched a topic off (unset counts as on)', async () => {
    const find = jest.fn(() => ({ toArray: async () => [{ _id: 'u1' }, { _id: 'u2' }] }));
    await expect(usersWithTopicOff({ find }, 'tips')).resolves.toEqual(['u1', 'u2']);
    expect(find).toHaveBeenCalledWith(
      { 'savefulPreferences.notifications.tips': false },
      { projection: { _id: 1 } },
    );
    expect(topicOffFilter('useByReminders')).toEqual({ 'savefulPreferences.notifications.useByReminders': false });
  });

  it('merges switches, ignoring unknown keys and non-booleans', () => {
    expect(mergeNotificationToggles({ tips: false }, { useByReminders: false, other: true, weeklyCheckIns: 'no' })).toEqual({
      tips: false,
      useByReminders: false,
    });
    expect(mergeNotificationToggles({ tips: false }, { tips: true })).toEqual({ tips: true });
    expect(mergeNotificationToggles(undefined, undefined)).toBeUndefined();
    expect(mergeNotificationToggles({ tips: false }, null)).toEqual({ tips: false });
  });
});
