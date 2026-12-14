import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { Types } from 'mongoose';
import * as nock from 'nock';
import * as request from 'supertest';
import { SAVERS_EVENTS_QUEUE } from '../../src/modules/savers/events/events.constants';
import { fixture } from './support/fixtures';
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
const redeemFx = fixture<Json>('internal/redeem.json');
const statusFx = fixture<Json>('internal/order-status.json');

const BUYER = '665f1c2ab3d4e5f6a7b8c9d0';
const FRIEND = '665f1c2ab3d4e5f6a7b8c9d1';
const ref = (id: string) => `usr_${id}`;
const SOURDOUGH = {
  ingredientId: new Types.ObjectId().toString(),
  name: 'Sourdough',
  categoryId: new Types.ObjectId().toString(),
  heroImageUrl: 'https://cdn.example/sourdough.png',
};

/** A collected order with a bag and a use-by item. */
const lines = [
  {
    ...COLLECTED.data.lines[0],
    lineId: 'line_bag',
    name: 'Bakery Bag',
    kind: 'BAG',
    quantity: 1,
    unitPriceMinor: 600,
    referencePriceMinor: 1800,
    foodDateType: 'BEST_BEFORE',
    foodDate: '2026-12-02',
  },
  {
    ...COLLECTED.data.lines[0],
    lineId: 'line_loaf',
    name: 'Sourdough loaf',
    kind: 'ITEM',
    quantity: 2,
    unitPriceMinor: 300,
    referencePriceMinor: 700,
    foodType: 'INGREDIENT',
    foodDateType: 'USE_BY',
    foodDate: '2026-12-03',
  },
];
const collected = (orderId: string, data: Json = {}) =>
  envelope(COLLECTED, {
    orderId,
    lines,
    totalMinor: 1200,
    savingMinor: 2000,
    purchaserRef: ref(BUYER),
    foodRecipientRef: ref(BUYER),
    collectorRef: ref(BUYER),
    ...data,
  });

describe('V4 collection, post-collection, My Kitchen, savings (e2e)', () => {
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
    for (const e of events) await handled(e.eventId);
  };
  const kitchen = (userId: string, orderId?: string) =>
    t.conn
      .collection('userinventoryitems')
      .find({ userId: new Types.ObjectId(userId), ...(orderId ? { saversOrderId: orderId } : {}) })
      .sort({ saversLineId: 1 })
      .toArray();
  const saving = (userId: string, orderId: string) =>
    t.conn.collection('savers_savings').findOne({ userId: new Types.ObjectId(userId), orderId });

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
    t.fakes.ingredients.table.clear();
    t.fakes.ingredients.table.set('sourdough loaf', SOURDOUGH);
    t.fakes.recipes.rows = [
      { id: 'r1', title: 'Panzanella', heroImageUrl: null, ingredientIds: [SOURDOUGH.ingredientId] },
      { id: 'r2', title: 'Not bread', heroImageUrl: null, ingredientIds: ['x'] },
    ];
    buyer = await t.login({ id: BUYER, name: 'Mia Rossi' });
    friend = await t.login({ id: FRIEND, name: 'Alex Lee' });
  });

  describe('POST /savers/orders/:id/collect', () => {
    it('forwards the Idempotency-Key to svforb redeem; 200 passes through; drops the cached status', async () => {
      const key = randomUUID();
      const statusKey = `savers:order-status:v1:ord_c1:${buyer.userId}`;
      await t.redis
        .getClient()
        .multi()
        .set(statusKey, '{}', 'EX', 60)
        .sadd('savers:order-status:v1:keys:ord_c1', statusKey)
        .exec();
      nock(SVFORB)
        .post(`${API}/orders/ord_c1/redeem`)
        .matchHeader('idempotency-key', key)
        .matchHeader('x-saveful-consumer', ref(buyer.userId))
        .reply(200, redeemFx.response200);
      const res = await http
        .post('/api/savers/orders/ord_c1/collect')
        .set(bearer(buyer.token))
        .set('Idempotency-Key', key)
        .expect(200);
      expect(res.body).toEqual(redeemFx.response200);
      expect(await t.redis.getClient().exists(statusKey)).toBe(0);
      recordFixture('collect', 'response200', res.body);
    });

    it('SAVERS_ALREADY_COLLECTED passes through; no key → 400; flag off → 404', async () => {
      nock(SVFORB).post(`${API}/orders/ord_c1/redeem`).reply(409, redeemFx.response409AlreadyCollected);
      const r = await http
        .post('/api/savers/orders/ord_c1/collect')
        .set(bearer(buyer.token))
        .set('Idempotency-Key', randomUUID())
        .expect(409);
      expect(r.body).toEqual(redeemFx.response409AlreadyCollected);
      recordFixture('collect', 'response409AlreadyCollected', r.body);
      const nokey = await http.post('/api/savers/orders/ord_c1/collect').set(bearer(buyer.token)).expect(400);
      expect(nokey.body.code).toBe('SAVERS_IDEMPOTENCY_KEY_REQUIRED');
      process.env.SAVERS_ENABLED = 'false';
      await http
        .post('/api/savers/orders/ord_c1/collect')
        .set(bearer(buyer.token))
        .set('Idempotency-Key', randomUUID())
        .expect(404);
    });
  });

  describe('savers.order.collected → My Kitchen + savings', () => {
    it('adds each line to the food recipient’s My Kitchen (matched item, dated, bag noted) and records the saving', async () => {
      await deliver(collected('ord_k1'));
      const items = await kitchen(buyer.userId, 'ord_k1');
      expect(items).toHaveLength(2);
      const [bag, loaf] = items;
      expect(bag).toMatchObject({
        name: 'Bakery Bag',
        quantity: 1,
        unit: 'item',
        source: 'savers',
        saversOrderId: 'ord_k1',
        saversLineId: 'line_bag',
        saversNote: 'Saver Bag – check contents',
        storageLocation: 'pantry',
        expiryBasis: 'estimated',
        isDiscarded: false,
        countries: ['AU'],
      });
      expect(bag.ingredientId).toBeUndefined();
      expect(bag.expiresAt).toEqual(new Date('2026-12-02T12:00:00.000Z'));
      expect(loaf).toMatchObject({
        name: 'Sourdough loaf',
        quantity: 2,
        source: 'savers',
        storageLocation: 'fridge',
        expiryBasis: 'entered',
        heroImageUrl: SOURDOUGH.heroImageUrl,
        freshnessStatus: 'fresh',
      });
      expect(String(loaf.ingredientId)).toBe(SOURDOUGH.ingredientId);
      expect(String(loaf.categoryId)).toBe(SOURDOUGH.categoryId);
      expect(loaf.expiresAt).toEqual(new Date('2026-12-03T12:00:00.000Z'));
      expect(t.fakes.inventoryCache.refreshed).toEqual([buyer.userId]);

      expect(await saving(buyer.userId, 'ord_k1')).toMatchObject({
        currency: 'AUD',
        retailValueMinor: 3200,
        paidMinor: 1200,
        savedMinor: 2000,
        bags: 1,
        items: 2,
        status: 'ACTIVE',
        refundedMinor: 0,
      });
      const state = await t.conn.collection('savers_order_states').findOne({ orderId: 'ord_k1' });
      expect(state).toMatchObject({ state: 'COLLECTED' });
      expect(state?.kitchenAddedAt).toBeInstanceOf(Date);
    });

    it('replays (same event, a second collected event) never duplicate items or savings', async () => {
      const e = collected('ord_k2');
      await deliver(e);
      await send([e]);
      await deliver(collected('ord_k2'));
      expect(await kitchen(buyer.userId, 'ord_k2')).toHaveLength(2);
      expect(await t.conn.collection('savers_savings').countDocuments({ orderId: 'ord_k2' })).toBe(1);
      expect(t.fakes.inventoryCache.refreshed).toHaveLength(1);
    });

    it('an item the person deleted from My Kitchen does not come back when the order is handled again', async () => {
      await deliver(collected('ord_k4'));
      const [first] = await kitchen(buyer.userId, 'ord_k4');
      await t.conn.collection('userinventoryitems').deleteOne({ _id: first._id });
      await deliver(collected('ord_k4'));
      expect(await kitchen(buyer.userId, 'ord_k4')).toHaveLength(1);
    });

    it('existing My Kitchen items are untouched (manual items with the same name, other users)', async () => {
      const uid = new Types.ObjectId(buyer.userId);
      await t.conn.collection('userinventoryitems').insertMany([
        { userId: uid, name: 'Sourdough loaf', quantity: 1, unit: 'item', source: 'manual', isDiscarded: false },
        { userId: uid, name: 'Bakery Bag', quantity: 1, unit: 'item', source: 'shopping_list', isDiscarded: false },
      ]);
      await deliver(collected('ord_k3'));
      expect(await kitchen(buyer.userId)).toHaveLength(4);
      expect(await t.conn.collection('userinventoryitems').countDocuments({ userId: uid, source: 'manual' })).toBe(1);
    });

    it('gift: the RECIPIENT (not the purchaser) gets My Kitchen and savings; the purchaser is told it was collected', async () => {
      await deliver(
        collected('ord_g1', { foodRecipientRef: ref(FRIEND), collectorRef: ref(FRIEND), fulfilmentType: 'GIFT' }),
      );
      expect(await kitchen(friend.userId, 'ord_g1')).toHaveLength(2);
      expect(await kitchen(buyer.userId, 'ord_g1')).toHaveLength(0);
      expect(await saving(friend.userId, 'ord_g1')).toMatchObject({ savedMinor: 2000 });
      // R-GFT-07: money counts once, for the purchaser; the recipient's row is food received, marked as a gift.
      expect(await saving(friend.userId, 'ord_g1')).toMatchObject({ gift: true });
      expect(await saving(buyer.userId, 'ord_g1')).toMatchObject({ gift: false, savedMinor: 2000, paidMinor: 1200 });
      const recipientView = await http
        .get('/api/savers/orders/ord_g1/post-collection')
        .set(bearer(friend.token))
        .expect(200);
      expect(recipientView.body).toMatchObject({ ready: true, celebrateSavingMinor: 0, currency: null });
      expect(recipientView.body.kitchenAdded).toHaveLength(2);
      const buyerView = await http
        .get('/api/savers/orders/ord_g1/post-collection')
        .set(bearer(buyer.token))
        .expect(200);
      expect(buyerView.body).toMatchObject({
        ready: true,
        celebrateSavingMinor: 2000,
        currency: 'AUD',
        kitchenAdded: [],
      });
      expect(t.fakes.push.sent).toEqual([
        expect.objectContaining({
          userId: buyer.userId,
          title: 'Your gift was collected',
          body: 'Alex collected the food you sent. Thanks for saving good food!',
          data: { type: 'savers_gift_collected', orderId: 'ord_g1' },
          deepLink: 'saveful://savers/orders/ord_g1',
        }),
      ]);
    });

    it('a paid event first gives the gift push the shop name', async () => {
      await deliver(envelope(PAID, { orderId: 'ord_g2', purchaserRef: ref(BUYER) }));
      t.fakes.push.sent = [];
      await deliver(collected('ord_g2', { foodRecipientRef: ref(FRIEND) }));
      expect(t.fakes.push.sent[0].body).toBe(
        'Alex collected the food you sent from South Yarra. Thanks for saving good food!',
      );
    });

    it('unknown food recipient → SKIPPED, nothing added', async () => {
      const e = collected('ord_u1', { foodRecipientRef: 'usr_665f1c2ab3d4e5f6a7b8ffff' });
      await send([e]);
      expect(await handled(e.eventId)).toMatchObject({ status: 'SKIPPED', error: 'unknown food recipient' });
      expect(await t.conn.collection('userinventoryitems').countDocuments()).toBe(0);
    });
  });

  describe('staff handover: receiptAckRequired', () => {
    const ack = (orderId: string, recipient = BUYER) =>
      envelope({ type: 'savers.order.receipt_acknowledged', data: {} }, { orderId, foodRecipientRef: ref(recipient) });

    it('waits for "I received my food" before My Kitchen (savings straight away); the ack adds the items once', async () => {
      await deliver(collected('ord_a1', { method: 'RETAILER_CODE', collectorRef: null, receiptAckRequired: true }));
      expect(await kitchen(buyer.userId, 'ord_a1')).toHaveLength(0);
      expect(await saving(buyer.userId, 'ord_a1')).toMatchObject({ savedMinor: 2000 });
      const pending = await http.get('/api/savers/orders/ord_a1/post-collection').set(bearer(buyer.token)).expect(200);
      expect(pending.body).toMatchObject({ ready: true, receiptAckPending: true, kitchenAdded: [] });
      recordFixture('post-collection', 'response200ReceiptAckPending', pending.body);

      const a = ack('ord_a1');
      await deliver(a);
      await send([a]);
      await deliver(ack('ord_a1'));
      expect(await kitchen(buyer.userId, 'ord_a1')).toHaveLength(2);
      const after = await http.get('/api/savers/orders/ord_a1/post-collection').set(bearer(buyer.token)).expect(200);
      expect(after.body).toMatchObject({ ready: true, receiptAckPending: false });
      expect(after.body.kitchenAdded).toHaveLength(2);
    });

    it('acknowledged before collected (out of order): collected adds the items at once', async () => {
      await deliver(ack('ord_a2'));
      expect(await kitchen(buyer.userId, 'ord_a2')).toHaveLength(0);
      await deliver(collected('ord_a2', { method: 'RETAILER_CODE', collectorRef: null, receiptAckRequired: true }));
      expect(await kitchen(buyer.userId, 'ord_a2')).toHaveLength(2);
    });
  });

  describe('refunds adjust savings', () => {
    const refund = (orderId: string, totalRefundedMinor: number, partial: boolean) =>
      envelope(REFUNDED, {
        orderId,
        purchaserRef: ref(BUYER),
        refundMinor: totalRefundedMinor,
        totalRefundedMinor,
        partial,
      });

    it('partial → reduced by what was kept; full → reversed; an older refund event never undoes a newer one', async () => {
      await deliver(collected('ord_r1'));
      await deliver(refund('ord_r1', 300, true));
      expect(await saving(buyer.userId, 'ord_r1')).toMatchObject({
        status: 'REDUCED',
        refundedMinor: 300,
        paidMinor: 900,
        retailValueMinor: 2400,
        savedMinor: 1500,
        originalPaidMinor: 1200,
        originalSavedMinor: 2000,
        originalRetailValueMinor: 3200,
      });
      await deliver(refund('ord_r1', 1200, false));
      expect(await saving(buyer.userId, 'ord_r1')).toMatchObject({
        status: 'REVERSED',
        paidMinor: 0,
        savedMinor: 0,
        retailValueMinor: 0,
      });
      await deliver(refund('ord_r1', 300, true)); // late, smaller total
      expect(await saving(buyer.userId, 'ord_r1')).toMatchObject({ status: 'REVERSED', refundedMinor: 1200 });
    });

    it('refund before the collected event: the saving is recorded already reduced', async () => {
      await deliver(refund('ord_r2', 600, true));
      await deliver(collected('ord_r2'));
      expect(await saving(buyer.userId, 'ord_r2')).toMatchObject({
        status: 'REDUCED',
        paidMinor: 600,
        savedMinor: 1000,
        refundedMinor: 600,
      });
    });

    it('a gift recipient’s saving follows the refund too', async () => {
      await deliver(collected('ord_r3', { foodRecipientRef: ref(FRIEND) }));
      await deliver(refund('ord_r3', 1200, false));
      expect(await saving(friend.userId, 'ord_r3')).toMatchObject({ status: 'REVERSED' });
    });
  });

  describe('GET /savers/orders/:id/post-collection', () => {
    it('before the event is processed: ready false (svforb confirms the order is the caller’s)', async () => {
      nock(SVFORB)
        .get(`${API}/orders/ord_p1/status`)
        .matchHeader('x-saveful-consumer', ref(buyer.userId))
        .reply(200, statusFx.response200Collected);
      const r = await http.get('/api/savers/orders/ord_p1/post-collection').set(bearer(buyer.token)).expect(200);
      expect(r.body).toEqual({
        ready: false,
        celebrateSavingMinor: 0,
        currency: null,
        kitchenAdded: [],
        needsManualAdd: false,
        receiptAckPending: false,
        recipes: [],
      });
      recordFixture('post-collection', 'response200NotReady', r.body);
    });

    it('after: the saving, what went into My Kitchen, the bag prompt and recipes using those items', async () => {
      await deliver(collected('ord_p2'));
      const r = await http.get('/api/savers/orders/ord_p2/post-collection').set(bearer(buyer.token)).expect(200);
      const items = await kitchen(buyer.userId, 'ord_p2');
      expect(r.body).toEqual({
        ready: true,
        celebrateSavingMinor: 2000,
        currency: 'AUD',
        kitchenAdded: [
          { inventoryItemId: String(items[0]._id), name: 'Bakery Bag', note: 'Saver Bag – check contents' },
          { inventoryItemId: String(items[1]._id), name: 'Sourdough loaf', note: null },
        ],
        needsManualAdd: true,
        receiptAckPending: false,
        recipes: [{ recipeId: 'r1', title: 'Panzanella', heroImageUrl: null }],
      });
      recordFixture('post-collection', 'response200', r.body);
    });

    it('someone else’s order: nothing of theirs is shown (svforb 404 passes through)', async () => {
      await deliver(collected('ord_p3'));
      const nf = { statusCode: 404, message: 'Order not found', error: 'Not Found' };
      nock(SVFORB)
        .get(`${API}/orders/ord_p3/status`)
        .matchHeader('x-saveful-consumer', ref(friend.userId))
        .reply(404, nf);
      const r = await http.get('/api/savers/orders/ord_p3/post-collection').set(bearer(friend.token)).expect(404);
      expect(r.body).toEqual(nf);
    });
  });

  it('the kitchen upsert uses the partial unique index; the savings lookups use their indexes', async () => {
    await deliver(collected('ord_x1'));
    const inv = (await t.conn
      .collection('userinventoryitems')
      .find({ userId: new Types.ObjectId(buyer.userId), saversOrderId: 'ord_x1', saversLineId: 'line_bag' })
      .explain('queryPlanner')) as Json;
    expect(JSON.stringify(inv.queryPlanner.winningPlan)).toContain('savers_order_line_unique');
    const sav = (await t.conn
      .collection('savers_savings')
      .find({ userId: new Types.ObjectId(buyer.userId) })
      .sort({ collectedAt: -1 })
      .explain('queryPlanner')) as Json;
    expect(JSON.stringify(sav.queryPlanner.winningPlan)).toContain('IXSCAN');
    const indexes = await t.conn.collection('userinventoryitems').indexes();
    expect(indexes.find((i) => i.name === 'savers_order_line_unique')).toMatchObject({
      unique: true,
      partialFilterExpression: { saversOrderId: { $exists: true } },
    });
  });
});
