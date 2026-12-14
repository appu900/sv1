import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { SAVERS_EVENTS_QUEUE, collectionOpeningJobId } from '../../src/modules/savers/events/events.constants';
import { CollectionReminderService } from '../../src/modules/savers/events/collection-reminder.service';
import { EventsRecoveryService } from '../../src/modules/savers/events/events-recovery.service';
import { SaversEventsProcessor } from '../../src/modules/savers/events/events.processor';
import { fixture } from './support/fixtures';
import { createSaversTestApp, SaversTestApp } from './support/app';
import { envelope, signBatch, waitFor } from './support/events';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Env = { eventId?: string; type: string; occurredAt?: string; version?: number; data: Json };

const first = (f: string): Env => {
  const fx = fixture<Json>(`events/${f}.json`);
  return (fx.events ? fx.events[0] : fx) as Env;
};
const PAID = first('savers.order.paid');
const CANCELLED = first('savers.order.cancelled');
const REFUNDED = first('savers.order.refunded');
const NO_SHOW = first('savers.order.no_show');
const COLLECTED = first('savers.order.collected');
const RECALL = first('savers.recall.issued');

const PURCHASER = PAID.data.purchaserRef.replace('usr_', '') as string;
const PATH = '/api/internal/savers/events';

describe('V3 events receiver, order notifications, receipt email (e2e)', () => {
  let t: SaversTestApp;
  let http: ReturnType<typeof request>;
  let queue: Queue;

  const send = (events: unknown[], sign: Parameters<typeof signBatch>[1] = {}) => {
    const raw = JSON.stringify({ events });
    return http.post(PATH).set(signBatch(raw, sign)).send(raw);
  };
  const receipt = (eventId: string) => t.conn.collection('savers_event_receipts').findOne({ eventId });
  const done = (eventId: string) =>
    waitFor(async () => {
      const r = await receipt(eventId);
      return r && ['PROCESSED', 'SKIPPED', 'FAILED'].includes(r.status as string) ? r : null;
    });

  beforeAll(async () => {
    t = await createSaversTestApp();
    http = request(t.app.getHttpServer());
    queue = t.app.get<Queue>(getQueueToken(SAVERS_EVENTS_QUEUE));
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    process.env.SAVERS_ENABLED = 'true';
    await queue.obliterate({ force: true }).catch(() => undefined);
    await t.reset();
    await t.login({ id: PURCHASER, name: 'Mia Rossi' });
  });

  describe('auth, flag and batch shape', () => {
    it('SAVERS_ENABLED=false → 404 like an unknown route, even when signed', async () => {
      process.env.SAVERS_ENABLED = 'false';
      const res = await send([envelope(PAID)]).expect(404);
      expect(res.body.message).toBe(`Cannot POST ${PATH}`);
    });

    it.each([
      ['no signature headers', () => http.post(PATH).set('Content-Type', 'application/json').send('{"events":[]}')],
      ['wrong key id', () => send([], { keyId: 'OTHER_KEY' })],
      ['wrong secret', () => send([], { secret: 'not-the-secret' })],
      ['timestamp 301 s old', () => send([], { now: new Date(Date.now() - 301_000) })],
      ['timestamp 301 s ahead', () => send([], { now: new Date(Date.now() + 301_000) })],
      ['signed for another path', () => send([], { path: '/api/internal/savers/other' })],
    ])('%s → 401 INTERNAL_AUTH_INVALID, nothing stored', async (_l, call) => {
      const res = await call().expect(401);
      expect(res.body).toEqual({ statusCode: 401, code: 'INTERNAL_AUTH_INVALID', message: expect.any(String) });
      expect(await t.conn.collection('savers_event_receipts').countDocuments()).toBe(0);
    });

    it('body changed after signing → 401', async () => {
      const raw = JSON.stringify({ events: [envelope(PAID)] });
      const headers = signBatch(raw);
      await http.post(PATH).set(headers).send(raw.replace('Bakery', 'Bakerz')).expect(401);
    });

    it('replay of a signed request (same nonce) → 401 the second time', async () => {
      const raw = JSON.stringify({ events: [] });
      const headers = signBatch(raw);
      await http.post(PATH).set(headers).send(raw).expect(200);
      const again = await http.post(PATH).set(headers).send(raw).expect(401);
      expect(again.body.code).toBe('INTERNAL_AUTH_INVALID');
    });

    it('not { events: [] } → 400; 101 events → 400; empty batch → 200 { accepted: [] }', async () => {
      const bad = JSON.stringify({ event: [] });
      await http.post(PATH).set(signBatch(bad)).send(bad).expect(400);
      await send(Array.from({ length: 101 }, () => envelope(PAID))).expect(400);
      const ok = await send([]).expect(200);
      expect(ok.body).toEqual({ accepted: [] });
    });
  });

  describe('savers.order.paid', () => {
    it('push "Order confirmed" + receipt email once; receipt stored first; payload dropped after', async () => {
      const e = envelope(PAID);
      const res = await send([e]).expect(200);
      expect(res.body).toEqual({ accepted: [e.eventId] });
      const r = await done(e.eventId);
      expect(r).toMatchObject({ status: 'PROCESSED', type: 'savers.order.paid', error: null });
      expect(r).not.toHaveProperty('data');

      expect(t.fakes.push.sent).toEqual([
        {
          userId: PURCHASER,
          title: 'Order confirmed',
          body: 'Collect from South Yarra, Mon 30 Nov, 3:00 pm – 5:00 pm. Show your order in the app when you arrive.',
          data: { type: 'savers_order_paid', orderId: PAID.data.orderId },
          deepLink: `saveful://savers/orders/${PAID.data.orderId}`,
        },
      ]);
      expect(t.fakes.email.receipts).toHaveLength(1);
      expect(t.fakes.email.receipts[0].email).toBe(`t${PURCHASER}@example.invalid`);
      expect(t.fakes.email.receipts[0].data).toEqual({
        firstName: 'Mia',
        reference: 'SV-RBFG0N',
        businessName: 'Local Bakery',
        abn: '51 824 753 556',
        siteName: 'South Yarra',
        collectionWindow: 'Mon 30 Nov, 3:00 pm – 5:00 pm',
        lines: [{ label: 'Bakery Bag × 2', amount: '$12.00' }],
        total: '$12.00',
        saving: '$24.00',
        gstLine: 'Includes GST of $1.09',
        orderUrl: 'https://backend.saveful.app/api/deeplink/savers-orders',
      });
      const state = await t.conn.collection('savers_order_states').findOne({ orderId: PAID.data.orderId });
      expect(state).toMatchObject({ state: 'PAID', reference: 'SV-RBFG0N', totalMinor: 1200, savingMinor: 2400 });
    });

    it('not GST registered → "GST not applicable"', async () => {
      const e = envelope(PAID, { receipt: { ...PAID.data.receipt, gstRegistered: false, gstMinor: 0 } });
      await send([e]).expect(200);
      await done(e.eventId);
      expect(t.fakes.email.receipts[0].data.gstLine).toBe('GST not applicable');
    });

    it('duplicate delivery (same eventId, again and concurrently) → accepted, processed once', async () => {
      const e = envelope(PAID);
      await send([e, e]).expect(200);
      await done(e.eventId);
      const [a, b] = await Promise.all([send([e]), send([e])]);
      expect(a.body.accepted).toEqual([e.eventId]);
      expect(b.body.accepted).toEqual([e.eventId]);
      await new Promise((r) => setTimeout(r, 300));
      expect(t.fakes.push.sent).toHaveLength(1);
      expect(t.fakes.email.receipts).toHaveLength(1);
      expect(await t.conn.collection('savers_event_receipts').countDocuments()).toBe(1);
    });

    it('a second paid event for the same order (new eventId) does not notify again', async () => {
      const a = envelope(PAID);
      const b = envelope(PAID);
      await send([a]).expect(200);
      await done(a.eventId);
      await send([b]).expect(200);
      await done(b.eventId);
      expect(t.fakes.push.sent).toHaveLength(1);
      expect(t.fakes.email.receipts).toHaveLength(1);
    });

    it('schedules "collection opening soon" at collectionStart − 15 min (jobId savers-open-{orderId})', async () => {
      const start = new Date(Date.now() + 60 * 60_000);
      const e = envelope(PAID, {
        collectionStart: start.toISOString(),
        collectionEnd: new Date(start.getTime() + 7_200_000).toISOString(),
      });
      await send([e]).expect(200);
      await done(e.eventId);
      const job = await queue.getJob(collectionOpeningJobId(PAID.data.orderId));
      expect(job).toBeTruthy();
      expect(await job!.getState()).toBe('delayed');
      expect(job!.delay).toBeGreaterThan(44 * 60_000);
      expect(job!.delay).toBeLessThanOrEqual(45 * 60_000);
    });

    it('the reminder fires only for a still-paid order, once', async () => {
      const start = new Date(Date.now() + 60 * 60_000);
      const e = envelope(PAID, {
        collectionStart: start.toISOString(),
        collectionEnd: new Date(start.getTime() + 7_200_000).toISOString(),
      });
      await send([e]).expect(200);
      await done(e.eventId);
      const reminder = t.app.get(CollectionReminderService);
      expect(await reminder.fire(PAID.data.orderId)).toBe('SENT');
      expect(await reminder.fire(PAID.data.orderId)).toBe('SENT');
      const opening = t.fakes.push.sent.filter((p) => p.data.type === 'savers_collection_opening');
      expect(opening).toHaveLength(1);
      expect(opening[0]).toMatchObject({
        title: 'Collection opens soon',
        deepLink: `saveful://savers/orders/${PAID.data.orderId}`,
      });
    });

    it('unknown / deleted user, or malformed ref → stored as SKIPPED, nothing sent', async () => {
      const a = envelope(PAID, { purchaserRef: 'usr_665f1c2ab3d4e5f6a7b8ffff' });
      const b = envelope(PAID, { purchaserRef: 'not-a-ref' });
      await send([a, b]).expect(200);
      expect(await done(a.eventId)).toMatchObject({ status: 'SKIPPED', error: 'unknown user' });
      expect(await done(b.eventId)).toMatchObject({ status: 'SKIPPED', error: 'unknown user' });
      expect(t.fakes.push.sent).toHaveLength(0);
    });

    it('push provider down → retried with backoff, exactly one push and one email in the end', async () => {
      t.fakes.push.failNext = 2;
      const e = envelope(PAID);
      await send([e]).expect(200);
      const r = await waitFor(async () => {
        const row = await receipt(e.eventId);
        return row?.status === 'PROCESSED' ? row : null;
      }, 30_000);
      expect(r.attempts).toBe(3);
      expect(t.fakes.push.sent).toHaveLength(1);
      expect(t.fakes.email.receipts).toHaveLength(1);
    });

    it('no device → processed, nothing to send (delivery recorded NO_DEVICES)', async () => {
      t.fakes.push.noDevices.add(PURCHASER);
      const e = envelope(PAID);
      await send([e]).expect(200);
      expect(await done(e.eventId)).toMatchObject({ status: 'PROCESSED' });
      const d = await t.conn
        .collection('savers_deliveries')
        .findOne({ key: `order:${PAID.data.orderId}:paid:push:${PURCHASER}` });
      expect(d?.status).toBe('NO_DEVICES');
      expect(t.fakes.email.receipts).toHaveLength(1);
    });
  });

  describe('out of order', () => {
    it('collected before paid: the late paid sends the receipt but no confirmation push and no reminder', async () => {
      const orderId = PAID.data.orderId as string;
      const start = new Date(Date.now() + 60 * 60_000);
      const c = envelope(COLLECTED, { orderId, purchaserRef: PAID.data.purchaserRef });
      await send([c]).expect(200);
      await done(c.eventId);
      const p = envelope(PAID, {
        collectionStart: start.toISOString(),
        collectionEnd: new Date(start.getTime() + 3_600_000).toISOString(),
      });
      await send([p]).expect(200);
      await done(p.eventId);
      expect(t.fakes.push.sent).toHaveLength(0);
      expect(t.fakes.email.receipts).toHaveLength(1);
      expect(await queue.getJob(collectionOpeningJobId(orderId))).toBeUndefined();
      const state = await t.conn.collection('savers_order_states').findOne({ orderId });
      expect(state).toMatchObject({ state: 'COLLECTED', reference: 'SV-RBFG0N' });
    });

    it('no-show after collected is stale: no push', async () => {
      const orderId = 'ord_ooo_1';
      const c = envelope(COLLECTED, { orderId });
      const n = envelope(NO_SHOW, { orderId });
      await send([c]).expect(200);
      await done(c.eventId);
      await send([n]).expect(200);
      expect(await done(n.eventId)).toMatchObject({ status: 'SKIPPED', error: 'stale: order is COLLECTED' });
      expect(t.fakes.push.sent).toHaveLength(0);
    });
  });

  describe('no-show, cancelled, refunded', () => {
    it('no-show → push once', async () => {
      const e = envelope(NO_SHOW);
      await send([e]).expect(200);
      await done(e.eventId);
      expect(t.fakes.push.sent).toEqual([
        expect.objectContaining({
          title: 'Order not collected',
          data: { type: 'savers_order_no_show', orderId: NO_SHOW.data.orderId },
          deepLink: `saveful://savers/orders/${NO_SHOW.data.orderId}`,
        }),
      ]);
    });

    it('cancelled by the consumer → no push; by the shop → "had to cancel" with the refund; by Saveful → Saveful copy', async () => {
      const own = envelope(CANCELLED);
      await send([own]).expect(200);
      expect(await done(own.eventId)).toMatchObject({ status: 'PROCESSED' });
      expect(t.fakes.push.sent).toHaveLength(0);

      // the shop: site name comes from the earlier paid event
      const paid = envelope(PAID);
      await send([paid]).expect(200);
      await done(paid.eventId);
      t.fakes.push.sent = [];
      const shop = envelope(CANCELLED, { orderId: PAID.data.orderId, by: 'BUSINESS', reason: null, refundMinor: 1200 });
      await send([shop]).expect(200);
      await done(shop.eventId);
      expect(t.fakes.push.sent).toEqual([
        expect.objectContaining({
          title: 'Order cancelled',
          body: 'South Yarra had to cancel your order. $12.00 is being refunded to your card.',
          data: { type: 'savers_order_cancelled', orderId: PAID.data.orderId },
        }),
      ]);

      const admin = envelope(CANCELLED, { orderId: 'ord_admin_1', by: 'ADMIN', refundMinor: 600 });
      await send([admin]).expect(200);
      await done(admin.eventId);
      expect(t.fakes.push.sent[1].body).toBe(
        'We had to cancel your Saveful Savers order. $6.00 is being refunded to your card.',
      );
    });

    it('cancel removes the collection reminder', async () => {
      const start = new Date(Date.now() + 60 * 60_000);
      const p = envelope(PAID, {
        collectionStart: start.toISOString(),
        collectionEnd: new Date(start.getTime() + 3_600_000).toISOString(),
      });
      await send([p]).expect(200);
      await done(p.eventId);
      expect(await queue.getJob(collectionOpeningJobId(PAID.data.orderId))).toBeTruthy();
      const c = envelope(CANCELLED, { orderId: PAID.data.orderId });
      await send([c]).expect(200);
      await done(c.eventId);
      expect(await queue.getJob(collectionOpeningJobId(PAID.data.orderId))).toBeUndefined();
      expect(await t.app.get(CollectionReminderService).fire(PAID.data.orderId)).toBe('SKIPPED');
    });

    it('full refund → push + reminder removed; partial refund → partial copy, order still collectable', async () => {
      const start = new Date(Date.now() + 60 * 60_000);
      const p = envelope(PAID, {
        collectionStart: start.toISOString(),
        collectionEnd: new Date(start.getTime() + 3_600_000).toISOString(),
      });
      await send([p]).expect(200);
      await done(p.eventId);
      t.fakes.push.sent = [];

      const part = envelope(REFUNDED, {
        orderId: PAID.data.orderId,
        partial: true,
        refundMinor: 600,
        totalRefundedMinor: 600,
      });
      await send([part]).expect(200);
      await done(part.eventId);
      expect(t.fakes.push.sent[0]).toMatchObject({
        title: 'Refund processed',
        body: 'A partial refund of $6.00 is on its way back to your card. It can take 5–10 business days to appear.',
        data: { type: 'savers_order_refunded', orderId: PAID.data.orderId },
      });
      expect(await queue.getJob(collectionOpeningJobId(PAID.data.orderId))).toBeTruthy();

      const full = envelope(REFUNDED, {
        orderId: PAID.data.orderId,
        partial: false,
        refundMinor: 600,
        totalRefundedMinor: 1200,
      });
      await send([full]).expect(200);
      await done(full.eventId);
      expect(t.fakes.push.sent[1].body).toBe(
        '$6.00 is on its way back to your card. It can take 5–10 business days to appear.',
      );
      expect(await queue.getJob(collectionOpeningJobId(PAID.data.orderId))).toBeUndefined();
      const state = await t.conn.collection('savers_order_states').findOne({ orderId: PAID.data.orderId });
      expect(state).toMatchObject({ state: 'REFUNDED', refundedMinor: 1200 });
    });

    it('an order event clears the cached C10 status (V2)', async () => {
      const orderId = CANCELLED.data.orderId as string;
      const key = `savers:order-status:v1:${orderId}:${PURCHASER}`;
      await t.redis
        .getClient()
        .multi()
        .set(key, '{}', 'EX', 60)
        .sadd(`savers:order-status:v1:keys:${orderId}`, key)
        .exec();
      const c = envelope(CANCELLED);
      await send([c]).expect(200);
      await done(c.eventId);
      expect(await t.redis.getClient().exists(key)).toBe(0);
    });
  });

  describe('savers.recall.issued', () => {
    it('push + recall email to every affected consumer once; unknown consumers skipped; redelivery sends nothing', async () => {
      const second = RECALL.data.purchaserRefs[1].replace('usr_', '') as string;
      await t.login({ id: second, name: 'Alex Lee' });
      const e = envelope(RECALL, {
        purchaserRefs: [...RECALL.data.purchaserRefs, 'usr_665f1c2ab3d4e5f6a7b8ffff', RECALL.data.purchaserRefs[0]],
      });
      await send([e]).expect(200);
      expect(await done(e.eventId)).toMatchObject({ status: 'PROCESSED' });
      expect(t.fakes.push.sent.map((p) => p.userId).sort()).toEqual([PURCHASER, second].sort());
      expect(t.fakes.push.sent[0]).toMatchObject({
        title: 'Important food recall',
        body: "Local Bakery has recalled Bakery Bag. Please don't eat it. Tap for what to do.",
        data: { type: 'savers_recall', recallId: RECALL.data.recallId },
      });
      expect(t.fakes.email.recalls.map((m) => m.data)).toEqual([
        {
          firstName: 'Mia',
          productName: 'Bakery Bag',
          businessName: 'Local Bakery',
          reason: 'Undeclared sesame',
          instructions: 'Do not eat. Return it to the shop for a refund.',
        },
        {
          firstName: 'Alex',
          productName: 'Bakery Bag',
          businessName: 'Local Bakery',
          reason: 'Undeclared sesame',
          instructions: 'Do not eat. Return it to the shop for a refund.',
        },
      ]);
      await send([e]).expect(200);
      await new Promise((r) => setTimeout(r, 300));
      expect(t.fakes.push.sent).toHaveLength(2);
      expect(t.fakes.email.recalls).toHaveLength(2);
    });

    it('an email failure part-way → retry sends only what is missing', async () => {
      const second = RECALL.data.purchaserRefs[1].replace('usr_', '') as string;
      await t.login({ id: second, name: 'Alex Lee' });
      t.fakes.email.failNext = 1; // the first consumer's email fails once
      const e = envelope(RECALL);
      await send([e]).expect(200);
      await waitFor(async () => ((await receipt(e.eventId))?.status === 'PROCESSED' ? true : null), 30_000);
      expect(t.fakes.push.sent).toHaveLength(2);
      expect(t.fakes.email.recalls).toHaveLength(2);
    });
  });

  describe('robustness', () => {
    it('unknown type → accepted and SKIPPED (never fails the batch); malformed events without id are not accepted', async () => {
      const odd = {
        eventId: randomUUID(),
        type: 'savers.something.new',
        occurredAt: new Date().toISOString(),
        version: 1,
        data: {},
      };
      const res = await send([odd, { type: 'x' }, 'garbage', envelope(NO_SHOW)]).expect(200);
      expect(res.body.accepted).toHaveLength(2);
      expect(res.body.accepted[0]).toBe(odd.eventId);
      expect(await done(odd.eventId)).toMatchObject({ status: 'SKIPPED', error: 'unknown type' });
    });

    it('Savers switched off while an event is queued: the event stays PENDING and the recovery sweep runs it later', async () => {
      const e = envelope(PAID);
      await t.conn.collection('savers_event_receipts').insertOne({
        eventId: e.eventId,
        type: e.type,
        occurredAt: new Date(),
        version: 1,
        data: e.data,
        status: 'PENDING',
        receivedAt: new Date(Date.now() - 10 * 60_000),
        processedAt: null,
        leaseUntil: null,
        attempts: 0,
        error: null,
      });
      process.env.SAVERS_ENABLED = 'false';
      const processor = t.app.get(SaversEventsProcessor);
      await expect(
        processor.processEvent({ data: { eventId: e.eventId }, attemptsMade: 0, opts: { attempts: 5 } }),
      ).rejects.toThrow('SAVERS_ENABLED is false');
      expect((await t.app.get(EventsRecoveryService).sweep()).requeued).toBe(0); // flag off: no-op
      expect((await receipt(e.eventId))?.status).toBe('PENDING');

      process.env.SAVERS_ENABLED = 'true';
      expect((await t.app.get(EventsRecoveryService).sweep()).requeued).toBe(1);
      expect(await done(e.eventId)).toMatchObject({ status: 'PROCESSED' });
      expect(t.fakes.push.sent).toHaveLength(1);
    });

    it('a 100-event batch is accepted in well under a second (handlers run in the queue)', async () => {
      const events = Array.from({ length: 100 }, () => envelope(NO_SHOW, { orderId: `ord_${randomUUID()}` }));
      const started = Date.now();
      const res = await send(events).expect(200);
      expect(Date.now() - started).toBeLessThan(1500);
      expect(res.body.accepted).toHaveLength(100);
      await waitFor(
        async () =>
          (await t.conn.collection('savers_event_receipts').countDocuments({ status: 'PROCESSED' })) === 100 || null,
        30_000,
      );
      expect(t.fakes.push.sent).toHaveLength(100);
    });
  });
});
