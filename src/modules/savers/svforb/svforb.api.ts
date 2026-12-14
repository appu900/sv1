import { Injectable } from '@nestjs/common';
import { CHECKOUT_TIMEOUT_MS, SvforbHttpClient } from './svforb-http.client';
import {
  OrdersScope,
  SvforbCancelPreview,
  SvforbCancelResult,
  SvforbCard,
  SvforbCheckoutRequest,
  SvforbCheckoutResponse,
  SvforbOrderDetail,
  SvforbOrderRow,
  SvforbOrderStatus,
  SvforbPaymentStatus,
  SvforbConsumer,
  SvforbDiscoverQuery,
  SvforbOfferDetail,
  SvforbPage,
  SvforbSiteBatchRow,
  SvforbInvite,
  SvforbInviteAccept,
  SvforbInviteCreateRequest,
  SvforbInviteResolve,
  SvforbInviteStatus,
  SvforbIssue,
  SvforbIssueCreateRequest,
  SvforbPaymentMethod,
  SvforbPresign,
  SvforbRating,
} from './svforb.types';

/** DI token for the svforb port. Feature services depend on `SvforbApi`, never on the adapter class. */
export const SVFORB_API = Symbol('SVFORB_API');

/** Every svforb internal route sv1 uses (CONTRACT §C), one method each. */
export interface SvforbApi {
  discover(query: SvforbDiscoverQuery): Promise<SvforbPage<SvforbCard>>;
  listing(listingId: string, point?: { lat?: number; lng?: number }): Promise<SvforbOfferDetail>;
  sitesBatch(siteRefs: string[], point?: { lat?: number; lng?: number }): Promise<{ rows: SvforbSiteBatchRow[] }>;

  // Orders (V2). Every call is for one consumer; money/state POSTs carry the app's Idempotency-Key unchanged.
  checkout(
    consumer: SvforbConsumer,
    idempotencyKey: string,
    body: SvforbCheckoutRequest,
  ): Promise<SvforbCheckoutResponse>;
  paymentStatus(consumer: SvforbConsumer, orderId: string): Promise<SvforbPaymentStatus>;
  orders(
    consumer: SvforbConsumer,
    q: { scope: OrdersScope; page?: number; pageSize?: number },
  ): Promise<SvforbPage<SvforbOrderRow>>;
  order(consumer: SvforbConsumer, orderId: string): Promise<SvforbOrderDetail>;
  orderStatus(consumer: SvforbConsumer, orderId: string): Promise<SvforbOrderStatus>;
  cancelPreview(consumer: SvforbConsumer, orderId: string): Promise<SvforbCancelPreview>;
  cancel(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
    body: { reason?: string },
  ): Promise<SvforbCancelResult>;
  acknowledgeReceipt(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ receiptAckState: string }>;
  // Collection (V4)
  redeem(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ status: string; collectedAt: string }>;

  // Invites (V5). No Idempotency-Key exists for these (C.6), so the client sends each POST once.
  createInvite(consumer: SvforbConsumer, orderId: string, body: SvforbInviteCreateRequest): Promise<SvforbInvite>;
  revokeInvite(consumer: SvforbConsumer, inviteId: string): Promise<SvforbInviteStatus>;
  resolveInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteResolve>;
  acceptInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteAccept>;
  declineInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteStatus>;

  // Issues, photo uploads, ratings, saved cards (V5)
  createIssue(consumer: SvforbConsumer, orderId: string, body: SvforbIssueCreateRequest): Promise<SvforbIssue>;
  presignUpload(consumer: SvforbConsumer, contentType: string): Promise<SvforbPresign>;
  rateLine(consumer: SvforbConsumer, lineId: string, score: number): Promise<SvforbRating>;
  paymentMethods(consumer: SvforbConsumer): Promise<SvforbPaymentMethod[]>;
  deletePaymentMethod(consumer: SvforbConsumer, paymentMethodId: string): Promise<void>;

  // Account deletion (V7, CONTRACT §C.9): safe to repeat; sent once per call (no key), retried by sv1's own job.
  anonymiseConsumer(consumer: SvforbConsumer): Promise<{ anonymisedAt: string; cancelledOrders: number }>;
}

const seg = (v: string) => encodeURIComponent(v);

@Injectable()
export class SvforbApiAdapter implements SvforbApi {
  constructor(private readonly http: SvforbHttpClient) {}

  /** Not consumer-scoped: the shared discover cache must not depend on who asks (S6: leave consumer headers off). */
  async discover(query: SvforbDiscoverQuery): Promise<SvforbPage<SvforbCard>> {
    const { lat, lng, radiusKm, q, kind, categories, foodType, businessTypes, collection } = query;
    const { maxPriceMinor, minSavingPct, useBy, dietary, siteRefs, sort, page, pageSize } = query;
    const res = await this.http.request<SvforbPage<SvforbCard>>({
      method: 'GET',
      path: '/internal/savers/discover',
      query: {
        lat,
        lng,
        radiusKm,
        q,
        kind,
        categories,
        foodType,
        businessTypes,
        collection,
        maxPriceMinor,
        minSavingPct,
        useBy,
        dietary,
        siteRefs,
        sort,
        page,
        pageSize,
      },
    });
    return res.body;
  }

  async listing(listingId: string, point?: { lat?: number; lng?: number }): Promise<SvforbOfferDetail> {
    const res = await this.http.request<SvforbOfferDetail>({
      method: 'GET',
      path: `/internal/savers/listings/${seg(listingId)}`,
      query: { lat: point?.lat, lng: point?.lng },
    });
    return res.body;
  }

  async sitesBatch(
    siteRefs: string[],
    point?: { lat?: number; lng?: number },
  ): Promise<{ rows: SvforbSiteBatchRow[] }> {
    const body: Record<string, unknown> = { siteRefs };
    if (point?.lat !== undefined && point?.lng !== undefined) Object.assign(body, { lat: point.lat, lng: point.lng });
    // POST without side effects: retried like a GET would be is NOT allowed by the rules (no Idempotency-Key), so
    // it is sent once; favourites fall back to "unavailable" rows if it fails.
    const res = await this.http.request<{ rows: SvforbSiteBatchRow[] }>({
      method: 'POST',
      path: '/internal/savers/sites/batch',
      body,
    });
    return res.body;
  }

  async checkout(
    consumer: SvforbConsumer,
    idempotencyKey: string,
    body: SvforbCheckoutRequest,
  ): Promise<SvforbCheckoutResponse> {
    const res = await this.http.request<SvforbCheckoutResponse>({
      method: 'POST',
      path: '/internal/savers/checkout',
      body,
      consumer,
      idempotencyKey,
      timeoutMs: CHECKOUT_TIMEOUT_MS,
    });
    return res.body;
  }

  /** No Idempotency-Key (CONTRACT §C.3: read-and-apply only), so the client sends it once; the app polls again. */
  async paymentStatus(consumer: SvforbConsumer, orderId: string): Promise<SvforbPaymentStatus> {
    const res = await this.http.request<SvforbPaymentStatus>({
      method: 'POST',
      path: `/internal/savers/orders/${seg(orderId)}/payment-status`,
      consumer,
    });
    return res.body;
  }

  async orders(
    consumer: SvforbConsumer,
    q: { scope: OrdersScope; page?: number; pageSize?: number },
  ): Promise<SvforbPage<SvforbOrderRow>> {
    const res = await this.http.request<SvforbPage<SvforbOrderRow>>({
      method: 'GET',
      path: '/internal/savers/orders',
      query: { scope: q.scope, page: q.page, pageSize: q.pageSize },
      consumer,
    });
    return res.body;
  }

  async order(consumer: SvforbConsumer, orderId: string): Promise<SvforbOrderDetail> {
    const res = await this.http.request<SvforbOrderDetail>({
      method: 'GET',
      path: `/internal/savers/orders/${seg(orderId)}`,
      consumer,
    });
    return res.body;
  }

  async orderStatus(consumer: SvforbConsumer, orderId: string): Promise<SvforbOrderStatus> {
    const res = await this.http.request<SvforbOrderStatus>({
      method: 'GET',
      path: `/internal/savers/orders/${seg(orderId)}/status`,
      consumer,
    });
    return res.body;
  }

  async cancelPreview(consumer: SvforbConsumer, orderId: string): Promise<SvforbCancelPreview> {
    const res = await this.http.request<SvforbCancelPreview>({
      method: 'GET',
      path: `/internal/savers/orders/${seg(orderId)}/cancel-preview`,
      consumer,
    });
    return res.body;
  }

  async cancel(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
    body: { reason?: string },
  ): Promise<SvforbCancelResult> {
    const res = await this.http.request<SvforbCancelResult>({
      method: 'POST',
      path: `/internal/savers/orders/${seg(orderId)}/cancel`,
      body,
      consumer,
      idempotencyKey,
    });
    return res.body;
  }

  async acknowledgeReceipt(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ receiptAckState: string }> {
    const res = await this.http.request<{ receiptAckState: string }>({
      method: 'POST',
      path: `/internal/savers/orders/${seg(orderId)}/acknowledge-receipt`,
      body: {},
      consumer,
      idempotencyKey,
    });
    return res.body;
  }

  async redeem(
    consumer: SvforbConsumer,
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ status: string; collectedAt: string }> {
    const res = await this.http.request<{ status: string; collectedAt: string }>({
      method: 'POST',
      path: `/internal/savers/orders/${seg(orderId)}/redeem`,
      body: {},
      consumer,
      idempotencyKey,
    });
    return res.body;
  }

  async createInvite(
    consumer: SvforbConsumer,
    orderId: string,
    body: SvforbInviteCreateRequest,
  ): Promise<SvforbInvite> {
    return this.call<SvforbInvite>('POST', `/internal/savers/orders/${seg(orderId)}/invites`, consumer, body);
  }

  async revokeInvite(consumer: SvforbConsumer, inviteId: string): Promise<SvforbInviteStatus> {
    return this.call<SvforbInviteStatus>('POST', `/internal/savers/invites/${seg(inviteId)}/revoke`, consumer, {});
  }

  /** The token travels in the query (C.6). The client logs paths without queries, so it is never logged. */
  async resolveInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteResolve> {
    const res = await this.http.request<SvforbInviteResolve>({
      method: 'GET',
      path: '/internal/savers/invites/resolve',
      query: { token },
      consumer,
    });
    return res.body;
  }

  async acceptInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteAccept> {
    return this.call<SvforbInviteAccept>('POST', '/internal/savers/invites/accept', consumer, { token });
  }

  async declineInvite(consumer: SvforbConsumer, token: string): Promise<SvforbInviteStatus> {
    return this.call<SvforbInviteStatus>('POST', '/internal/savers/invites/decline', consumer, { token });
  }

  async createIssue(consumer: SvforbConsumer, orderId: string, body: SvforbIssueCreateRequest): Promise<SvforbIssue> {
    return this.call<SvforbIssue>('POST', `/internal/savers/orders/${seg(orderId)}/issues`, consumer, body);
  }

  async presignUpload(consumer: SvforbConsumer, contentType: string): Promise<SvforbPresign> {
    return this.call<SvforbPresign>('POST', '/internal/savers/uploads/presign', consumer, { contentType });
  }

  /** PUT replaces the score, but the client retries only GETs and keyed POSTs, so it is sent once. */
  async rateLine(consumer: SvforbConsumer, lineId: string, score: number): Promise<SvforbRating> {
    return this.call<SvforbRating>('PUT', `/internal/savers/order-lines/${seg(lineId)}/rating`, consumer, { score });
  }

  async paymentMethods(consumer: SvforbConsumer): Promise<SvforbPaymentMethod[]> {
    const res = await this.http.request<SvforbPaymentMethod[]>({
      method: 'GET',
      path: '/internal/savers/payment-methods',
      consumer,
    });
    return Array.isArray(res.body) ? res.body : [];
  }

  async deletePaymentMethod(consumer: SvforbConsumer, paymentMethodId: string): Promise<void> {
    await this.http.request<null>({
      method: 'DELETE',
      path: `/internal/savers/payment-methods/${seg(paymentMethodId)}`,
      consumer,
    });
  }

  async anonymiseConsumer(consumer: SvforbConsumer): Promise<{ anonymisedAt: string; cancelledOrders: number }> {
    return this.call<{ anonymisedAt: string; cancelledOrders: number }>(
      'POST',
      '/internal/savers/consumers/anonymise',
      consumer,
      undefined,
    );
  }

  private async call<T>(method: 'POST' | 'PUT', path: string, consumer: SvforbConsumer, body: unknown): Promise<T> {
    const res = await this.http.request<T>({ method, path, body, consumer });
    return res.body;
  }
}

export type { SvforbConsumer };
