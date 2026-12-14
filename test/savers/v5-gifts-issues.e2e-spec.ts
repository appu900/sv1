import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import * as nock from 'nock';
import * as request from 'supertest';
import { SAVERS_EVENTS_QUEUE } from '../../src/modules/savers/events/events.constants';
import { clone, fixture } from './support/fixtures';
import { bearer, createSaversTestApp, SaversTestApp } from './support/app';
import { envelope, signBatch, waitFor } from './support/events';
import { recordFixture } from './support/record';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Env = { eventId?: string; type: string; occurredAt?: string; version?: number; data: Json };

const SVFORB = 'http://svforb.test';
const API = '/api/v1/internal/savers';
const PATH = '/api/internal/savers/events';
const first = (f: string): Env => {
  const fx = fixture<Json>(`events/${f}.json`);
  return (fx.events ? fx.events[0] : fx) as Env;
};
const GIFT_UPDATED = first('savers.gift.updated');
const GIFT_REMINDER = first('savers.gift.reminder_due');
const ISSUE_UPDATED = first('savers.issue.updated');

const createFx = fixture<Json>('internal/invites-create.json');
const revokeFx = fixture<Json>('internal/invites-revoke.json');
const resolveFx = fixture<Json>('internal/invites-resolve.json');
const acceptFx = fixture<Json>('internal/invites-accept.json');
const declineFx = fixture<Json>('internal/invites-decline.json');
const issueFx = fixture<Json>('internal/issues-create.json');
const presignFx = fixture<Json>('internal/uploads-presign.json');
const ratingFx = fixture<Json>('internal/rating.json');
const cardsFx = fixture<Json>('internal/payment-methods.json');

const BUYER = '665f1c2ab3d4e5f6a7b8c9d0';
const FRIEND = '665f1c2ab3d4e5f6a7b8c9d1';
const ref = (id: string) => `usr_${id}`;
const ORDER = 'cmxmj2rz30001ntrfnkbrfdte';
const INVITE = 'cmxmj2s000003ntrf7ebob71l';
const LINE = 'cmxmj2wjq000ontrfi697vh73';
const TOKEN = createFx.response201.url.split('/').pop() as string;

describe('V5 gifts & nominees, issues, ratings, saved cards, gift/issue pushes (e2e)', () => {
  let t: SaversTestApp;
  let http: ReturnType<typeof request>;
  let queue: Queue;
  let buyer: { userId: string; token: string };
  let friend: { userId: string; token: string };

  const send = (events: unknown[]) => {
    const raw = JSON.stringify({ events });
    return http.post(PATH).set(signBatch(raw)).send(raw).expect(200);
  };
  const handled = (eventId: string) =>
    waitFor(async () => {
      const r = await t.conn.collection('savers_event_receipts').findOne({ eventId });
      return r && r.status !== 'PENDING' ? r : null;
    });
  const deliver = async (...events: Array<{ eventId: string }>) => {
    await send(events);
    const out: Json[] = [];
    for (const e of events) out.push(await handled(e.eventId));
    return out;
  };
  /** What sv1 already knows about the order from svforb's paid event. */
  const knownOrder = (orderId: string, extra: Json = {}) =>
    t.conn.collection('savers_order_states').insertOne({
      orderId,
      state: 'PAID',
      siteName: 'South Yarra',
      currency: 'AUD',
      createdAt: new Date(),
      ...extra,
    });

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/(localhost|127\.0\.0\.1)/);
    t = await createSaversTestApp();
    http = request(t.app.getHttpServer());
    queue = t.app.get<Queue>(getQueueToken(SAVERS_EVENTS_QUEUE));
  });
  afterAll(async () => {
    await t?.close();
    nock.cleanAll();
    nock.enableNetConnect();
  });
  beforeEach(async () => {
    process.env.SAVERS_ENABLED = 'true';
    nock.cleanAll();
    await queue.obliterate({ force: true }).catch(() => undefined);
    await t.reset();
    buyer = await t.login({ id: BUYER, name: 'Sam Ng' });
    friend = await t.login({ id: FRIEND, name: 'Alex Lee' });
  });
  afterEach(() => {
    const pending = nock.pendingMocks();
    nock.cleanAll();
    expect(pending).toEqual([]);
  });

  describe('flag and auth', () => {
    const routes: Array<[string, string]> = [
      ['post', `/api/savers/orders/${ORDER}/invites`],
      ['post', `/api/savers/invites/${INVITE}/revoke`],
      ['get', `/api/savers/invites/resolve?token=${TOKEN}`],
      ['post', '/api/savers/invites/accept'],
      ['post', '/api/savers/invites/decline'],
      ['post', `/api/savers/orders/${ORDER}/issues`],
      ['post', '/api/savers/uploads/presign'],
      ['put', `/api/savers/order-lines/${LINE}/rating`],
      ['get', '/api/savers/payment-methods'],
      ['delete', '/api/savers/payment-methods/pm_1'],
    ];

    it('SAVERS_ENABLED=false → every V5 route 404s like an unknown route', async () => {
      process.env.SAVERS_ENABLED = 'false';
      for (const [m, url] of routes) {
        const res = await http[m as 'get'](url).set(bearer(buyer.token)).send({});
        expect(res.status).toBe(404);
        expect(res.body.message).toMatch(/^Cannot (GET|POST|PUT|DELETE) /);
      }
    });

    it('no JWT → 401 on every V5 route (nothing reaches svforb)', async () => {
      for (const [m, url] of routes) {
        const res = await http[m as 'get'](url).send({});
        expect(res.status).toBe(401);
      }
    });
  });

  describe('invites (C.6)', () => {
    it('GIFT: forwards kind/name/message and who is asking; adds share text with the shop; clears cached status', async () => {
      await knownOrder(ORDER);
      const statusKey = `savers:order-status:v1:${ORDER}:${buyer.userId}`;
      await t.redis
        .getClient()
        .multi()
        .set(statusKey, '{}', 'EX', 60)
        .sadd(`savers:order-status:v1:keys:${ORDER}`, statusKey)
        .exec();
      let seen: Json | undefined;
      nock(SVFORB)
        .post(`${API}/orders/${ORDER}/invites`, (b: Json) => ((seen = b), true))
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .matchHeader('x-saveful-consumer-name', 'Sam')
        .matchHeader('x-saveful-signature', /^[0-9a-f]{64}$/)
        .reply(201, createFx.response201);
      const res = await http
        .post(`/api/savers/orders/${ORDER}/invites`)
        .set(bearer(buyer.token))
        .send({ kind: 'GIFT', recipientName: '  Alex ', message: 'Enjoy the pastries!' })
        .expect(201);
      expect(seen).toEqual(createFx.request);
      expect(res.body).toEqual({
        ...createFx.response201,
        shareText: `Hi Alex! I've sent you some food from South Yarra with Saveful. It's already paid for: claim it here ${createFx.response201.url}`,
      });
      expect(await t.redis.getClient().exists(statusKey)).toBe(0);
      recordFixture('invites-create', 'request', createFx.request);
      recordFixture('invites-create', 'response201', res.body);
    });

    it('NOMINEE: no name or message needed; share text without a shop when sv1 has not seen the order', async () => {
      let seen: Json | undefined;
      nock(SVFORB)
        .post(`${API}/orders/${ORDER}/invites`, (b: Json) => ((seen = b), true))
        .reply(201, createFx.response201Nominee);
      const res = await http
        .post(`/api/savers/orders/${ORDER}/invites`)
        .set(bearer(buyer.token))
        .send({ kind: 'NOMINEE' })
        .expect(201);
      expect(seen).toEqual({ kind: 'NOMINEE' });
      expect(res.body.shareText).toBe(
        `Could you collect my Saveful order? Open this link to get the collection details: ${createFx.response201Nominee.url}`,
      );
      recordFixture('invites-create', 'response201Nominee', res.body);
    });

    it('validation: GIFT without a name, too-long message, unknown kind or extra field → 400, nothing sent', async () => {
      const bad = [
        { kind: 'GIFT' },
        { kind: 'GIFT', recipientName: '   ' },
        { kind: 'GIFT', recipientName: 'A'.repeat(81) },
        { kind: 'NOMINEE', message: 'x'.repeat(151) },
        { kind: 'DELIVERY' },
        { kind: 'NOMINEE', priceMinor: 0 },
      ];
      for (const body of bad) {
        await http.post(`/api/savers/orders/${ORDER}/invites`).set(bearer(buyer.token)).send(body).expect(400);
      }
    });

    it('svforb state errors pass through unchanged; a failed create is sent once (no retry without a key)', async () => {
      nock(SVFORB).post(`${API}/orders/${ORDER}/invites`).reply(409, createFx.response409AlreadyCollected);
      const r = await http
        .post(`/api/savers/orders/${ORDER}/invites`)
        .set(bearer(buyer.token))
        .send({ kind: 'NOMINEE' })
        .expect(409);
      expect(r.body).toEqual(createFx.response409AlreadyCollected);

      let calls = 0;
      nock(SVFORB)
        .post(`${API}/orders/${ORDER}/invites`)
        .times(3)
        .reply(() => (calls++, [502, 'bad gateway']));
      const down = await http
        .post(`/api/savers/orders/${ORDER}/invites`)
        .set(bearer(buyer.token))
        .send({ kind: 'NOMINEE' })
        .expect(503);
      expect(down.body.code).toBe('SAVERS_UPSTREAM_UNAVAILABLE');
      expect(calls).toBe(1);
      nock.cleanAll();
    });

    it('revoke passes through', async () => {
      nock(SVFORB)
        .post(`${API}/invites/${INVITE}/revoke`)
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, revokeFx.response200);
      const res = await http.post(`/api/savers/invites/${INVITE}/revoke`).set(bearer(buyer.token)).expect(200);
      expect(res.body).toEqual(revokeFx.response200);
      recordFixture('invites-revoke', 'response200', res.body);
    });

    it('resolve: the token goes to svforb in the query; the landing never carries money, whatever svforb adds', async () => {
      const leaky = clone(resolveFx.response200);
      leaky.totalMinor = 1200;
      leaky.priceMinor = 600;
      leaky.currency = 'AUD';
      leaky.site.priceMinor = 1;
      leaky.lines[0].unitPriceMinor = 600;
      leaky.lines[0].referencePriceMinor = 1800;
      nock(SVFORB)
        .get(`${API}/invites/resolve`)
        .query({ token: TOKEN })
        .matchHeader('x-saveful-consumer', ref(FRIEND))
        .reply(200, leaky);
      const res = await http
        .get('/api/savers/invites/resolve')
        .query({ token: TOKEN })
        .set(bearer(friend.token))
        .expect(200);
      expect(res.body).toEqual(resolveFx.response200);
      expect(JSON.stringify(res.body)).not.toMatch(/Minor|currency|price/i);
      recordFixture('invites-resolve', 'response200', res.body);

      nock(SVFORB).get(`${API}/invites/resolve`).query(true).reply(200, resolveFx.response200Nominee);
      const nominee = await http.get('/api/savers/invites/resolve').query({ token: TOKEN }).set(bearer(friend.token));
      expect(nominee.body).toEqual(resolveFx.response200Nominee);
      recordFixture('invites-resolve', 'response200Nominee', nominee.body);
    });

    it('resolve / accept / decline link errors pass through (404, 409, 410); a malformed token → 400 unsent', async () => {
      nock(SVFORB).get(`${API}/invites/resolve`).query(true).reply(404, resolveFx.response404Invalid);
      const invalid = await http.get('/api/savers/invites/resolve').query({ token: TOKEN }).set(bearer(friend.token));
      expect(invalid.status).toBe(404);
      expect(invalid.body).toEqual(resolveFx.response404Invalid);
      recordFixture('invites-resolve', 'response404Invalid', invalid.body);

      nock(SVFORB).get(`${API}/invites/resolve`).query(true).reply(409, resolveFx.response409AlreadyClaimed);
      const claimed = await http.get('/api/savers/invites/resolve').query({ token: TOKEN }).set(bearer(friend.token));
      expect(claimed.status).toBe(409);
      expect(claimed.body).toEqual(resolveFx.response409AlreadyClaimed);
      recordFixture('invites-resolve', 'response409AlreadyClaimed', claimed.body);

      nock(SVFORB).post(`${API}/invites/accept`).reply(410, acceptFx.response410Expired);
      const expired = await http.post('/api/savers/invites/accept').set(bearer(friend.token)).send({ token: TOKEN });
      expect(expired.status).toBe(410);
      expect(expired.body).toEqual(acceptFx.response410Expired);
      recordFixture('invites-accept', 'response410Expired', expired.body);

      for (const token of ['short', 'has spaces in it padded', 'x'.repeat(200)]) {
        await http.get('/api/savers/invites/resolve').query({ token }).set(bearer(friend.token)).expect(400);
        await http.post('/api/savers/invites/accept').set(bearer(friend.token)).send({ token }).expect(400);
      }
      await http.get('/api/savers/invites/resolve').set(bearer(friend.token)).expect(400);
    });

    it('accept: body { token } with the recipient’s first name; only { orderId, role } comes back', async () => {
      let seen: Json | undefined;
      nock(SVFORB)
        .post(`${API}/invites/accept`, (b: Json) => ((seen = b), true))
        .matchHeader('x-saveful-consumer', ref(FRIEND))
        .matchHeader('x-saveful-consumer-name', 'Alex')
        .reply(200, { ...acceptFx.response200, totalMinor: 1200 });
      const res = await http
        .post('/api/savers/invites/accept')
        .set(bearer(friend.token))
        .send({ token: TOKEN })
        .expect(200);
      expect(seen).toEqual({ token: TOKEN });
      expect(res.body).toEqual(acceptFx.response200);
      recordFixture('invites-accept', 'response200', res.body);
    });

    it('decline passes through', async () => {
      nock(SVFORB)
        .post(`${API}/invites/decline`, { token: TOKEN })
        .matchHeader('x-saveful-consumer', ref(FRIEND))
        .reply(200, declineFx.response200);
      const res = await http
        .post('/api/savers/invites/decline')
        .set(bearer(friend.token))
        .send({ token: TOKEN })
        .expect(200);
      expect(res.body).toEqual(declineFx.response200);
      recordFixture('invites-decline', 'response200', res.body);
    });
  });

  describe('problem reports, photos, ratings', () => {
    const ISSUE_ORDER = issueFx.response200.orderId as string;

    it('report: forwards reason, trimmed details and photo ids → 200 (clears cached status)', async () => {
      const body = {
        reason: 'MISSING_ITEMS',
        details: ' The bag had no bread. ',
        photoUploadIds: [presignFx.response200.uploadId],
      };
      let seen: Json | undefined;
      nock(SVFORB)
        .post(`${API}/orders/${ISSUE_ORDER}/issues`, (b: Json) => ((seen = b), true))
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, issueFx.response200);
      const res = await http
        .post(`/api/savers/orders/${ISSUE_ORDER}/issues`)
        .set(bearer(buyer.token))
        .send(body)
        .expect(200);
      expect(seen).toEqual({ ...body, details: 'The bag had no bread.' });
      expect(res.body).toEqual(issueFx.response200);
      recordFixture('issues-create', 'request', { ...body, details: 'The bag had no bread.' });
      recordFixture('issues-create', 'response200', res.body);
    });

    it('report validation → 400, nothing sent; svforb 404 / 409 pass through', async () => {
      const bad = [
        { reason: 'RUDE_STAFF', details: 'x' },
        { reason: 'OTHER', details: '   ' },
        { reason: 'OTHER', details: 'x'.repeat(1001) },
        { reason: 'OTHER', details: 'x', photoUploadIds: ['a', 'b', 'c', 'd'] },
        { reason: 'OTHER', details: 'x', photoUploadIds: ['a', 'a'] },
        { reason: 'OTHER', details: 'x', photoUploadIds: ['../../etc?x=1'] },
      ];
      for (const body of bad) {
        await http.post(`/api/savers/orders/${ISSUE_ORDER}/issues`).set(bearer(buyer.token)).send(body).expect(400);
      }
      const closed = {
        statusCode: 409,
        code: 'SAVERS_ISSUE_WINDOW_CLOSED',
        message: 'x',
        details: { closedAt: '2026-12-01T06:00:00.000Z' },
      };
      nock(SVFORB).post(`${API}/orders/${ISSUE_ORDER}/issues`).reply(409, closed);
      const r = await http
        .post(`/api/savers/orders/${ISSUE_ORDER}/issues`)
        .set(bearer(buyer.token))
        .send({ reason: 'OTHER', details: 'late' });
      expect(r.status).toBe(409);
      expect(r.body).toEqual(closed);
    });

    it('presign: only photo types; forwards contentType → { uploadId, uploadUrl }', async () => {
      await http
        .post('/api/savers/uploads/presign')
        .set(bearer(buyer.token))
        .send({ contentType: 'image/gif' })
        .expect(400);
      nock(SVFORB)
        .post(`${API}/uploads/presign`, { contentType: 'image/jpeg' })
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, presignFx.response200);
      const res = await http
        .post('/api/savers/uploads/presign')
        .set(bearer(buyer.token))
        .send({ contentType: 'image/jpeg' })
        .expect(200);
      expect(res.body).toEqual(presignFx.response200);
      recordFixture('uploads-presign', 'response200', res.body);
    });

    it('presign is rate-limited (10/min/user)', async () => {
      nock(SVFORB).post(`${API}/uploads/presign`).times(10).reply(200, presignFx.response200);
      for (let i = 0; i < 10; i++) {
        await http
          .post('/api/savers/uploads/presign')
          .set(bearer(buyer.token))
          .send({ contentType: 'image/png' })
          .expect(200);
      }
      const r = await http
        .post('/api/savers/uploads/presign')
        .set(bearer(buyer.token))
        .send({ contentType: 'image/png' })
        .expect(429);
      expect(r.body.code).toBe('SAVERS_RATE_LIMITED');
    });

    it('rating: PUT { score } → 200; 403 passes through; bad score → 400 unsent; sent once on failure', async () => {
      nock(SVFORB)
        .put(`${API}/order-lines/${LINE}/rating`, ratingFx.request)
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, ratingFx.response200);
      const ok = await http
        .put(`/api/savers/order-lines/${LINE}/rating`)
        .set(bearer(buyer.token))
        .send(ratingFx.request)
        .expect(200);
      expect(ok.body).toEqual(ratingFx.response200);
      recordFixture('rating', 'request', ratingFx.request);
      recordFixture('rating', 'response200', ok.body);

      nock(SVFORB).put(`${API}/order-lines/${LINE}/rating`).reply(403, ratingFx.response403NotAllowed);
      const no = await http.put(`/api/savers/order-lines/${LINE}/rating`).set(bearer(buyer.token)).send({ score: 5 });
      expect(no.status).toBe(403);
      expect(no.body).toEqual(ratingFx.response403NotAllowed);
      recordFixture('rating', 'response403NotAllowed', no.body);

      for (const score of [0, 6, 2.5, '4']) {
        await http.put(`/api/savers/order-lines/${LINE}/rating`).set(bearer(buyer.token)).send({ score }).expect(400);
      }

      let calls = 0;
      nock(SVFORB)
        .put(`${API}/order-lines/${LINE}/rating`)
        .times(3)
        .reply(() => (calls++, [500, 'oops']));
      await http.put(`/api/savers/order-lines/${LINE}/rating`).set(bearer(buyer.token)).send({ score: 3 }).expect(503);
      expect(calls).toBe(1);
      nock.cleanAll();
    });
  });

  describe('saved cards', () => {
    it('list: one page in the standard shape, display fields only', async () => {
      nock(SVFORB)
        .get(`${API}/payment-methods`)
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, [{ ...cardsFx.response200[0], fingerprint: 'fp_secret', customer: 'cus_1' }]);
      const res = await http.get('/api/savers/payment-methods').set(bearer(buyer.token)).expect(200);
      expect(res.body).toEqual({
        rows: cardsFx.response200,
        pagination: { page: 1, pageSize: 1, total: 1, totalPages: 1 },
      });
      recordFixture('payment-methods', 'response200', res.body);

      nock(SVFORB).get(`${API}/payment-methods`).reply(200, []);
      const none = await http.get('/api/savers/payment-methods').set(bearer(buyer.token)).expect(200);
      expect(none.body).toEqual({ rows: [], pagination: { page: 1, pageSize: 1, total: 0, totalPages: 0 } });
    });

    it('delete → 204; not the caller’s card → 404 passes through; bad id → 400', async () => {
      nock(SVFORB)
        .delete(`${API}/payment-methods/pm_fake_mine`)
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(204);
      await http.delete('/api/savers/payment-methods/pm_fake_mine').set(bearer(buyer.token)).expect(204);
      const nf = { statusCode: 404, message: 'Not Found' };
      nock(SVFORB).delete(`${API}/payment-methods/pm_other`).reply(404, nf);
      const r = await http.delete('/api/savers/payment-methods/pm_other').set(bearer(buyer.token)).expect(404);
      expect(r.body).toEqual(nf);
      await http.delete('/api/savers/payment-methods/pm%2F..%2Fx').set(bearer(buyer.token)).expect(400);
    });
  });

  describe('gift pushes (savers.gift.updated / reminder_due)', () => {
    const gift = (state: string, data: Json = {}) => envelope(GIFT_UPDATED, { state, ...data });

    it('ACCEPTED → purchaser told who claimed it; redelivery of the same event → still one push', async () => {
      await knownOrder(ORDER);
      const e = gift('ACCEPTED');
      await deliver(e);
      await send([e]);
      await deliver(gift('SOMETHING_NEW'));
      expect(t.fakes.push.sent).toEqual([
        {
          userId: BUYER,
          title: 'Your gift was claimed',
          body: "Alex claimed the food you sent from South Yarra. We'll let you know when it's collected.",
          data: { type: 'savers_gift_accepted', orderId: ORDER },
          deepLink: `saveful://savers/orders/${ORDER}`,
        },
      ]);
    });

    it('DECLINED twice (gift re-sent and declined again) → two pushes; EXPIRED → one push', async () => {
      await deliver(gift('DECLINED'), gift('DECLINED'));
      await deliver(gift('EXPIRED', { recipientRef: undefined }));
      expect(t.fakes.push.sent.map((p) => [p.title, p.body, p.data.type])).toEqual([
        [
          'Your gift was declined',
          "Alex can't collect the food you sent. Send it to someone else or collect it yourself.",
          'savers_gift_declined',
        ],
        [
          'Your gift was declined',
          "Alex can't collect the food you sent. Send it to someone else or collect it yourself.",
          'savers_gift_declined',
        ],
        [
          "Your gift wasn't claimed",
          "The food you sent wasn't claimed before collection closed.",
          'savers_gift_expired',
        ],
      ]);
    });

    it('out of order: accepted after the order was collected, expired after a cancel → no push (SKIPPED)', async () => {
      await knownOrder(ORDER, { state: 'COLLECTED' });
      await knownOrder('ord_cx', { state: 'CANCELLED' });
      const [a, b] = await deliver(gift('ACCEPTED'), gift('EXPIRED', { orderId: 'ord_cx' }));
      expect([a.status, b.status]).toEqual(['SKIPPED', 'SKIPPED']);
      expect(t.fakes.push.sent).toEqual([]);
    });

    it('unknown purchaser → SKIPPED, no push', async () => {
      const [r] = await deliver(gift('ACCEPTED', { purchaserRef: ref('0123456789abcdef01234567') }));
      expect(r.status).toBe('SKIPPED');
      expect(t.fakes.push.sent).toEqual([]);
    });

    it('reminder_due → one push per order (even if sent twice); none once the order ended', async () => {
      await knownOrder(GIFT_REMINDER.data.orderId);
      await deliver(envelope(GIFT_REMINDER), envelope(GIFT_REMINDER));
      expect(t.fakes.push.sent).toEqual([
        {
          userId: BUYER,
          title: "Your gift hasn't been claimed yet",
          body: 'Collection at South Yarra opens in an hour. Remind them, send it to someone else, or collect it yourself.',
          data: { type: 'savers_gift_reminder', orderId: GIFT_REMINDER.data.orderId },
          deepLink: `saveful://savers/orders/${GIFT_REMINDER.data.orderId}`,
        },
      ]);
      await knownOrder('ord_done', { state: 'NO_SHOW' });
      const [r] = await deliver(envelope(GIFT_REMINDER, { orderId: 'ord_done' }));
      expect(r.status).toBe('SKIPPED');
      expect(t.fakes.push.sent).toHaveLength(1);
    });
  });

  describe('problem report outcome push (savers.issue.updated)', () => {
    const issue = (data: Json = {}) => envelope(ISSUE_UPDATED, data);
    const ORD = ISSUE_UPDATED.data.orderId as string;

    it('only RESOLVED is pushed, once per issue; other statuses are processed silently', async () => {
      await knownOrder(ORD);
      const [open] = await deliver(issue({ status: 'AWAITING_ADMIN' }), issue({ status: 'AWAITING_BUSINESS' }));
      expect(open.status).toBe('PROCESSED');
      expect(t.fakes.push.sent).toEqual([]);

      await deliver(issue({ status: 'RESOLVED', resolution: 'REFUND', refundMinor: 400 }));
      await deliver(issue({ status: 'RESOLVED', resolution: 'REFUND', refundMinor: 400 }));
      expect(t.fakes.push.sent).toEqual([
        {
          userId: BUYER,
          title: 'Problem report outcome',
          body: "We've looked into the problem you reported with your order from South Yarra. $4.00 is being refunded to your card.",
          data: { type: 'savers_issue_resolved', orderId: ORD, issueId: ISSUE_UPDATED.data.issueId },
          deepLink: `saveful://savers/orders/${ORD}`,
        },
      ]);
    });

    it('NO_REFUND, or a refund on an order sv1 never saw (currency unknown) → no amount in the push', async () => {
      await deliver(
        issue({ issueId: 'iss_a', status: 'RESOLVED', resolution: 'NO_REFUND' }),
        issue({ issueId: 'iss_b', status: 'RESOLVED', resolution: 'REFUND', refundMinor: 400 }),
      );
      expect(t.fakes.push.sent.map((p) => p.body)).toEqual([
        "We've looked into the problem you reported with your order. Tap to see what we found.",
        "We've looked into the problem you reported with your order. Tap to see what we found.",
      ]);
    });

    it('unknown purchaser or missing ids → SKIPPED', async () => {
      const [a, b] = await deliver(
        issue({ status: 'RESOLVED', purchaserRef: 'nope' }),
        issue({ status: 'RESOLVED', issueId: null }),
      );
      expect([a.status, b.status]).toEqual(['SKIPPED', 'SKIPPED']);
      expect(t.fakes.push.sent).toEqual([]);
    });
  });
});
