import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { firstName } from '../common/consumer-ref';
import { CollectionReminderService } from '../events/collection-reminder.service';
import { SaversEventEnvelope } from '../events/event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../events/event-handlers.registry';
import { ConsumerResolver } from '../events/handlers/consumer-resolver';
import { date, EventLine, lines as parseLines, num, str } from '../events/handlers/event-data';
import { SAVERS_DEEP_LINK } from '../events/events.constants';
import { OrderStatesRepository } from '../events/order-states.repository';
import { COPY, PUSH_TYPE } from '../events/savers-copy';
import { SaversNotifier } from '../events/savers-notifier.service';
import { SaversKitchenService } from './kitchen.service';
import { SavingsRepository } from './savings.repository';

/** Lines kept in sv1's order state → the event line shape (for the acknowledged-later path). */
function stateLines(rows: Array<Omit<EventLine, 'netWeightKg' | 'productId'>> | undefined): EventLine[] {
  return (rows ?? []).map((l) => ({ ...l, netWeightKg: null, productId: null }));
}

/**
 * `savers.order.collected` (V4): savings and My Kitchen for the FOOD RECIPIENT (an accepted gift recipient, else the
 * purchaser; R-GFT-07), the order's final state, and "your gift was collected" to a gift's purchaser. A staff
 * handover (`receiptAckRequired`) waits for `savers.order.receipt_acknowledged` before My Kitchen (unless that already
 * arrived). Every step is idempotent (replays add nothing).
 */
@Injectable()
export class OrderCollectedHandler implements SaversEventHandler {
  readonly type = 'savers.order.collected';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly savings: SavingsRepository,
    private readonly kitchen: SaversKitchenService,
    private readonly notifier: SaversNotifier,
    private readonly reminder: CollectionReminderService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const d = e.data;
    const orderId = str(d.orderId);
    if (!orderId) return skipped('no orderId');
    await this.reminder.cancel(orderId);
    const purchaser = await this.consumers.resolve(d.purchaserRef);
    const recipient = await this.consumers.resolve(d.foodRecipientRef ?? d.purchaserRef);
    const collectedAt = date(d.collectedAt) ?? (e.occurredAt ? new Date(e.occurredAt) : new Date());
    const evLines = parseLines(d.lines);
    const ackRequired = d.receiptAckRequired === true;

    await this.orders.fill(orderId, {
      purchaserUserId: purchaser ? new Types.ObjectId(purchaser.userId) : null,
      foodRecipientUserId: recipient ? new Types.ObjectId(recipient.userId) : null,
      receiptAckRequired: ackRequired,
      currency: str(d.currency),
      totalMinor: num(d.totalMinor),
      savingMinor: num(d.savingMinor),
      lines: evLines.map(({ netWeightKg: _w, productId: _p, ...l }) => l),
    });
    await this.orders.markFinal(orderId, 'COLLECTED', collectedAt);
    const state = await this.orders.find(orderId);

    if (recipient) {
      const paid = num(d.totalMinor) ?? 0;
      const lineRetail = evLines.reduce((n, l) => n + (l.referencePriceMinor ?? 0) * l.quantity, 0);
      const saved = num(d.savingMinor) ?? Math.max(0, lineRetail - paid);
      const isGift = !!purchaser && purchaser.userId !== recipient.userId;
      const base = {
        orderId,
        currency: str(d.currency) ?? state?.currency ?? 'AUD',
        collectedAt,
        lines: evLines.map((l) => ({
          lineId: l.lineId,
          name: l.name,
          quantity: l.quantity,
          kind: l.kind,
          categoryKey: l.categoryKey,
          unitPriceMinor: l.unitPriceMinor,
          referencePriceMinor: l.referencePriceMinor,
        })),
        retailValueMinor: lineRetail > 0 ? lineRetail : paid + saved,
        paidMinor: paid,
        savedMinor: saved,
        refundedMinor: state?.refundedMinor ?? 0,
      };
      // The food recipient's record (food received). For a gift it is marked `gift`: My Savings and post-collection
      // never show its money to the recipient (the price stays hidden), and it is not their purchase (R-GFT-07).
      await this.savings.record({ ...base, userId: recipient.userId, gift: isGift });
      // R-GFT-07: spending and savings count once, for the purchaser.
      if (isGift) await this.savings.record({ ...base, userId: purchaser.userId, gift: false });
      if (!ackRequired || state?.receiptAcknowledgedAt) {
        await this.kitchen.addOrder(recipient.userId, recipient.country, orderId, evLines);
      }
    }

    if (purchaser && recipient && purchaser.userId !== recipient.userId) {
      await this.notifier.pushOnce(`order:${orderId}:gift_collected`, purchaser.userId, {
        ...COPY.giftCollected(firstName(recipient.name), state?.siteName ?? null),
        data: { type: PUSH_TYPE.GIFT_COLLECTED, orderId },
        deepLink: SAVERS_DEEP_LINK.order(orderId),
      });
    }
    return recipient ? processed() : skipped('unknown food recipient');
  }
}

/**
 * `savers.order.receipt_acknowledged` (V4): after a staff handover the food recipient confirmed "I received my food":
 * now My Kitchen. If it arrives before `collected` (out of order), it is remembered and `collected` adds the items.
 */
@Injectable()
export class ReceiptAcknowledgedHandler implements SaversEventHandler {
  readonly type = 'savers.order.receipt_acknowledged';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly kitchen: SaversKitchenService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const orderId = str(e.data.orderId);
    if (!orderId) return skipped('no orderId');
    const state = await this.orders.markAcknowledged(orderId, e.occurredAt ? new Date(e.occurredAt) : new Date());
    const recipient = await this.consumers.resolve(e.data.foodRecipientRef);
    if (!recipient) return skipped('unknown food recipient');
    if (!state?.lines?.length) return processed(); // `collected` not here yet: it adds the items when it comes
    await this.kitchen.addOrder(recipient.userId, recipient.country, orderId, stateLines(state.lines));
    return processed();
  }
}
