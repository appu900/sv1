import { Inject, Injectable } from '@nestjs/common';
import { accountIncomplete } from '../common/savers.errors';
import { firstName, toConsumerRef } from '../common/consumer-ref';
import { SAVERS_USERS, SaversUsers } from '../integrations/ports';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import {
  OrdersScope,
  SvforbCheckoutRequest,
  SvforbConsumer,
  SvforbOrderStatus,
  SvforbPage,
  SvforbOrderRow,
} from '../svforb/svforb.types';
import { redactOrderDetail, redactOrderRow } from './order-redaction';
import { OrderStatusCache } from './order-status-cache';
import { FunnelService } from '../funnel/funnel.service';

/**
 * V2: checkout and the consumer's orders. A thin proxy to svforb (CONTRACT §C.2–C.5, C.7): svforb owns orders and
 * payments; sv1 adds who the consumer is, the account-completeness check, the status cache and the gift redaction.
 * svforb errors (`SAVERS_*`) pass through unchanged (SvforbHttpClient).
 */
@Injectable()
export class OrdersService {
  constructor(
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @Inject(SAVERS_USERS) private readonly users: SaversUsers,
    private readonly statusCache: OrderStatusCache,
    private readonly funnel: FunnelService,
  ) {}

  /**
   * SPEC D13: an sv1 account exists only after email OTP sign-up, so the email counts as verified; checkout needs a
   * name (svforb stores the first word as the consumer's display name, shown to gift recipients).
   */
  async checkout(userId: string, idempotencyKey: string, body: SvforbCheckoutRequest) {
    const profile = await this.users.profile(userId);
    const name = firstName(profile?.name);
    if (!profile || !name) throw accountIncomplete();
    const consumer: SvforbConsumer = { ref: toConsumerRef(userId), name };
    this.funnel.record(userId, 'CHECKOUT_STARTED', { listingId: body.lines?.[0]?.listingId ?? null });
    return this.svforb.checkout(consumer, idempotencyKey, body);
  }

  async paymentStatus(userId: string, orderId: string) {
    const res = await this.svforb.paymentStatus(this.consumer(userId), orderId);
    await this.statusCache.invalidate(orderId);
    return res;
  }

  async list(
    userId: string,
    q: { scope: OrdersScope; page?: number; pageSize?: number },
  ): Promise<SvforbPage<SvforbOrderRow>> {
    const page = await this.svforb.orders(this.consumer(userId), q);
    return { ...page, rows: page.rows.map(redactOrderRow) };
  }

  async detail(userId: string, orderId: string) {
    return redactOrderDetail(await this.svforb.order(this.consumer(userId), orderId));
  }

  async status(userId: string, orderId: string): Promise<SvforbOrderStatus> {
    const cached = await this.statusCache.get(orderId, userId);
    if (cached) return cached;
    const fresh = await this.svforb.orderStatus(this.consumer(userId), orderId);
    await this.statusCache.set(orderId, userId, fresh);
    return fresh;
  }

  cancelPreview(userId: string, orderId: string) {
    return this.svforb.cancelPreview(this.consumer(userId), orderId);
  }

  async cancel(userId: string, orderId: string, idempotencyKey: string, reason?: string) {
    const res = await this.svforb.cancel(this.consumer(userId), orderId, idempotencyKey, reason ? { reason } : {});
    await this.statusCache.invalidate(orderId);
    return res;
  }

  async acknowledgeReceipt(userId: string, orderId: string, idempotencyKey: string) {
    const res = await this.svforb.acknowledgeReceipt(this.consumer(userId), orderId, idempotencyKey);
    await this.statusCache.invalidate(orderId);
    return res;
  }

  private consumer(userId: string): SvforbConsumer {
    return { ref: toConsumerRef(userId) };
  }
}
