import { Injectable } from '@nestjs/common';
import { SaversEventEnvelope } from '../events/event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../events/event-handlers.registry';
import { SAVERS_DEEP_LINK } from '../events/events.constants';
import { ConsumerResolver } from '../events/handlers/consumer-resolver';
import { num, str } from '../events/handlers/event-data';
import { OrderStatesRepository } from '../events/order-states.repository';
import { COPY, PUSH_TYPE } from '../events/savers-copy';
import { formatMoney } from '../events/savers-format';
import { SaversNotifier } from '../events/savers-notifier.service';

/**
 * `savers.issue.updated` (V5, R-ORD-34): svforb sends one on every status change; only `RESOLVED` is pushed
 * ("Problem report outcome"), once per issue. The refund amount is named only when sv1 knows the order's currency;
 * the refund itself arrives separately as `savers.order.refunded` (its own push and savings change).
 */
@Injectable()
export class IssueUpdatedHandler implements SaversEventHandler {
  readonly type = 'savers.issue.updated';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    if (str(e.data.status) !== 'RESOLVED') return processed();
    const issueId = str(e.data.issueId);
    const orderId = str(e.data.orderId);
    if (!issueId || !orderId) return skipped('no issueId / orderId');
    const purchaser = await this.consumers.resolve(e.data.purchaserRef);
    if (!purchaser) return skipped('unknown user');

    const order = await this.orders.find(orderId);
    const refundMinor = num(e.data.refundMinor) ?? 0;
    const refund =
      str(e.data.resolution) === 'REFUND' && refundMinor > 0 && order?.currency
        ? formatMoney(refundMinor, order.currency)
        : null;
    await this.notifier.pushOnce(`issue:${issueId}:resolved`, purchaser.userId, {
      ...COPY.issueResolved(order?.siteName ?? null, refund),
      data: { type: PUSH_TYPE.ISSUE_RESOLVED, orderId, issueId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    return processed();
  }
}
