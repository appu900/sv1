import { BadRequestException, Injectable } from '@nestjs/common';
import { NotificationService } from '../../notification/notification.service';
import { SaversPush, SaversPushMessage } from './ports';

/** Savers push → the existing NotificationService (FCM + Expo, its own queue, retries and in-app history). */
@Injectable()
export class SaversPushAdapter implements SaversPush {
  constructor(private readonly notifications: NotificationService) {}

  async send(userId: string, m: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'> {
    try {
      await this.notifications.sendToUser(userId, m.title, m.body, { ...m.data, deepLink: m.deepLink }, m.deepLink);
      return 'SENT';
    } catch (e) {
      // NotificationService.send throws 400 "No active mobile device tokens" when the user has no device: nothing to do.
      if (e instanceof BadRequestException) return 'NO_DEVICES';
      throw e;
    }
  }

  /** Discovery pushes are marketing: normal priority (order pushes go out as high). */
  async sendMany(userIds: string[], m: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'> {
    if (!userIds.length) return 'NO_DEVICES';
    try {
      await this.notifications.send({
        title: m.title,
        body: m.body,
        data: { ...m.data, deepLink: m.deepLink },
        deepLink: m.deepLink,
        targetUserIds: userIds,
        priority: 'normal',
      });
      return 'SENT';
    } catch (e) {
      if (e instanceof BadRequestException) return 'NO_DEVICES';
      throw e;
    }
  }
}
