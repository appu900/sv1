import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Types } from 'mongoose';
import * as nock from 'nock';
import * as request from 'supertest';
import { SAVERS_EVENTS_QUEUE } from '../../src/modules/savers/events/events.constants';
import { SAVERS_DISCOVERY_QUEUE } from '../../src/modules/savers/nearby/nearby.constants';
import { NearbyProcessor } from '../../src/modules/savers/nearby/nearby.processor';
import { ListingSignal, NearbyService } from '../../src/modules/savers/nearby/nearby.service';
import { clone, fixture } from './support/fixtures';
import { createSaversTestApp, SaversTestApp } from './support/app';
import { envelope, signBatch, waitFor } from './support/events';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Env = { eventId?: string; type: string; occurredAt?: string; version?: number; data: Json };

const SVFORB = 'http://svforb.test';
const API = '/api/v1/internal/savers';
const PATH = '/api/internal/savers/events';
const first = (f: string): Env => fixture<Json>(`events/${f}.json`).events[0] as Env;
const PUBLISHED = first('savers.listing.published');
const RESTOCKED = first('savers.listing.restocked');
const listingFx = fixture<Json>('internal/listing.json');

const MEL = 'Australia/Melbourne';
const SHOP = { lat: -37.8136, lng: 144.9631 };
/** ~111 m per 0.001° of latitude. */
const north = (km: number) => ({ lat: SHOP.lat + km / 111.2, lng: SHOP.lng });
/** Melbourne in December is UTC+11: 12:00 local = 01:00Z, 09:00 = 22:00Z the day before, 17:00 = 06:00Z. */
const LUNCH = new Date('2026-12-02T01:00:00Z');
const DINNER = new Date('2026-12-02T06:00:00Z');
const MORNING = new Date('2026-12-01T22:00:00Z');
const AFTERNOON = new Date('2026-12-02T03:30:00Z'); // 14:30
const END = '2026-12-02T09:00:00.000Z'; // 20:00 local

/** An IANA zone in which the real clock now reads `hour`:MM (for the full event path, which uses the real time). */
function zoneWhereNowIs(hour: number): string {
  let h = hour - new Date().getUTCHours();
  if (h < -12) h += 24;
  if (h > 14) h -= 24;
  return h === 0 ? 'Etc/GMT' : h > 0 ? `Etc/GMT-${h}` : `Etc/GMT+${-h}`;
}

describe('V6 discovery notifications matcher (e2e)', () => {
  let t: SaversTestApp;
  let http: ReturnType<typeof request>;
  let eventsQueue: Queue;
  let discoveryQueue: Queue;
  let svc: NearbyService;

  const sig = (over: Partial<ListingSignal> = {}): ListingSignal => ({
    listingId: 'lst_1',
    siteRef: 'site_1',
    ...SHOP,
    categoryKey: 'BAKERY',
    collectionEnd: END,
    siteTimezone: MEL,
    isNewRetailer: false,
    restocked: false,
    ...over,
  });
  const offer = (listingId = 'lst_1', over: Json = {}) =>
    nock(SVFORB)
      .get(`${API}/listings/${listingId}`)
      .reply(200, { ...clone(listingFx.response200), id: listingId, ...over });

  const prefs = (userId: Types.ObjectId, over: Json = {}, discovery: Json = {}) =>
    t.conn.collection('savers_preferences').insertOne({
      userId,
      notifyFavourites: true,
      discovery: {
        enabled: true,
        radiusKm: 5,
        categories: [],
        times: ['LUNCH', 'DINNER'],
        maxPerDay: 2,
        pausedUntil: null,
        ...discovery,
      },
      locationConsent: true,
      marketingConsent: true,
      lastKnownLocation: null,
      ...over,
    });
  const place = (userId: Types.ObjectId, p: { lat: number; lng: number }) =>
    t.conn.collection('savers_locations').insertOne({
      userId,
      label: 'Home',
      address: '1 Test St',
      location: { type: 'Point', coordinates: [p.lng, p.lat] },
      isDefault: true,
      createdAt: new Date(),
    });
  const lastKnown = (p: { lat: number; lng: number }, at: Date) => ({
    lastKnownLocation: { point: { type: 'Point', coordinates: [p.lng, p.lat] }, at },
  });
  /** A user who has a saved place `km` north of the shop, with these preferences. */
  const nearUser = async (km: number, over: Json = {}, discovery: Json = {}) => {
    const id = new Types.ObjectId();
    await prefs(id, over, discovery);
    await place(id, north(km));
    return String(id);
  };
  const notified = () => t.fakes.push.batches.flatMap((b) => b.userIds).sort();

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/(localhost|127\.0\.0\.1)/);
    t = await createSaversTestApp();
    http = request(t.app.getHttpServer());
    eventsQueue = t.app.get<Queue>(getQueueToken(SAVERS_EVENTS_QUEUE));
    discoveryQueue = t.app.get<Queue>(getQueueToken(SAVERS_DISCOVERY_QUEUE));
    svc = t.app.get(NearbyService);
    // The 2dsphere indexes the matcher needs (autoIndex builds them too; this makes the spec independent of timing).
    await t.conn.collection('savers_locations').createIndex({ location: '2dsphere' });
    await t.conn
      .collection('savers_preferences')
      .createIndex({ 'lastKnownLocation.point': '2dsphere' }, { sparse: true });
  });
  afterAll(async () => {
    await t?.close();
    nock.cleanAll();
    nock.enableNetConnect();
  });
  beforeEach(async () => {
    process.env.SAVERS_ENABLED = 'true';
    process.env.SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED = 'true';
    nock.cleanAll();
    await eventsQueue.obliterate({ force: true }).catch(() => undefined);
    await discoveryQueue.obliterate({ force: true }).catch(() => undefined);
    await t.reset();
  });
  afterEach(() => {
    const pending = nock.pendingMocks();
    nock.cleanAll();
    expect(pending).toEqual([]);
  });

  describe('who is matched', () => {
    it('saved places and fresh consented last-known locations within each person’s own radius', async () => {
      const inside = await nearUser(1);
      await nearUser(6); // radius 5 km
      const wide = await nearUser(6, {}, { radiusKm: 10 });
      await nearUser(30, {}, { radiusKm: 25 });
      const fresh = new Types.ObjectId();
      await prefs(fresh, lastKnown(north(2), new Date(LUNCH.getTime() - 6 * 24 * 3600e3)));
      await prefs(new Types.ObjectId(), lastKnown(north(2), new Date(LUNCH.getTime() - 8 * 24 * 3600e3))); // stale
      await prefs(new Types.ObjectId(), { locationConsent: false, ...lastKnown(north(2), LUNCH) }); // no consent
      offer();
      const r = await svc.run(sig(), 'LUNCH', LUNCH);
      expect(r).toMatchObject({ outcome: 'SENT', notified: 3 });
      expect(notified()).toEqual([inside, wide, String(fresh)].sort());
    });

    it('each preference filter: enabled, marketing consent, pause, category, time of day', async () => {
      const ok = await nearUser(1);
      await nearUser(1, {}, { enabled: false });
      await nearUser(1, { marketingConsent: false });
      await nearUser(1, {}, { pausedUntil: new Date(LUNCH.getTime() + 3600e3) });
      const pauseOver = await nearUser(1, {}, { pausedUntil: new Date(LUNCH.getTime() - 3600e3) });
      await nearUser(1, {}, { categories: ['PRODUCE'] });
      const bakery = await nearUser(1, {}, { categories: ['PRODUCE', 'BAKERY'] });
      await nearUser(1, {}, { times: ['DINNER'] });
      offer();
      await svc.run(sig(), 'LUNCH', LUNCH);
      expect(notified()).toEqual([ok, pauseOver, bakery].sort());
    });

    it('favourite shop: no radius or category, needs notifyFavourites + consent; favourites get one push, not two', async () => {
      const far = new Types.ObjectId();
      await prefs(far, {}, { enabled: false, categories: ['PRODUCE'] });
      await t.conn.collection('savers_favourites').insertOne({ userId: far, siteRef: 'site_1', createdAt: new Date() });
      const both = await nearUser(1);
      await t.conn
        .collection('savers_favourites')
        .insertOne({ userId: new Types.ObjectId(both), siteRef: 'site_1', createdAt: new Date() });
      const off = new Types.ObjectId();
      await prefs(off, { notifyFavourites: false });
      await t.conn.collection('savers_favourites').insertOne({ userId: off, siteRef: 'site_1', createdAt: new Date() });
      const noConsent = new Types.ObjectId();
      await prefs(noConsent, { marketingConsent: false });
      await t.conn
        .collection('savers_favourites')
        .insertOne({ userId: noConsent, siteRef: 'site_1', createdAt: new Date() });
      await t.conn
        .collection('savers_favourites')
        .insertOne({ userId: new Types.ObjectId(), siteRef: 'site_1', createdAt: new Date() }); // no prefs at all
      offer();
      await svc.run(sig(), 'LUNCH', LUNCH);
      expect(t.fakes.push.batches).toHaveLength(1);
      expect(t.fakes.push.batches[0]).toMatchObject({ title: 'New from Local Bakery' });
      expect(t.fakes.push.batches[0].userIds.sort()).toEqual([String(far), both].sort());
    });
  });

  describe('caps, repeats, copy', () => {
    it('daily cap (maxPerDay, shop-local day) holds across listings; the next day starts again', async () => {
      const u = await nearUser(1, {}, { maxPerDay: 2 });
      for (const id of ['lst_a', 'lst_b', 'lst_c']) {
        offer(id);
        await svc.run(sig({ listingId: id }), 'LUNCH', LUNCH);
      }
      expect(notified()).toEqual([u, u]);
      expect(await t.redis.getClient().get(`savers:notif:${u}:2026-12-02`)).toBe('2');
      offer('lst_d');
      const tomorrow = new Date(LUNCH.getTime() + 24 * 3600e3);
      await svc.run(sig({ listingId: 'lst_d', collectionEnd: '2026-12-03T09:00:00.000Z' }), 'LUNCH', tomorrow);
      expect(notified()).toEqual([u, u, u]);
    });

    it('repeat suppression: the same listing again (another slot, or back in stock) → no second push', async () => {
      await nearUser(1, {}, { maxPerDay: 5 });
      offer();
      offer();
      offer();
      await svc.run(sig(), 'LUNCH', LUNCH);
      await svc.run(sig(), 'DINNER', DINNER);
      await svc.run(sig({ restocked: true }), 'DINNER', DINNER);
      expect(t.fakes.push.batches).toHaveLength(1);
      const ttl = await t.redis.getClient().ttl('savers:notif:listing:lst_1');
      expect(ttl).toBeGreaterThan(47 * 3600);
    });

    it('copy, data and deep link: nearby, new retailer, back in stock', async () => {
      const u = await nearUser(1, {}, { maxPerDay: 5 });
      offer('lst_1');
      offer('lst_2');
      offer('lst_3');
      await svc.run(sig(), 'LUNCH', LUNCH);
      await svc.run(sig({ listingId: 'lst_2', isNewRetailer: true }), 'LUNCH', LUNCH);
      await svc.run(sig({ listingId: 'lst_3', restocked: true }), 'LUNCH', LUNCH);
      const body = 'Bakery Bag: $6.00 instead of $18.00. Collect Mon 30 Nov, 3:00 pm – 5:00 pm.';
      expect(t.fakes.push.batches).toEqual([
        {
          userIds: [u],
          title: 'Local Bakery has food to save near you',
          body,
          data: { listingId: 'lst_1', type: 'savers_offer_nearby' },
          deepLink: 'saveful://savers/offer/lst_1',
        },
        {
          userIds: [u],
          title: 'New on Saveful: Local Bakery',
          body,
          data: { listingId: 'lst_2', type: 'savers_offer_new_retailer' },
          deepLink: 'saveful://savers/offer/lst_2',
        },
        {
          userIds: [u],
          title: 'Back in stock at Local Bakery',
          body,
          data: { listingId: 'lst_3', type: 'savers_offer_restocked' },
          deepLink: 'saveful://savers/offer/lst_3',
        },
      ]);
    });

    it('offer no longer buyable (svforb 404, or none left) → nobody is told', async () => {
      await nearUser(1);
      nock(SVFORB).get(`${API}/listings/lst_1`).reply(404, listingFx.response404NotAvailable);
      expect((await svc.run(sig(), 'LUNCH', LUNCH)).outcome).toBe('GONE');
      offer('lst_1', { remaining: 0 });
      expect((await svc.run(sig(), 'LUNCH', LUNCH)).outcome).toBe('GONE');
      expect(t.fakes.push.batches).toEqual([]);
    });
  });

  describe('time windows (shop timezone)', () => {
    it('09:00 → nothing now; lunch and dinner runs queued (fixed job ids, before collection end)', async () => {
      await nearUser(1);
      const r = await svc.onListing(sig(), MORNING);
      expect(r).toEqual({ now: null, scheduled: 2 });
      const jobs = await discoveryQueue.getDelayed();
      expect(jobs.map((j) => j.id).sort()).toEqual([
        'savers-disc-lst_1-DINNER-2026-12-02',
        'savers-disc-lst_1-LUNCH-2026-12-02',
      ]);
      expect(jobs.find((j) => j.id!.includes('LUNCH'))!.opts.delay).toBe(2 * 3600e3);
      await svc.onListing(sig(), MORNING); // a second event for the same listing queues nothing new
      expect(await discoveryQueue.getDelayedCount()).toBe(2);
      expect(t.fakes.push.batches).toEqual([]);
    });

    it('12:00 → sent now, dinner queued; 14:30 → nothing until dinner; a late run outside its slot sends nothing', async () => {
      await nearUser(1, {}, { times: ['DINNER'] });
      const lunchOnly = await nearUser(1, {}, { times: ['LUNCH'] });
      offer();
      const r = await svc.onListing(sig(), LUNCH);
      expect(r.now).toMatchObject({ outcome: 'SENT', notified: 1 });
      expect(r.scheduled).toBe(1);
      expect(notified()).toEqual([lunchOnly]);
      expect((await svc.onListing(sig({ listingId: 'lst_9' }), AFTERNOON)).now).toBeNull();
      expect((await svc.run(sig(), 'LUNCH', AFTERNOON)).outcome).toBe('OUTSIDE_SLOT');
    });

    it('collection already over → nothing is matched or queued', async () => {
      expect((await svc.run(sig({ collectionEnd: '2026-12-02T00:30:00Z' }), 'LUNCH', LUNCH)).outcome).toBe('OVER');
      expect(await svc.onListing(sig({ collectionEnd: '2026-12-01T23:00:00Z' }), MORNING)).toEqual({
        now: null,
        scheduled: 0,
      });
    });

    it('a queued run sends at its slot (processor), and does nothing with the kill switch off', async () => {
      const u = await nearUser(1);
      const proc = t.app.get(NearbyProcessor);
      const tz = zoneWhereNowIs(12);
      offer();
      const job = {
        name: 'discovery-run',
        data: {
          sig: sig({ siteTimezone: tz, collectionEnd: new Date(Date.now() + 3 * 3600e3).toISOString() }),
          slot: 'LUNCH',
        },
      };
      expect(await proc.process(job as never)).toBe('SENT');
      expect(notified()).toEqual([u]);
      process.env.SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED = 'false';
      expect(await proc.process(job as never)).toBe('OFF');
    });
  });

  describe('event path', () => {
    const send = (events: unknown[]) => {
      const raw = JSON.stringify({ events });
      return http.post(PATH).set(signBatch(raw)).send(raw).expect(200);
    };
    const handled = (eventId: string) =>
      waitFor(async () => {
        const r = await t.conn.collection('savers_event_receipts').findOne({ eventId });
        return r && r.status !== 'PENDING' ? r : null;
      });

    it('savers.listing.published inside lunch (shop time) → pushed; restocked of it → suppressed', async () => {
      const u = await nearUser(1);
      const tz = zoneWhereNowIs(12);
      const end = new Date(Date.now() + 3 * 3600e3).toISOString();
      const e = envelope(PUBLISHED, { listingId: 'lst_1', siteTimezone: tz, collectionEnd: end });
      offer();
      await send([e]);
      expect((await handled(e.eventId)).status).toBe('PROCESSED');
      expect(notified()).toEqual([u]);
      expect(t.fakes.push.batches[0].title).toBe('New on Saveful: Local Bakery'); // fixture: isNewRetailer true

      const r = envelope(RESTOCKED, { listingId: 'lst_1', siteTimezone: tz, collectionEnd: end });
      offer();
      await send([r]);
      expect((await handled(r.eventId)).status).toBe('PROCESSED');
      expect(t.fakes.push.batches).toHaveLength(1);
    });

    it('kill switch off, flag off for discovery, incomplete or ended listing → SKIPPED, svforb not called', async () => {
      await nearUser(1);
      process.env.SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED = 'false';
      const off = envelope(PUBLISHED, { siteTimezone: zoneWhereNowIs(12) });
      await send([off]);
      expect(await handled(off.eventId)).toMatchObject({ status: 'SKIPPED', error: 'discovery notifications off' });
      process.env.SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED = 'true';
      const bad = envelope(PUBLISHED, { lat: 'x' });
      const over = envelope(PUBLISHED, { collectionEnd: '2020-01-01T00:00:00Z' });
      await send([bad, over]);
      expect(await handled(bad.eventId)).toMatchObject({ status: 'SKIPPED', error: 'incomplete listing' });
      expect(await handled(over.eventId)).toMatchObject({ status: 'SKIPPED', error: 'collection over' });
      expect(t.fakes.push.batches).toEqual([]);
    });
  });

  describe('scale', () => {
    it('10,000 nearby candidates: matched, gated and sent in batches of ≤ 500 in under 2 s', async () => {
      const N = 10_000;
      const prefsDocs: Json[] = [];
      const places: Json[] = [];
      for (let i = 0; i < N; i++) {
        const userId = new Types.ObjectId();
        const p = north((i % 40) / 10); // 0–3.9 km
        prefsDocs.push({
          userId,
          notifyFavourites: true,
          discovery: {
            enabled: true,
            radiusKm: 5,
            categories: [],
            times: ['LUNCH', 'DINNER'],
            maxPerDay: 2,
            pausedUntil: null,
          },
          locationConsent: true,
          marketingConsent: true,
          lastKnownLocation: i % 2 ? { point: { type: 'Point', coordinates: [p.lng, p.lat] }, at: LUNCH } : null,
        });
        if (i % 2 === 0) {
          places.push({
            userId,
            label: 'Home',
            address: 'x',
            location: { type: 'Point', coordinates: [p.lng, p.lat] },
            isDefault: true,
            createdAt: new Date(),
          });
        }
      }
      await t.conn.collection('savers_preferences').insertMany(prefsDocs);
      await t.conn.collection('savers_locations').insertMany(places);
      offer();
      const started = Date.now();
      const r = await svc.run(sig(), 'LUNCH', LUNCH);
      const ms = Date.now() - started;
      expect(r).toMatchObject({ outcome: 'SENT', nearby: N, notified: N });
      expect(t.fakes.push.batches.every((b) => b.userIds.length <= 500)).toBe(true);
      expect(t.fakes.push.batches).toHaveLength(N / 500);
      expect(new Set(notified()).size).toBe(N);

      console.log(`V6 matcher: ${N} candidates in ${ms} ms`);
      expect(ms).toBeLessThan(2_000);
    }, 60_000);

    it('hot query paths use indexes (explain)', async () => {
      const id = new Types.ObjectId();
      await prefs(id);
      await t.conn.collection('savers_favourites').insertOne({ userId: id, siteRef: 'site_1', createdAt: new Date() });
      await t.conn.collection('savers_favourites').createIndex({ siteRef: 1, userId: 1 });
      await t.conn.collection('savers_preferences').createIndex({ userId: 1 }, { unique: true });
      const plan = (x: Json): string => JSON.stringify(x.queryPlanner.winningPlan);
      const fav = await t.conn.collection('savers_favourites').find({ siteRef: 'site_1' }).explain();
      expect(plan(fav)).toContain('IXSCAN');
      const pr = await t.conn
        .collection('savers_preferences')
        .find({ userId: { $in: [id] } })
        .explain();
      expect(plan(pr)).toContain('IXSCAN');
    });
  });
});
