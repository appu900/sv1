import { Injectable, Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { firstName } from '../../common/consumer-ref';
import { SaversEventEnvelope } from '../event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../event-handlers.registry';
import { SAVERS_DEEP_LINK } from '../events.constants';
import { CollectionReminderService } from '../collection-reminder.service';
import { FINAL_STATES, OrderStatesRepository } from '../order-states.repository';
import { COPY, PUSH_TYPE } from '../savers-copy';
import { formatAbn, formatMoney, formatWindow } from '../savers-format';
import { SaversNotifier } from '../savers-notifier.service';
import { ConsumerResolver } from './consumer-resolver';
import { date, lines, num, str } from './event-data';

const DEFAULT_TZ = 'Australia/Melbourne';

/**
 * `savers.order.paid`: "Order confirmed" push, R-ORD-10 receipt email, sv1's order state, and the "collection opening
 * soon" reminder. Out of order (the order already collected / cancelled / refunded / no-show): the receipt still goes
 * out (it was paid), the confirmation push and reminder do not.
 */
@Injectable()
export class OrderPaidHandler implements SaversEventHandler {
  readonly type = 'savers.order.paid';
  private readonly logger = new Logger(OrderPaidHandler.name);

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const d = e.data;
    const orderId = str(d.orderId);
    if (!orderId) return skipped('no orderId');
    const user = await this.consumers.resolve(d.purchaserRef);
    if (!user) return skipped('unknown user');

    const tz = str(d.siteTimezone) ?? DEFAULT_TZ;
    const start = date(d.collectionStart);
    const end = date(d.collectionEnd);
    const currency = str(d.currency) ?? 'AUD';
    const orderLines = lines(d.lines);
    const before = await this.orders.recordPaid(orderId, {
      purchaserUserId: new Types.ObjectId(user.userId),
      reference: str(d.reference),
      fulfilmentType: str(d.fulfilmentType),
      siteName: str(d.siteName),
      siteTimezone: tz,
      collectionStart: start,
      collectionEnd: end,
      currency,
      totalMinor: num(d.totalMinor),
      savingMinor: num(d.savingMinor),
      lines: orderLines.map(({ netWeightKg: _w, productId: _p, ...l }) => l),
      paidAt: e.occurredAt ? new Date(e.occurredAt) : new Date(),
    });
    const alreadyFinal = !!before && FINAL_STATES.includes(before.state);
    const window = start && end ? formatWindow(start, end, tz) : null;
    const deepLink = SAVERS_DEEP_LINK.order(orderId);

    if (!alreadyFinal) {
      await this.notifier.pushOnce(`order:${orderId}:paid`, user.userId, {
        ...COPY.orderPaid(str(d.siteName), window),
        data: { type: PUSH_TYPE.ORDER_PAID, orderId },
        deepLink,
      });
    }

    const receipt = (typeof d.receipt === 'object' && d.receipt !== null ? d.receipt : {}) as Record<string, unknown>;
    const businessName = str(receipt.businessName) ?? str(d.siteName) ?? 'the shop';
    const gstMinor = num(receipt.gstMinor) ?? 0;
    if (user.email) {
      await this.notifier.receiptOnce(`order:${orderId}:receipt`, user.userId, user.email, {
        firstName: firstName(user.name),
        reference: str(d.reference) ?? orderId,
        businessName,
        abn: formatAbn(str(receipt.abn)),
        siteName: str(d.siteName) ?? businessName,
        collectionWindow: window ?? 'see the app',
        lines: orderLines.map((l) => ({
          label: `${l.name} × ${l.quantity}`,
          amount: formatMoney((l.unitPriceMinor ?? 0) * l.quantity, currency),
        })),
        total: formatMoney(num(d.totalMinor), currency),
        saving: (num(d.savingMinor) ?? 0) > 0 ? formatMoney(num(d.savingMinor), currency) : null,
        gstLine:
          receipt.gstRegistered === true ? `Includes GST of ${formatMoney(gstMinor, currency)}` : 'GST not applicable',
        orderUrl: deepLink,
      });
    }

    if (!alreadyFinal && start) await this.reminder.schedule(orderId, start);
    if (alreadyFinal)
      this.logger.log(JSON.stringify({ msg: 'savers paid after final state', orderId, state: before?.state }));
    return processed();
  }
}

/** `savers.order.no_show`: push once; the order's reminder is dropped. A no-show after collected/cancelled is stale. */
@Injectable()
export class OrderNoShowHandler implements SaversEventHandler {
  readonly type = 'savers.order.no_show';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    await this.reminder.cancel(orderId);
    const user = await this.consumers.resolve(e.data.purchaserRef);
    if (!user) return skipped('unknown user');
    const before = await this.orders.markFinal(orderId, 'NO_SHOW', e.occurredAt ? new Date(e.occurredAt) : new Date(), {
      purchaserUserId: new Types.ObjectId(user.userId),
    });
    if (before && before.state !== 'PAID' && before.state !== 'NO_SHOW')
      return skipped(`stale: order is ${before.state}`);
    await this.notifier.pushOnce(`order:${orderId}:no_show`, user.userId, {
      ...COPY.noShow(before?.siteName ?? null),
      data: { type: PUSH_TYPE.ORDER_NO_SHOW, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}

/**
 * `savers.order.cancelled`: reminder dropped; push when the shop (store closed, B10.1) or Saveful cancelled. A
 * consumer's own cancel gets no push (they just did it in the app; the refund push follows).
 */
@Injectable()
export class OrderCancelledHandler implements SaversEventHandler {
  readonly type = 'savers.order.cancelled';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    await this.reminder.cancel(orderId);
    const user = await this.consumers.resolve(e.data.purchaserRef);
    if (!user) return skipped('unknown user');
    const before = await this.orders.markFinal(
      orderId,
      'CANCELLED',
      e.occurredAt ? new Date(e.occurredAt) : new Date(),
      {
        purchaserUserId: new Types.ObjectId(user.userId),
      },
    );
    const by = str(e.data.by);
    if (by === 'CONSUMER') return processed();
    const refund = formatMoney(num(e.data.refundMinor), before?.currency ?? 'AUD');
    const copy =
      by === 'BUSINESS' ? COPY.cancelledByShop(before?.siteName ?? null, refund) : COPY.cancelledBySaveful(refund);
    await this.notifier.pushOnce(`order:${orderId}:cancelled`, user.userId, {
      ...copy,
      data: { type: PUSH_TYPE.ORDER_CANCELLED, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}

/**
 * `savers.order.refunded` (sent when the provider confirms; every refund is its own event): push once per event.
 * A full refund ends the order (reminder dropped). Savings are adjusted in V4.
 */
@Injectable()
export class OrderRefundedHandler implements SaversEventHandler {
  readonly type = 'savers.order.refunded';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    const partial = e.data.partial === true;
    if (!partial) await this.reminder.cancel(orderId);
    const user = await this.consumers.resolve(e.data.purchaserRef);
    if (!user) return skipped('unknown user');
    await this.orders.recordRefund(orderId, num(e.data.totalRefundedMinor) ?? num(e.data.refundMinor) ?? 0);
    if (!partial) {
      await this.orders.markFinal(orderId, 'REFUNDED', e.occurredAt ? new Date(e.occurredAt) : new Date(), {
        purchaserUserId: new Types.ObjectId(user.userId),
      });
    }
    const state = await this.orders.find(orderId);
    await this.notifier.pushOnce(e.eventId, user.userId, {
      ...COPY.refunded(formatMoney(num(e.data.refundMinor), state?.currency ?? 'AUD'), partial),
      data: { type: PUSH_TYPE.ORDER_REFUNDED, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}

/**
 * `savers.order.collected` (V3 part): records the final state so a late `paid` / reminder / no-show stays quiet, and
 * drops the reminder. V4 adds savings, My Kitchen and the gift-purchaser push on top (OrderCollectedHandler there).
 */
@Injectable()
export class OrderCollectedStateHandler implements SaversEventHandler {
  readonly type = 'savers.order.collected';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    await this.reminder.cancel(orderId);
    const user = await this.consumers.resolve(e.data.purchaserRef);
    await this.orders.markFinal(orderId, 'COLLECTED', date(e.data.collectedAt) ?? new Date(), {
      ...(user ? { purchaserUserId: new Types.ObjectId(user.userId) } : {}),
    });
    return processed();
  }
}
