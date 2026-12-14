import { Inject, Injectable } from '@nestjs/common';
import { firstName, toConsumerRef } from '../common/consumer-ref';
import { OrderStatesRepository } from '../events/order-states.repository';
import { SAVERS_USERS, SaversUsers } from '../integrations/ports';
import { OrderStatusCache } from '../orders/order-status-cache';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbConsumer, SvforbInviteCreateRequest } from '../svforb/svforb.types';
import { shapeResolve, shareText } from './invite-shaping';

/**
 * V5: nominee and gift links (CONTRACT §C.6). svforb owns invites and who may collect; sv1 adds the share text and
 * strips anything but the landing fields. svforb errors (`SAVERS_INVITE_*`, the C.4 state errors) pass through.
 */
@Injectable()
export class InvitesService {
  constructor(
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @Inject(SAVERS_USERS) private readonly users: SaversUsers,
    private readonly orders: OrderStatesRepository,
    private readonly statusCache: OrderStatusCache,
  ) {}

  async create(userId: string, orderId: string, body: SvforbInviteCreateRequest) {
    const consumer = await this.namedConsumer(userId);
    const payload: SvforbInviteCreateRequest = { kind: body.kind };
    if (body.recipientName) payload.recipientName = body.recipientName;
    if (body.message) payload.message = body.message;
    const invite = await this.svforb.createInvite(consumer, orderId, payload);
    await this.statusCache.invalidate(orderId);
    const state = await this.orders.find(orderId);
    return { ...invite, shareText: shareText(invite, state?.siteName ?? null, payload.recipientName) };
  }

  revoke(userId: string, inviteId: string) {
    return this.svforb.revokeInvite(this.consumer(userId), inviteId);
  }

  async resolve(userId: string, token: string) {
    return shapeResolve(await this.svforb.resolveInvite(this.consumer(userId), token));
  }

  async accept(userId: string, token: string) {
    const res = await this.svforb.acceptInvite(await this.namedConsumer(userId), token);
    await this.statusCache.invalidate(res.orderId);
    return { orderId: res.orderId, role: res.role };
  }

  decline(userId: string, token: string) {
    return this.svforb.declineInvite(this.consumer(userId), token);
  }

  private consumer(userId: string): SvforbConsumer {
    return { ref: toConsumerRef(userId) };
  }

  /** svforb shows the purchaser's first name to the recipient and the recipient's to the purchaser. */
  private async namedConsumer(userId: string): Promise<SvforbConsumer> {
    const profile = await this.users.profile(userId);
    return { ref: toConsumerRef(userId), name: firstName(profile?.name) };
  }
}
