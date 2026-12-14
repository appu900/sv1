import { Injectable } from '@nestjs/common';
import { firstName } from '../common/consumer-ref';
import { SaversEventEnvelope } from '../events/event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../events/event-handlers.registry';
import { SAVERS_DEEP_LINK } from '../events/events.constants';
import { ConsumerResolver } from '../events/handlers/consumer-resolver';
import { str } from '../events/handlers/event-data';
import { FINAL_STATES, OrderStatesRepository } from '../events/order-states.repository';
import { COPY, PUSH_TYPE } from '../events/savers-copy';
import { SaversNotifier } from '../events/savers-notifier.service';

const NOTIFIED_STATES = ['ACCEPTED', 'DECLINED', 'EXPIRED'] as const;
type NotifiedState = (typeof NOTIFIED_STATES)[number];

/**
 * `savers.gift.updated` (V5, R-GFT-05/06): tell the purchaser their gift was claimed, declined or not claimed in time.
 * One push per event (a gift can be re-sent and declined again, each a new event). Out of order: an accept / decline
 * that arrives after the order ended is not pushed; an expiry is not pushed for a cancelled or refunded order.
 * Other states (none are sent today) are processed without a push.
 */
@Injectable()
export class GiftUpdatedHandler implements SaversEventHandler {
  readonly type = 'savers.gift.updated';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    const giftState = str(e.data.state);
    if (!giftState || !NOTIFIED_STATES.includes(giftState as NotifiedState)) return processed();
    const purchaser = await this.consumers.resolve(e.data.purchaserRef);
    if (!purchaser) return skipped('unknown user');

    const order = await this.orders.find(orderId);
    const ended = !!order && FINAL_STATES.includes(order.state);
    if (giftState !== 'EXPIRED' && ended) return skipped('order already ended');
    if (giftState === 'EXPIRED' && (order?.state === 'CANCELLED' || order?.state === 'REFUNDED')) {
      return skipped('order cancelled');
    }

    const site = order?.siteName ?? null;
    let message: { title: string; body: string };
    let type: string;
    if (giftState === 'EXPIRED') {
      message = COPY.giftExpired(site);
      type = PUSH_TYPE.GIFT_EXPIRED;
    } else {
      const recipient = await this.consumers.resolve(e.data.recipientRef);
      const name = firstName(recipient?.name);
      message = giftState === 'ACCEPTED' ? COPY.giftAccepted(name, site) : COPY.giftDeclined(name);
      type = giftState === 'ACCEPTED' ? PUSH_TYPE.GIFT_ACCEPTED : PUSH_TYPE.GIFT_DECLINED;
    }
    await this.notifier.pushOnce(`event:${e.eventId}`, purchaser.userId, {
      ...message,
      data: { type, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}

/** `savers.gift.reminder_due` (R-GFT-06): unclaimed 60 min before the window. Once per order; not after it ended. */
@Injectable()
export class GiftReminderHandler implements SaversEventHandler {
  readonly type = 'savers.gift.reminder_due';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    const purchaser = await this.consumers.resolve(e.data.purchaserRef);
    if (!purchaser) return skipped('unknown user');
    const order = await this.orders.find(orderId);
    if (order && FINAL_STATES.includes(order.state)) return skipped('order already ended');
    await this.notifier.pushOnce(`order:${orderId}:gift_reminder`, purchaser.userId, {
      ...COPY.giftReminder(order?.siteName ?? null),
      data: { type: PUSH_TYPE.GIFT_REMINDER, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}
