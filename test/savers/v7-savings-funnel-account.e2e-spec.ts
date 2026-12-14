import { getQueueToken } from '@nestjs/bullmq';
import { getModelToken } from '@nestjs/mongoose';
import { Job, Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { Model, Types } from 'mongoose';
import * as nock from 'nock';
import * as request from 'supertest';
import { SaversFunnelEvent } from '../../src/database/schemas/savers-funnel-event.schema';
import { SaversAccountDeletionService } from '../../src/modules/savers/account/account-deletion.service';
import { anonymiseJobId, SAVERS_ACCOUNT_QUEUE } from '../../src/modules/savers/account/account.constants';
import { SaversAccountProcessor } from '../../src/modules/savers/account/account.processor';
import { SAVERS_ACCOUNT_DELETION } from '../../src/modules/savers/common/account-deletion.port';
import { SAVERS_EVENTS_QUEUE } from '../../src/modules/savers/events/events.constants';
import { FunnelRollupService } from '../../src/modules/savers/funnel/funnel-rollup.service';
import { FunnelService } from '../../src/modules/savers/funnel/funnel.service';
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
const COLLECTED = first('savers.order.collected');
const REFUNDED = first('savers.order.refunded');
const PAID = first('savers.order.paid');
const discoverFx = fixture<Json>('internal/discover.json');
const listingFx = fixture<Json>('internal/listing.json');
const checkoutFx = fixture<Json>('internal/checkout.json');
const anonymiseFx = fixture<Json>('internal/anonymise.json');

const BUYER = '665f1c2ab3d4e5f6a7b8c9d0';
const FRIEND = '665f1c2ab3d4e5f6a7b8c9d1';
const ref = (id: string) => `usr_${id}`;
const DAY = 24 * 3600 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

/** Retail 3200, paid 1200, saved 2000; 1 bag + 2 items. */
const lines = [
  {
    ...COLLECTED.data.lines[0],
    lineId: 'l_bag',
    name: 'Bakery Bag',
    kind: 'BAG',
    quantity: 1,
    unitPriceMinor: 600,
    referencePriceMinor: 1800,
  },
  {
    ...COLLECTED.data.lines[0],
    lineId: 'l_item',
    name: 'Croissant',
    kind: 'ITEM',
    quantity: 2,
    unitPriceMinor: 300,
    referencePriceMinor: 700,
  },
];
const collected = (orderId: string, collectedAt: string, data: Json = {}) =>
  envelope(COLLECTED, {
    orderId,
    lines,
    totalMinor: 1200,
    savingMinor: 2000,
    currency: 'AUD',
    purchaserRef: ref(BUYER),
    foodRecipientRef: ref(BUYER),
    collectorRef: ref(BUYER),
    collectedAt,
    ...data,
  });
const refunded = (orderId: string, total: number, partial: boolean) =>
  envelope(REFUNDED, { orderId, purchaserRef: ref(BUYER), refundMinor: total, totalRefundedMinor: total, partial });

describe('V7 My Savings, funnel analytics, account deletion (e2e)', () => {
  let t: SaversTestApp;
  let http: ReturnType<typeof request>;
  let eventsQueue: Queue;
  let accountQueue: Queue;
  let buyer: { userId: string; token: string };
  let friend: { userId: string; token: string };

  const send = (events: unknown[]) => {
    const raw = JSON.stringify({ events });
    return http.post(PATH).set(signBatch(raw)).send(raw).expect(200);
  };
  const deliver = async (...events: Array<{ eventId: string }>) => {
    await send(events);
    for (const e of events)
      await waitFor(async () => {
        const r = await t.conn.collection('savers_event_receipts').findOne({ eventId: e.eventId });
        return r && r.status !== 'PENDING' ? r : null;
      });
  };
  const funnel = (filter: Json = {}) =>
    t.conn.collection('savers_funnel_events').find(filter).sort({ at: 1 }).toArray();
  /** Fire-and-forget writes land shortly after the response. */
  const funnelSoon = (filter: Json, n = 1) =>
    waitFor(async () => {
      const rows = await funnel(filter);
      return rows.length >= n ? rows : null;
    });

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/(localhost|127\.0\.0\.1)/);
    t = await createSaversTestApp();
    http = request(t.app.getHttpServer());
    eventsQueue = t.app.get<Queue>(getQueueToken(SAVERS_EVENTS_QUEUE));
    accountQueue = t.app.get<Queue>(getQueueToken(SAVERS_ACCOUNT_QUEUE));
  });
  afterAll(async () => {
    await t?.close();
    nock.cleanAll();
    nock.enableNetConnect();
  });
  beforeEach(async () => {
    process.env.SAVERS_ENABLED = 'true';
    nock.cleanAll();
    await eventsQueue.obliterate({ force: true }).catch(() => undefined);
    await accountQueue.obliterate({ force: true }).catch(() => undefined);
    await t.reset();
    buyer = await t.login({ id: BUYER, name: 'Mia Rossi' });
    friend = await t.login({ id: FRIEND, name: 'Alex Lee', country: 'IN' });
  });

  describe('flag and auth', () => {
    it('SAVERS_ENABLED=false → 404 on the new routes; no JWT → 401', async () => {
      process.env.SAVERS_ENABLED = 'false';
      await http.get('/api/savers/savings').set(bearer(buyer.token)).expect(404);
      await http
        .post('/api/savers/events')
        .set(bearer(buyer.token))
        .send({ type: 'SAVERS_TAB_OPENED', source: 'TAB' })
        .expect(404);
      process.env.SAVERS_ENABLED = 'true';
      await http.get('/api/savers/savings').expect(401);
      await http.post('/api/savers/events').send({ type: 'SAVERS_TAB_OPENED', source: 'TAB' }).expect(401);
    });
  });

  describe('GET /savers/savings', () => {
    const seed = async () => {
      await deliver(
        collected('ord_s1', daysAgo(2)),
        collected('ord_s2', daysAgo(20)),
        collected('ord_s3', daysAgo(200)),
        collected('ord_s4', daysAgo(500)),
        collected('ord_g1', daysAgo(3), {
          foodRecipientRef: ref(FRIEND),
          collectorRef: ref(FRIEND),
          fulfilmentType: 'GIFT',
        }),
      );
      await deliver(refunded('ord_s2', 300, true));
      await deliver(refunded('ord_s3', 1200, false));
    };

    it('ALL: totals equal collected orders minus refunds; gifts count once (purchaser money, recipient food)', async () => {
      await seed();
      t.fakes.cooking.value = { potentialSavedMinor: 4321, meals: 3 };
      const res = await http.get('/api/savers/savings').set(bearer(buyer.token)).expect(200);
      const s = res.body.savers;
      // 5 orders × 1200 paid − refunds (300 + 1200).
      expect(s.spentMinor).toBe(5 * 1200 - 300 - 1200);
      expect(s).toMatchObject({
        moneySavedMinor: 2000 + 1500 + 0 + 2000 + 2000,
        retailValueMinor: 3200 + 2400 + 0 + 3200 + 3200,
        purchases: 4, // the fully refunded order is not a purchase
        currency: 'AUD',
        byKind: { bags: 4, items: 8 },
      });
      expect(res.body.period).toBe('ALL');
      expect(res.body.cooking).toEqual({ potentialSavedMinor: 4321, meals: 3 });
      expect(t.fakes.cooking.calls).toEqual([null]);
      expect(s.weekly).toHaveLength(12);
      expect(s.weekly.reduce((n: number, w: Json) => n + w.moneySavedMinor, 0)).toBe(2000 + 2000 + 1500);
      expect(s.weekly.reduce((n: number, w: Json) => n + w.purchases, 0)).toBe(3);
      expect(s.recent.map((r: Json) => r.orderId)).toEqual(['ord_s1', 'ord_g1', 'ord_s2', 'ord_s3', 'ord_s4']);
      expect(s.recent[2]).toMatchObject({ status: 'REDUCED', moneySavedMinor: 1500, spentMinor: 900, gift: false });
      expect(s.recent[3]).toMatchObject({ status: 'REVERSED', moneySavedMinor: 0 });
      recordFixture('savings', 'response200', res.body);
    });

    it('periods are rolling windows (7/30/365 days) and pass `since` to cooking', async () => {
      await seed();
      const get = async (period: string) =>
        (await http.get(`/api/savers/savings?period=${period}`).set(bearer(buyer.token)).expect(200)).body;
      expect((await get('WEEK')).savers).toMatchObject({
        moneySavedMinor: 4000,
        spentMinor: 2400,
        purchases: 2,
        byKind: { bags: 2, items: 4 },
      });
      expect((await get('MONTH')).savers).toMatchObject({ moneySavedMinor: 5500, spentMinor: 3300, purchases: 3 });
      expect((await get('YEAR')).savers).toMatchObject({
        moneySavedMinor: 5500,
        spentMinor: 3300,
        purchases: 3,
        byKind: { bags: 3, items: 6 },
      });
      const since = t.fakes.cooking.calls[0] as Date;
      expect(Math.abs(Date.now() - 7 * DAY - since.getTime())).toBeLessThan(60_000);
    });

    it('the gift recipient sees the food but never the price', async () => {
      await seed();
      const res = await http.get('/api/savers/savings').set(bearer(friend.token)).expect(200);
      expect(res.body.savers).toMatchObject({
        moneySavedMinor: 0,
        retailValueMinor: 0,
        spentMinor: 0,
        purchases: 0,
        currency: null,
        byKind: { bags: 1, items: 2 },
      });
      expect(res.body.savers.recent).toEqual([
        expect.objectContaining({
          orderId: 'ord_g1',
          gift: true,
          moneySavedMinor: null,
          retailValueMinor: null,
          spentMinor: null,
          currency: null,
        }),
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/1200|3200|2000/);
    });

    it('empty account → zeros; invalid period → 400', async () => {
      const res = await http.get('/api/savers/savings?period=WEEK').set(bearer(buyer.token)).expect(200);
      expect(res.body.savers).toMatchObject({ moneySavedMinor: 0, purchases: 0, currency: null, recent: [] });
      await http.get('/api/savers/savings?period=DAY').set(bearer(buyer.token)).expect(400);
    });
  });

  describe('funnel capture', () => {
    it('discover and offer views write DISCOVER_VIEWED / LISTING_VIEWED with the source, once per 5 minutes', async () => {
      nock(SVFORB).get(`${API}/discover`).query(true).times(2).reply(200, discoverFx.response200);
      await http.get('/api/savers/discover?lat=1&lng=1&source=NOTIFICATION').set(bearer(buyer.token)).expect(200);
      await http.get('/api/savers/discover?lat=2&lng=2').set(bearer(buyer.token)).expect(200);
      const d = await funnelSoon({ type: 'DISCOVER_VIEWED' });
      expect(d).toHaveLength(1);
      expect(d[0]).toMatchObject({ userId: new Types.ObjectId(BUYER), source: 'NOTIFICATION', listingId: null });

      const id = listingFx.response200.id;
      nock(SVFORB).get(`${API}/listings/${id}`).times(2).reply(200, clone(listingFx.response200));
      await http.get(`/api/savers/offers/${id}?source=LINK`).set(bearer(buyer.token)).expect(200);
      await http.get(`/api/savers/offers/${id}`).set(bearer(buyer.token)).expect(200);
      const l = await funnelSoon({ type: 'LISTING_VIEWED' });
      await new Promise((r) => setTimeout(r, 100));
      expect(await funnel({ type: 'LISTING_VIEWED' })).toHaveLength(1);
      expect(l[0]).toMatchObject({ listingId: id, source: 'LINK' });
      await http.get('/api/savers/discover?lat=1&lng=1&source=SPAM').set(bearer(buyer.token)).expect(400);
    });

    it('checkout writes CHECKOUT_STARTED; the paid event writes ORDER_PAID once per order', async () => {
      nock(SVFORB).post(`${API}/checkout`).reply(201, checkoutFx.response201);
      await http
        .post('/api/savers/checkout')
        .set(bearer(buyer.token))
        .set('Idempotency-Key', randomUUID())
        .send(checkoutFx.request)
        .expect(201);
      const c = await funnelSoon({ type: 'CHECKOUT_STARTED' });
      expect(c[0].listingId).toBe(checkoutFx.request.lines[0].listingId);

      const paid = envelope(PAID, { orderId: 'ord_p1', purchaserRef: ref(BUYER) });
      await deliver(paid);
      await deliver(envelope(PAID, { orderId: 'ord_p1', purchaserRef: ref(BUYER) })); // a second event, same order
      expect(await funnel({ type: 'ORDER_PAID' })).toHaveLength(1);
    });

    it('a failing funnel write never fails the request', async () => {
      const model = t.app.get<Model<SaversFunnelEvent>>(getModelToken(SaversFunnelEvent.name));
      const spy = jest.spyOn(model, 'create').mockRejectedValue(new Error('mongo down') as never);
      try {
        nock(SVFORB).get(`${API}/discover`).query(true).reply(200, discoverFx.response200);
        await http.get('/api/savers/discover?lat=1&lng=1').set(bearer(buyer.token)).expect(200);
        await http
          .post('/api/savers/events')
          .set(bearer(buyer.token))
          .send({ type: 'SAVERS_TAB_OPENED', source: 'TAB' })
          .expect(202);
        const paid = envelope(PAID, { orderId: 'ord_p2', purchaserRef: ref(BUYER) });
        await deliver(paid);
        const r = await t.conn.collection('savers_event_receipts').findOne({ eventId: paid.eventId });
        expect(r?.status).toBe('PROCESSED');
        await waitFor(async () => spy.mock.calls.length >= 3);
        expect(t.fakes.push.sent.some((p) => p.data?.orderId === 'ord_p2')).toBe(true);
      } finally {
        spy.mockRestore();
      }
      expect(await funnel()).toHaveLength(0);
    });

    it('POST /savers/events: 202 and stored; invalid → 400; over 60/min → 429', async () => {
      await http
        .post('/api/savers/events')
        .set(bearer(buyer.token))
        .send({
          type: 'NOTIFICATION_OPENED',
          source: 'NOTIFICATION',
          notificationType: 'savers_offer_nearby',
          listingId: 'cmxmj43w10000efrfvtdmd9cy',
        })
        .expect(202);
      const rows = await funnelSoon({ type: 'NOTIFICATION_OPENED' });
      expect(rows[0]).toMatchObject({
        notificationType: 'savers_offer_nearby',
        listingId: 'cmxmj43w10000efrfvtdmd9cy',
        source: 'NOTIFICATION',
      });
      for (const bad of [
        {},
        { type: 'ORDER_PAID', source: 'TAB' }, // server-side types cannot be posted
        { type: 'SAVERS_TAB_OPENED' },
        { type: 'SAVERS_TAB_OPENED', source: 'TAB', extra: 1 },
        { type: 'NOTIFICATION_OPENED', source: 'NOTIFICATION', notificationType: 'Bad Type!' },
      ]) {
        await http.post('/api/savers/events').set(bearer(friend.token)).send(bad).expect(400);
      }
      const statuses: number[] = [];
      for (let i = 0; i < 61; i++) {
        statuses.push(
          (
            await http
              .post('/api/savers/events')
              .set(bearer(buyer.token))
              .send({ type: 'SAVERS_TAB_OPENED', source: 'TAB' })
          ).status,
        );
      }
      expect(statuses.filter((s) => s === 202)).toHaveLength(59); // one already used above
      expect(statuses.slice(-2)).toEqual([429, 429]);
    });
  });

  describe('daily rollup', () => {
    /** 2026-12-01 in Melbourne (UTC+11) = 2026-11-30T13:00Z … 2026-12-01T13:00Z. */
    const at = (iso: string) => new Date(iso);
    const ev = (userId: string, type: string, iso: string) => ({
      userId: new Types.ObjectId(userId),
      type,
      at: at(iso),
      listingId: null,
      notificationType: null,
      source: null,
    });

    it('matches a seeded event set per market, counts notification conversions within 24 h, is idempotent', async () => {
      const au2 = await t.login({ country: 'au' });
      const noCountry = new Types.ObjectId().toString(); // deleted user → UNKNOWN
      await t.conn.collection('savers_funnel_events').insertMany([
        ev(BUYER, 'SAVERS_TAB_OPENED', '2026-11-30T13:30:00Z'), // 00:30 local, Dec 1
        ev(BUYER, 'DISCOVER_VIEWED', '2026-11-30T14:00:00Z'),
        ev(BUYER, 'LISTING_VIEWED', '2026-11-30T14:01:00Z'),
        ev(BUYER, 'LISTING_VIEWED', '2026-11-30T15:01:00Z'),
        ev(BUYER, 'CHECKOUT_STARTED', '2026-11-30T15:02:00Z'),
        ev(BUYER, 'ORDER_PAID', '2026-11-30T15:03:00Z'),
        ev(au2.userId, 'NOTIFICATION_OPENED', '2026-12-01T10:00:00Z'), // 21:00 local
        ev(au2.userId, 'LISTING_VIEWED', '2026-12-01T10:01:00Z'),
        ev(au2.userId, 'ORDER_PAID', '2026-12-02T01:00:00Z'), // next day, within 24 h → a conversion
        ev(FRIEND, 'NOTIFICATION_OPENED', '2026-12-01T05:00:00Z'),
        ev(FRIEND, 'NOTIFICATION_OPENED', '2026-12-01T06:00:00Z'),
        ev(FRIEND, 'DISCOVER_VIEWED', '2026-12-01T06:00:00Z'),
        ev(noCountry, 'DISCOVER_VIEWED', '2026-12-01T07:00:00Z'),
        ev(BUYER, 'DISCOVER_VIEWED', '2026-11-30T12:59:00Z'), // 23:59 Nov 30 local: other day
        ev(FRIEND, 'ORDER_PAID', '2026-12-03T06:00:01Z'), // > 24 h after the open: not a conversion
      ]);
      const svc = t.app.get(FunnelRollupService);
      expect(await svc.rollup('2026-12-01')).toBe(3);
      const rows = async () =>
        (await t.conn.collection('savers_funnel_daily').find({ date: '2026-12-01' }).sort({ market: 1 }).toArray()).map(
          ({ _id, createdAt: _c, updatedAt: _u, ...r }) => r,
        );
      const expected = [
        {
          date: '2026-12-01',
          market: 'AU',
          visitors: 2,
          discoverUsers: 1,
          listingViewers: 2,
          checkoutStarters: 1,
          purchasers: 1,
          notificationOpens: 1,
          notificationPurchases: 1,
        },
        {
          date: '2026-12-01',
          market: 'IN',
          visitors: 1,
          discoverUsers: 1,
          listingViewers: 0,
          checkoutStarters: 0,
          purchasers: 0,
          notificationOpens: 2,
          notificationPurchases: 0,
        },
        {
          date: '2026-12-01',
          market: 'UNKNOWN',
          visitors: 1,
          discoverUsers: 1,
          listingViewers: 0,
          checkoutStarters: 0,
          purchasers: 0,
          notificationOpens: 0,
          notificationPurchases: 0,
        },
      ];
      expect(await rows()).toEqual(expected);
      await svc.rollup('2026-12-01');
      expect(await rows()).toEqual(expected);
      expect(await t.conn.collection('savers_funnel_daily').countDocuments()).toBe(3);
    });

    it('nightly() rolls up yesterday and the day before (Melbourne days) and never throws', async () => {
      const svc = t.app.get(FunnelRollupService);
      // 02:15 Melbourne on Dec 3 = 15:15Z Dec 2.
      expect(await svc.nightly(new Date('2026-12-02T15:15:00Z'))).toEqual(['2026-12-02', '2026-12-01']);
      const spy = jest.spyOn(svc, 'rollup').mockRejectedValueOnce(new Error('boom'));
      try {
        expect(await svc.nightly(new Date('2026-12-02T15:15:00Z'))).toEqual(['2026-12-01']);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('account deletion hook', () => {
    const seedUserData = async (uid: Types.ObjectId) => {
      for (const c of [
        'savers_preferences',
        'savers_locations',
        'savers_favourites',
        'savers_savings',
        'savers_funnel_events',
      ])
        await t.conn.collection(c).insertOne({ userId: uid, marker: true });
      await t.conn
        .collection('savers_order_states')
        .insertOne({ orderId: 'ord_del', purchaserUserId: uid, foodRecipientUserId: uid });
      await t.conn.collection('savers_deliveries').insertOne({ key: `order:ord_del:paid:${String(uid)}` });
      // Someone else's data stays.
      await t.conn.collection('savers_favourites').insertOne({ userId: new Types.ObjectId(FRIEND), marker: true });
    };
    const leftovers = async (uid: Types.ObjectId) => {
      let n = 0;
      for (const c of [
        'savers_preferences',
        'savers_locations',
        'savers_favourites',
        'savers_savings',
        'savers_funnel_events',
      ])
        n += await t.conn.collection(c).countDocuments({ userId: uid });
      return n;
    };

    it('anonymises at svforb first (consumer header, no body) and removes the user’s Savers documents', async () => {
      const uid = new Types.ObjectId(BUYER);
      await seedUserData(uid);
      let body: unknown = 'unset';
      const scope = nock(SVFORB)
        .post(`${API}/consumers/anonymise`, (b) => ((body = b), true))
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .matchHeader('x-saveful-signature', /^[0-9a-f]{64}$/)
        .reply(200, anonymiseFx.response200);
      await t.app.get(SAVERS_ACCOUNT_DELETION).beforeDelete(BUYER);
      expect(scope.isDone()).toBe(true);
      expect(
        body === '' || body === undefined || (typeof body === 'object' && !Object.keys(body as object).length),
      ).toBe(true);
      expect(await leftovers(uid)).toBe(0);
      expect(await t.conn.collection('savers_order_states').findOne({ orderId: 'ord_del' })).toMatchObject({
        purchaserUserId: null,
        foodRecipientUserId: null,
      });
      expect(await t.conn.collection('savers_deliveries').countDocuments()).toBe(0);
      expect(await t.conn.collection('savers_favourites').countDocuments({ userId: new Types.ObjectId(FRIEND) })).toBe(
        1,
      );
      expect(await accountQueue.getJob(anonymiseJobId(BUYER))).toBeUndefined();
    });

    it('svforb down → deletion still succeeds, a retry job is queued, and the job finishes it later', async () => {
      const uid = new Types.ObjectId(BUYER);
      await seedUserData(uid);
      nock(SVFORB)
        .post(`${API}/consumers/anonymise`)
        .reply(503, { statusCode: 503, code: 'UNAVAILABLE', message: 'down' });
      await expect(t.app.get(SAVERS_ACCOUNT_DELETION).beforeDelete(BUYER)).resolves.toBeUndefined();
      expect(await leftovers(uid)).toBe(0);
      const job = await accountQueue.getJob(anonymiseJobId(BUYER));
      expect(job).toBeDefined();
      expect(await job!.getState()).toBe('delayed');
      expect(job!.opts.attempts).toBe(15);

      const scope = nock(SVFORB)
        .post(`${API}/consumers/anonymise`)
        .matchHeader('x-saveful-consumer', ref(BUYER))
        .reply(200, anonymiseFx.response200);
      const processor = t.app.get(SaversAccountProcessor);
      expect(await processor.process(job as Job<{ userId: string }>)).toBe('DONE');
      expect(scope.isDone()).toBe(true);
    });

    it('Savers off → no svforb call; the job is queued and waits (the processor refuses to run)', async () => {
      process.env.SAVERS_ENABLED = 'false';
      const uid = new Types.ObjectId(BUYER);
      await seedUserData(uid);
      const scope = nock(SVFORB).post(`${API}/consumers/anonymise`).reply(200, anonymiseFx.response200);
      await t.app.get(SaversAccountDeletionService).beforeDelete(BUYER);
      expect(scope.isDone()).toBe(false);
      expect(await leftovers(uid)).toBe(0);
      const job = await accountQueue.getJob(anonymiseJobId(BUYER));
      expect(job).toBeDefined();
      await expect(t.app.get(SaversAccountProcessor).process(job as Job<{ userId: string }>)).rejects.toThrow(
        /SAVERS_ENABLED/,
      );
    });

    it('a second deletion attempt reuses the same job id (no duplicate jobs)', async () => {
      nock(SVFORB).post(`${API}/consumers/anonymise`).times(2).reply(503, {});
      const svc = t.app.get(SaversAccountDeletionService);
      await svc.beforeDelete(BUYER);
      await svc.beforeDelete(BUYER);
      expect(await accountQueue.getDelayedCount()).toBe(1);
    });

    it('funnel service never rejects for a bad user id', async () => {
      await expect(t.app.get(FunnelService).write('nope', 'SAVERS_TAB_OPENED', {}, new Date())).resolves.toBe(false);
    });
  });
});
