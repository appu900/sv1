import { Inject, Injectable } from '@nestjs/common';
import {
  SAVERS_EMAIL,
  SAVERS_PUSH,
  SaversEmail,
  SaversPush,
  SaversPushMessage,
  SaversReceiptEmail,
  SaversRecallEmail,
} from '../integrations/ports';
import { DeliveriesService } from './deliveries.service';

/**
 * Push and email for Savers events, each sent at most once per `source` (an event id, or a semantic key such as
 * `order:<id>:paid`) and recipient. Order notifications ignore marketing preferences (SPEC §9).
 */
@Injectable()
export class SaversNotifier {
  constructor(
    private readonly deliveries: DeliveriesService,
    @Inject(SAVERS_PUSH) private readonly push: SaversPush,
    @Inject(SAVERS_EMAIL) private readonly email: SaversEmail,
  ) {}

  pushOnce(source: string, userId: string, message: SaversPushMessage) {
    return this.deliveries.once(DeliveriesService.key(source, 'push', userId), () => this.push.send(userId, message));
  }

  receiptOnce(source: string, userId: string, address: string, data: SaversReceiptEmail) {
    return this.deliveries.once(DeliveriesService.key(source, 'email', userId), async () => {
      await this.email.receipt(address, data);
      return 'SENT';
    });
  }

  recallOnce(source: string, userId: string, address: string, data: SaversRecallEmail) {
    return this.deliveries.once(DeliveriesService.key(source, 'email', userId), async () => {
      await this.email.recall(address, data);
      return 'SENT';
    });
  }
}
