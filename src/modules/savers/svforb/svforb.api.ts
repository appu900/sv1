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
}

export type { SvforbConsumer };
