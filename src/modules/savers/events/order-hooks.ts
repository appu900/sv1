import { Injectable, Logger } from '@nestjs/common';

type RefundListener = (orderId: string, totalRefundedMinor: number) => Promise<void>;

/**
 * Lets later features react to order events handled in this module without a circular import: V4 savings listen to
 * refunds. A listener that throws fails the event (retried), so listeners must be idempotent.
 */
@Injectable()
export class OrderLifecycleHooks {
  private readonly logger = new Logger(OrderLifecycleHooks.name);
  private readonly refundListeners: RefundListener[] = [];

  onRefund(listener: RefundListener): void {
    this.refundListeners.push(listener);
  }

  async refunded(orderId: string, totalRefundedMinor: number): Promise<void> {
    for (const l of this.refundListeners) await l(orderId, totalRefundedMinor);
  }
}
