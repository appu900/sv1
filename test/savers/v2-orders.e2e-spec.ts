import { randomUUID } from 'crypto';
import * as nock from 'nock';
import * as request from 'supertest';
import { clone, fixture } from './support/fixtures';
import { bearer, createSaversTestApp, SaversTestApp } from './support/app';
import { recordFixture } from './support/record';

const SVFORB = 'http://svforb.test';
const API = '/api/v1/internal/savers';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const checkoutFx = fixture<Json>('internal/checkout.json');
const payFx = fixture<Json>('internal/payment-status.json');
const listFx = fixture<Json>('internal/orders-list.json');
const detailFx = fixture<Json>('internal/orders-detail.json');
const statusFx = fixture<Json>('internal/order-status.json');
const previewFx = fixture<Json>('internal/cancel-preview.json');
const cancelFx = fixture<Json>('internal/cancel.json');
const ackFx = fixture<Json>('internal/acknowledge-receipt.json');

const ORDER = 'cmxmj2wai000dntrfj1sk4t5c';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('V2 checkout, payment status, orders, cancel, acknowledge-receipt (e2e)', () => {
  let t: SaversTestApp;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/(localhost|127\.0\.0\.1)/);
    t = await createSaversTestApp();
    http = request(t.app.getHttpServer());
  });
  afterAll(async () => {
    await t?.close();
    nock.cleanAll();
    nock.enableNetConnect();
  });
  beforeEach(async () => {
    process.env.SAVERS_ENABLED = 'true';
    nock.cleanAll();
    await t.reset();
  });
  afterEach(() => {
    // Every mocked svforb call a test set up must have been made (and nothing else, via disableNetConnect).
    const pending = nock.pendingMocks();
    nock.cleanAll();
    expect(pending).toEqual([]);
  });

  describe('flag and auth', () => {
    it('SAVERS_ENABLED=false → every V2 route 404s like an unknown route, before auth', async () => {
      process.env.SAVERS_ENABLED = 'false';
      const { token } = await t.login();
      const calls: Array<[string, string]> = [
        ['post', '/api/savers/checkout'],
        ['post', `/api/savers/orders/${ORDER}/payment-status`],
        ['get', '/api/savers/orders?scope=ACTIVE'],
        ['get', `/api/savers/orders/${ORDER}`],
        ['get', `/api/savers/orders/${ORDER}/status`],
        ['get', `/api/savers/orders/${ORDER}/cancel-preview`],
        ['post', `/api/savers/orders/${ORDER}/cancel`],
        ['post', `/api/savers/orders/${ORDER}/acknowledge-receipt`],
      ];
      for (const [m, url] of calls) {
        const res = await http[m as 'get' | 'post'](url).set(bearer(token)).set('Idempotency-Key', randomUUID());
        expect(res.status).toBe(404);
        expect(res.body.message).toMatch(/^Cannot (GET|POST) /);
      }
    });

    it('no JWT → 401 on every V2 route (nothing reaches svforb)', async () => {
      for (const url of ['/api/savers/orders?scope=ACTIVE', `/api/savers/orders/${ORDER}/status`]) {
        await http.get(url).expect(401);
      }
      await http.post('/api/savers/checkout').set('Idempotency-Key', randomUUID()).send({}).expect(401);
      await http.post(`/api/savers/orders/${ORDER}/cancel`).set('Idempotency-Key', randomUUID()).expect(401);
    });
  });

  describe('POST /savers/checkout', () => {
    it('forwards the body, the Idempotency-Key and the consumer (first name, URI-encoded) unchanged → 201', async () => {
      const { userId, token } = await t.login({ name: '  Zoë   Rossi-Smith ' });
      const key = randomUUID();
      let seen: Json | undefined;
      nock(SVFORB)
        .post(`${API}/checkout`, (b: Json) => ((seen = b), true))
        .matchHeader('idempotency-key', key)
        .matchHeader('x-saveful-consumer', `usr_${userId}`)
        .matchHeader('x-saveful-consumer-name', encodeURIComponent('Zoë'))
        .matchHeader('x-saveful-signature', /^[0-9a-f]{64}$/)
        .reply(201, checkoutFx.response201);

      const res = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', key)
        .send(checkoutFx.request)
        .expect(201);
      expect(res.body).toEqual(checkoutFx.response201);
      expect(seen).toEqual(checkoutFx.request);
      recordFixture('checkout', 'request', checkoutFx.request);
      recordFixture('checkout', 'response201', res.body);
    });

    it('Idempotency-Key missing or not a uuid → 400 SAVERS_IDEMPOTENCY_KEY_REQUIRED, nothing sent', async () => {
      const { token } = await t.login();
      const none = await http.post('/api/savers/checkout').set(bearer(token)).send(checkoutFx.request).expect(400);
      expect(none.body).toEqual({
        statusCode: 400,
        code: 'SAVERS_IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key header (uuid) is required.',
      });
      recordFixture('checkout', 'response400KeyRequired', none.body);
      const bad = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', 'not-a-uuid')
        .send(checkoutFx.request)
        .expect(400);
      expect(bad.body.code).toBe('SAVERS_IDEMPOTENCY_KEY_REQUIRED');
    });

    it('account without a name → 403 SAVERS_ACCOUNT_INCOMPLETE, nothing sent (SPEC D13)', async () => {
      for (const name of ['', '   ']) {
        await t.reset();
        const { token } = await t.login({ name });
        const res = await http
          .post('/api/savers/checkout')
          .set(bearer(token))
          .set('Idempotency-Key', randomUUID())
          .send(checkoutFx.request)
          .expect(403);
        expect(res.body).toEqual({
          statusCode: 403,
          code: 'SAVERS_ACCOUNT_INCOMPLETE',
          message: expect.any(String),
          details: { missing: ['name'] },
        });
        if (!name) recordFixture('checkout', 'response403AccountIncomplete', res.body);
      }
    });

    it.each([
      ['response409PriceChanged', 409],
      ['response409InsufficientStock', 409],
      ['response409NotAvailable', 409],
      ['response409IdempotencyConflict', 409],
      ['response409ReservationExpired', 409],
    ])('svforb %s passes through unchanged', async (key, status) => {
      const { token } = await t.login();
      nock(SVFORB).post(`${API}/checkout`).reply(status, checkoutFx[key]);
      const res = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send(checkoutFx.request)
        .expect(status);
      expect(res.body).toEqual(checkoutFx[key]);
      recordFixture('checkout', key, res.body);
    });

    it('503 SAVERS_PAYMENT_FAILED passes through and is not retried by sv1 (the app retries with the same key)', async () => {
      const { token } = await t.login();
      const failed = { statusCode: 503, code: 'SAVERS_PAYMENT_FAILED', message: 'Payment could not be started.' };
      nock(SVFORB).post(`${API}/checkout`).once().reply(503, failed);
      const res = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send(checkoutFx.request)
        .expect(503);
      expect(res.body).toEqual(failed);
    });

    it('svforb blip (502 without code) → retried with the SAME key, one order', async () => {
      const { token } = await t.login();
      const key = randomUUID();
      nock(SVFORB).post(`${API}/checkout`).matchHeader('idempotency-key', key).reply(502, 'bad gateway');
      nock(SVFORB).post(`${API}/checkout`).matchHeader('idempotency-key', key).reply(201, checkoutFx.response201);
      const res = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', key)
        .send(checkoutFx.request)
        .expect(201);
      expect(res.body.orderId).toBe(checkoutFx.response201.orderId);
    });

    it('a double tap (same key, concurrent) is forwarded with the same key both times; svforb returns the same order', async () => {
      const { token } = await t.login();
      const key = randomUUID();
      nock(SVFORB)
        .post(`${API}/checkout`)
        .matchHeader('idempotency-key', key)
        .times(2)
        .reply(201, checkoutFx.response201);
      const send = () =>
        http.post('/api/savers/checkout').set(bearer(token)).set('Idempotency-Key', key).send(checkoutFx.request);
      const [a, b] = await Promise.all([send(), send()]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.orderId).toBe(b.body.orderId);
    });

    it.each([
      ['unknown field', { ...checkoutFx.request, discountMinor: 100 }],
      ['no lines', { ...checkoutFx.request, lines: [] }],
      [
        'same listing twice',
        {
          ...checkoutFx.request,
          lines: [
            { listingId: 'a1', quantity: 1 },
            { listingId: 'a1', quantity: 2 },
          ],
        },
      ],
      [
        '11 lines',
        { ...checkoutFx.request, lines: Array.from({ length: 11 }, (_, i) => ({ listingId: `l${i}`, quantity: 1 })) },
      ],
      ['quantity 0', { ...checkoutFx.request, lines: [{ listingId: 'a1', quantity: 0 }] }],
      ['quantity 100', { ...checkoutFx.request, lines: [{ listingId: 'a1', quantity: 100 }] }],
      ['bad siteRef', { ...checkoutFx.request, siteRef: 'site_x' }],
      ['bad fulfilmentType', { ...checkoutFx.request, fulfilmentType: 'DRONE' }],
      ['negative total', { ...checkoutFx.request, expectedTotalMinor: -1 }],
      ['termsAccepted missing', { ...checkoutFx.request, termsAccepted: undefined }],
      ['listingId with a slash', { ...checkoutFx.request, lines: [{ listingId: '../x', quantity: 1 }] }],
    ])('validation: %s → 400, nothing sent', async (_label, body) => {
      const { token } = await t.login();
      await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(400);
    });

    it('rate limited: the 11th checkout in a minute → 429 SAVERS_RATE_LIMITED', async () => {
      const { token } = await t.login();
      nock(SVFORB).post(`${API}/checkout`).times(10).reply(201, checkoutFx.response201);
      for (let i = 0; i < 10; i++) {
        await http
          .post('/api/savers/checkout')
          .set(bearer(token))
          .set('Idempotency-Key', randomUUID())
          .send(checkoutFx.request)
          .expect(201);
      }
      const res = await http
        .post('/api/savers/checkout')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send(checkoutFx.request)
        .expect(429);
      expect(res.body).toMatchObject({ statusCode: 429, code: 'SAVERS_RATE_LIMITED' });
    });
  });

  describe('POST /savers/orders/:id/payment-status', () => {
    it('forwards without a key or body and returns svforb’s answer; a repeat is fine', async () => {
      const { userId, token } = await t.login();
      const id = payFx.response200Paid.orderId as string;
      nock(SVFORB)
        .post(`${API}/orders/${id}/payment-status`)
        .matchHeader('x-saveful-consumer', `usr_${userId}`)
        .reply(200, payFx.response200Pending);
      nock(SVFORB).post(`${API}/orders/${id}/payment-status`).reply(200, payFx.response200Paid);
      const a = await http.post(`/api/savers/orders/${id}/payment-status`).set(bearer(token)).expect(200);
      expect(a.body).toEqual(payFx.response200Pending);
      const b = await http.post(`/api/savers/orders/${id}/payment-status`).set(bearer(token)).expect(200);
      expect(b.body).toEqual(payFx.response200Paid);
      recordFixture('payment-status', 'response200Paid', b.body);
    });

    it('failed payment passes through with its failureReason; not your order → 404 unchanged', async () => {
      const { token } = await t.login();
      const id = payFx.response200Failed.orderId as string;
      nock(SVFORB).post(`${API}/orders/${id}/payment-status`).reply(200, payFx.response200Failed);
      const f = await http.post(`/api/savers/orders/${id}/payment-status`).set(bearer(token)).expect(200);
      expect(f.body).toEqual(payFx.response200Failed);
      recordFixture('payment-status', 'response200Failed', f.body);
      const nf = { statusCode: 404, message: 'Order not found', error: 'Not Found' };
      nock(SVFORB).post(`${API}/orders/other/payment-status`).reply(404, nf);
      const r = await http.post('/api/savers/orders/other/payment-status').set(bearer(token)).expect(404);
      expect(r.body).toEqual(nf);
    });
  });

  describe('GET /savers/orders and /savers/orders/:id', () => {
    it('lists by scope with page params forwarded; svforb rows unchanged', async () => {
      const { userId, token } = await t.login();
      nock(SVFORB)
        .get(`${API}/orders`)
        .query({ scope: 'ACTIVE', page: '2', pageSize: '10' })
        .matchHeader('x-saveful-consumer', `usr_${userId}`)
        .reply(200, listFx.response200Active);
      const res = await http.get('/api/savers/orders?scope=ACTIVE&page=2&pageSize=10').set(bearer(token)).expect(200);
      expect(res.body).toEqual(listFx.response200Active);
      recordFixture('orders-list', 'response200Active', res.body);

      nock(SVFORB).get(`${API}/orders`).query({ scope: 'GIFTS' }).reply(200, listFx.response200GiftsReceived);
      const g = await http.get('/api/savers/orders?scope=GIFTS').set(bearer(token)).expect(200);
      expect(g.body).toEqual(listFx.response200GiftsReceived);
      recordFixture('orders-list', 'response200GiftsReceived', g.body);
    });

    it('scope missing / invalid, pageSize > 100 → 400', async () => {
      const { token } = await t.login();
      await http.get('/api/savers/orders').set(bearer(token)).expect(400);
      await http.get('/api/savers/orders?scope=ALL').set(bearer(token)).expect(400);
      await http.get('/api/savers/orders?scope=PAST&pageSize=101').set(bearer(token)).expect(400);
    });

    it('R-GFT-03: a gift recipient never sees money, even if svforb sent it (list and detail)', async () => {
      const { token } = await t.login();
      const leakyList = clone(listFx.response200GiftsReceived);
      Object.assign(leakyList.rows[0], { totalMinor: 600, currency: 'AUD' });
      nock(SVFORB).get(`${API}/orders`).query({ scope: 'GIFTS' }).reply(200, leakyList);
      const l = await http.get('/api/savers/orders?scope=GIFTS').set(bearer(token)).expect(200);
      expect(l.body.rows[0]).not.toHaveProperty('totalMinor');
      expect(l.body.rows[0]).not.toHaveProperty('currency');

      const leaky = clone(detailFx.response200GiftRecipient);
      Object.assign(leaky, {
        totalMinor: 600,
        currency: 'AUD',
        savingMinor: 1200,
        refund: { state: 'NONE', refundedMinor: 0 },
      });
      leaky.lines[0].unitPriceMinor = 600;
      nock(SVFORB).get(`${API}/orders/${ORDER}`).reply(200, leaky);
      const d = await http.get(`/api/savers/orders/${ORDER}`).set(bearer(token)).expect(200);
      expect(d.body).toEqual(detailFx.response200GiftRecipient);
      expect(JSON.stringify(d.body)).not.toMatch(/Minor/);
    });

    it('purchaser detail passes through unchanged (code, money, canCancel); nominee loses savingMinor only', async () => {
      const { token } = await t.login();
      nock(SVFORB).get(`${API}/orders/${ORDER}`).reply(200, detailFx.response200Purchaser);
      const p = await http.get(`/api/savers/orders/${ORDER}`).set(bearer(token)).expect(200);
      expect(p.body).toEqual(detailFx.response200Purchaser);
      recordFixture('orders-detail', 'response200Purchaser', p.body);

      const nominee = { ...clone(detailFx.response200Purchaser), role: 'NOMINEE', gift: null, canCancel: false };
      nock(SVFORB).get(`${API}/orders/${ORDER}`).reply(200, nominee);
      const n = await http.get(`/api/savers/orders/${ORDER}`).set(bearer(token)).expect(200);
      const { savingMinor: _s, ...expected } = nominee;
      expect(n.body).toEqual(expected);

      nock(SVFORB).get(`${API}/orders/${ORDER}`).reply(200, detailFx.response200GiftRecipient);
      const r = await http.get(`/api/savers/orders/${ORDER}`).set(bearer(token)).expect(200);
      recordFixture('orders-detail', 'response200GiftRecipient', r.body);
    });

    it('order id with path characters → 400, nothing sent', async () => {
      const { token } = await t.login();
      await http.get('/api/savers/orders/a%2F..%2Fb').set(bearer(token)).expect(400);
      await http
        .get(`/api/savers/orders/${'x'.repeat(65)}/status`)
        .set(bearer(token))
        .expect(400);
    });
  });

  describe('GET /savers/orders/:id/status (C10 polling)', () => {
    it('cached 2 s per order and user: polls inside 2 s hit svforb once; after 2 s it asks again', async () => {
      const { token } = await t.login();
      const id = statusFx.response200NotOpen.orderId as string;
      nock(SVFORB).get(`${API}/orders/${id}/status`).once().reply(200, statusFx.response200NotOpen);
      for (let i = 0; i < 3; i++) {
        const r = await http.get(`/api/savers/orders/${id}/status`).set(bearer(token)).expect(200);
        expect(r.body).toEqual(statusFx.response200NotOpen);
      }
      recordFixture('order-status', 'response200NotOpen', statusFx.response200NotOpen);
      expect(
        await t.redis
          .getClient()
          .ttl(`savers:order-status:v1:${id}:${(await t.conn.collection('users').findOne())!._id.toString()}`),
      ).toBeLessThanOrEqual(2);

      await sleep(2100);
      nock(SVFORB).get(`${API}/orders/${id}/status`).once().reply(200, statusFx.response200Collected);
      const after = await http.get(`/api/savers/orders/${id}/status`).set(bearer(token)).expect(200);
      expect(after.body).toEqual(statusFx.response200Collected);
    });

    it('per user: another user polling the same order gets their own answer', async () => {
      const a = await t.login();
      const b = await t.login({ name: 'Alex Lee' });
      const id = statusFx.response200NotOpen.orderId as string;
      const bView = { ...statusFx.response200NotOpen, canSwipeNow: true };
      nock(SVFORB)
        .get(`${API}/orders/${id}/status`)
        .matchHeader('x-saveful-consumer', `usr_${a.userId}`)
        .reply(200, statusFx.response200NotOpen);
      nock(SVFORB)
        .get(`${API}/orders/${id}/status`)
        .matchHeader('x-saveful-consumer', `usr_${b.userId}`)
        .reply(200, bView);
      expect((await http.get(`/api/savers/orders/${id}/status`).set(bearer(a.token))).body.canSwipeNow).toBe(false);
      expect((await http.get(`/api/savers/orders/${id}/status`).set(bearer(b.token))).body.canSwipeNow).toBe(true);
      expect((await http.get(`/api/savers/orders/${id}/status`).set(bearer(a.token))).body.canSwipeNow).toBe(false);
    });

    it('the user’s own cancel drops the cached status at once', async () => {
      const { token } = await t.login();
      const id = statusFx.response200NotOpen.orderId as string;
      nock(SVFORB).get(`${API}/orders/${id}/status`).reply(200, statusFx.response200NotOpen);
      await http.get(`/api/savers/orders/${id}/status`).set(bearer(token)).expect(200);
      nock(SVFORB)
        .post(`${API}/orders/${id}/cancel`)
        .reply(200, { ...cancelFx.response200, orderId: id });
      await http
        .post(`/api/savers/orders/${id}/cancel`)
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(200);
      const cancelled = { ...statusFx.response200NotOpen, status: 'CANCELLED_BY_CONSUMER' };
      nock(SVFORB).get(`${API}/orders/${id}/status`).reply(200, cancelled);
      const r = await http.get(`/api/savers/orders/${id}/status`).set(bearer(token)).expect(200);
      expect(r.body.status).toBe('CANCELLED_BY_CONSUMER');
    });

    it('errors are not cached: a 404 is asked again next poll', async () => {
      const { token } = await t.login();
      const nf = { statusCode: 404, message: 'Order not found', error: 'Not Found' };
      nock(SVFORB).get(`${API}/orders/${ORDER}/status`).times(2).reply(404, nf);
      await http.get(`/api/savers/orders/${ORDER}/status`).set(bearer(token)).expect(404);
      await http.get(`/api/savers/orders/${ORDER}/status`).set(bearer(token)).expect(404);
    });
  });

  describe('cancel-preview, cancel (R-ORD-20/21)', () => {
    it('preview passes through', async () => {
      const { token } = await t.login();
      const id = previewFx.response200.orderId as string;
      nock(SVFORB).get(`${API}/orders/${id}/cancel-preview`).reply(200, previewFx.response200);
      const r = await http.get(`/api/savers/orders/${id}/cancel-preview`).set(bearer(token)).expect(200);
      expect(r.body).toEqual(previewFx.response200);
      recordFixture('cancel-preview', 'response200', r.body);
    });

    it('cancel forwards key + reason; SAVERS_CANCEL_TOO_LATE and SAVERS_ALREADY_COLLECTED pass through', async () => {
      const { token } = await t.login();
      const id = cancelFx.response200.orderId as string;
      const key = randomUUID();
      nock(SVFORB)
        .post(`${API}/orders/${id}/cancel`, { reason: 'Plans changed' })
        .matchHeader('idempotency-key', key)
        .reply(200, cancelFx.response200);
      const ok = await http
        .post(`/api/savers/orders/${id}/cancel`)
        .set(bearer(token))
        .set('Idempotency-Key', key)
        .send({ reason: 'Plans changed' })
        .expect(200);
      expect(ok.body).toEqual(cancelFx.response200);
      recordFixture('cancel', 'request', { reason: 'Plans changed' });
      recordFixture('cancel', 'response200', ok.body);

      for (const k of ['response409TooLate', 'response409AlreadyCollected']) {
        nock(SVFORB).post(`${API}/orders/${id}/cancel`, {}).reply(409, cancelFx[k]);
        const r = await http
          .post(`/api/savers/orders/${id}/cancel`)
          .set(bearer(token))
          .set('Idempotency-Key', randomUUID())
          .send({})
          .expect(409);
        expect(r.body).toEqual(cancelFx[k]);
        recordFixture('cancel', k, r.body);
      }
    });

    it('cancel without a key → 400; reason over 500 chars or unknown field → 400', async () => {
      const { token } = await t.login();
      const r = await http.post(`/api/savers/orders/${ORDER}/cancel`).set(bearer(token)).send({}).expect(400);
      expect(r.body.code).toBe('SAVERS_IDEMPOTENCY_KEY_REQUIRED');
      await http
        .post(`/api/savers/orders/${ORDER}/cancel`)
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send({ reason: 'x'.repeat(501) })
        .expect(400);
      await http
        .post(`/api/savers/orders/${ORDER}/cancel`)
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send({ refundMinor: 1 })
        .expect(400);
    });
  });

  describe('POST /savers/orders/:id/acknowledge-receipt', () => {
    it('forwards the key; 200 passes through; SAVERS_* errors pass through unchanged', async () => {
      const { userId, token } = await t.login();
      const key = randomUUID();
      nock(SVFORB)
        .post(`${API}/orders/${ORDER}/acknowledge-receipt`)
        .matchHeader('idempotency-key', key)
        .matchHeader('x-saveful-consumer', `usr_${userId}`)
        .reply(200, ackFx.response200);
      const ok = await http
        .post(`/api/savers/orders/${ORDER}/acknowledge-receipt`)
        .set(bearer(token))
        .set('Idempotency-Key', key)
        .expect(200);
      expect(ok.body).toEqual(ackFx.response200);
      recordFixture('acknowledge-receipt', 'response200', ok.body);

      const notRequired = {
        statusCode: 409,
        code: 'SAVERS_RECEIPT_ACK_NOT_REQUIRED',
        message: 'Nothing to acknowledge for this order.',
        details: { status: 'COLLECTED', redemptionMethod: 'CONSUMER_SWIPE' },
      };
      const notCollector = {
        statusCode: 403,
        code: 'SAVERS_NOT_AUTHORISED_COLLECTOR',
        message: 'You are not the food recipient for this order.',
      };
      for (const [status, body] of [
        [409, notRequired],
        [403, notCollector],
      ] as const) {
        nock(SVFORB).post(`${API}/orders/${ORDER}/acknowledge-receipt`).reply(status, body);
        const r = await http
          .post(`/api/savers/orders/${ORDER}/acknowledge-receipt`)
          .set(bearer(token))
          .set('Idempotency-Key', randomUUID())
          .expect(status);
        expect(r.body).toEqual(body);
      }
    });

    it('without a key → 400 SAVERS_IDEMPOTENCY_KEY_REQUIRED, nothing sent', async () => {
      const { token } = await t.login();
      const r = await http.post(`/api/savers/orders/${ORDER}/acknowledge-receipt`).set(bearer(token)).expect(400);
      expect(r.body.code).toBe('SAVERS_IDEMPOTENCY_KEY_REQUIRED');
    });
  });

  it('svforb down → 503 SAVERS_UPSTREAM_UNAVAILABLE on reads', async () => {
    const { token } = await t.login();
    nock(SVFORB).get(`${API}/orders`).query(true).times(3).replyWithError('ECONNREFUSED');
    const r = await http.get('/api/savers/orders?scope=ACTIVE').set(bearer(token)).expect(503);
    expect(r.body.code).toBe('SAVERS_UPSTREAM_UNAVAILABLE');
  });
});
