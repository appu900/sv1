import * as nock from 'nock';
import * as request from 'supertest';
import { clone, fixture } from './support/fixtures';
import { bearer, createSaversTestApp, SaversTestApp } from './support/app';
import { recordFixture } from './support/record';

const SVFORB = 'http://svforb.test';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const discoverFx = fixture<Json>('internal/discover.json');
const listingFx = fixture<Json>('internal/listing.json');
const batchFx = fixture<Json>('internal/sites-batch.json');

describe('V1 discovery, offers, favourites, locations, preferences (e2e)', () => {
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

  describe('flag and auth', () => {
    it('SAVERS_ENABLED=false → every Savers route 404s like an unknown route (before auth)', async () => {
      process.env.SAVERS_ENABLED = 'false';
      const { token } = await t.login();
      for (const [method, path] of [
        ['get', '/api/savers/discover?lat=1&lng=1'],
        ['get', '/api/savers/home?lat=1&lng=1'],
        ['get', '/api/savers/favourites'],
        ['post', '/api/savers/favourites'],
        ['get', '/api/savers/locations'],
        ['put', '/api/savers/preferences'],
      ] as const) {
        const res = await http[method](path).set(bearer(token));
        expect(res.status).toBe(404);
        expect(res.body.message).toMatch(/^Cannot (GET|POST|PUT) \/api\/savers\//);
      }
      const anon = await http.get('/api/savers/discover?lat=1&lng=1');
      expect(anon.status).toBe(404);
    });

    it('needs the consumer JWT on every route', async () => {
      for (const path of ['/api/savers/discover?lat=1&lng=1', '/api/savers/favourites', '/api/savers/preferences']) {
        expect((await http.get(path)).status).toBe(401);
      }
      expect((await http.get('/api/savers/favourites').set(bearer('not-a-token'))).status).toBe(401);
    });
  });

  describe('discover + home', () => {
    it('proxies discover, adds isFavourite, caches 30 s per query (not per user)', async () => {
      const a = await t.login();
      const b = await t.login();
      await http.post('/api/savers/favourites').set(bearer(a.token)).send({ siteRef: 'site_1' }).expect(201);
      const scope = nock(SVFORB)
        .get('/api/v1/internal/savers/discover')
        .query({ lat: '-37.84', lng: '144.992', radiusKm: '5', sort: 'NEAREST' })
        .once()
        .reply(200, discoverFx.response200);

      const ra = await http
        .get('/api/savers/discover?lat=-37.8396&lng=144.9924&radiusKm=5&sort=NEAREST')
        .set(bearer(a.token))
        .expect(200);
      expect(ra.body.pagination).toEqual(discoverFx.response200.pagination);
      expect(ra.body.rows[0]).toEqual({ ...discoverFx.response200.rows[0], isFavourite: true });
      recordFixture('discover', 'response200', ra.body);

      // Same rounded point, other user: served from cache (nock allows one call), own isFavourite.
      const rb = await http
        .get('/api/savers/discover?lat=-37.83961&lng=144.99241&radiusKm=5&sort=NEAREST')
        .set(bearer(b.token))
        .expect(200);
      expect(rb.body.rows[0].isFavourite).toBe(false);
      expect(scope.isDone()).toBe(true);
      const keys = await t.redis.getClient().keys('savers:discover:*');
      expect(keys).toHaveLength(1);
      expect(keys[0]).not.toContain(a.userId);
      expect(await t.redis.getClient().ttl(keys[0])).toBeLessThanOrEqual(30);
    });

    it("favouritesOnly sends the caller's favourite siteRefs; none → empty page without calling svforb", async () => {
      const a = await t.login();
      const empty = await http
        .get('/api/savers/discover?lat=1&lng=1&favouritesOnly=true')
        .set(bearer(a.token))
        .expect(200);
      expect(empty.body).toEqual({ rows: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 } });
      await http.post('/api/savers/favourites').set(bearer(a.token)).send({ siteRef: 'site_7' }).expect(201);
      nock(SVFORB)
        .get('/api/v1/internal/savers/discover')
        .query((q) => q.siteRefs === 'site_7')
        .reply(200, discoverFx.response200);
      await http.get('/api/savers/discover?lat=1&lng=1&favouritesOnly=true').set(bearer(a.token)).expect(200);
    });

    it('validates the query (lat/lng required, radius 1–25, q ≥ 2, enums) before calling svforb', async () => {
      const { token } = await t.login();
      for (const qs of [
        '',
        'lat=1',
        'lat=1&lng=1&radiusKm=26',
        'lat=1&lng=1&q=a',
        'lat=1&lng=1&sort=CHEAPEST',
        'lat=91&lng=1',
      ]) {
        expect((await http.get(`/api/savers/discover?${qs}`).set(bearer(token))).status).toBe(400);
      }
    });

    it('passes a svforb 400 through unchanged', async () => {
      const { token } = await t.login();
      const body = { statusCode: 400, message: ['each value in categories must be one of …'], error: 'Bad Request' };
      nock(SVFORB)
        .get(/discover/)
        .reply(400, body);
      const res = await http.get('/api/savers/discover?lat=1&lng=1&categories=NOPE').set(bearer(token)).expect(400);
      expect(res.body).toEqual(body);
    });

    it('svforb down → 503 SAVERS_UPSTREAM_UNAVAILABLE', async () => {
      const { token } = await t.login();
      nock(SVFORB)
        .get(/discover/)
        .times(3)
        .reply(500);
      const res = await http.get('/api/savers/discover?lat=2&lng=2').set(bearer(token)).expect(503);
      expect(res.body.code).toBe('SAVERS_UPSTREAM_UNAVAILABLE');
    });

    it('home: up to 3 nearest offers; none → saviRecommendation', async () => {
      const { token } = await t.login();
      const four = clone(discoverFx.response200);
      four.rows = [0, 1, 2, 3].map((i: number) => ({ ...four.rows[0], id: `l${i}` }));
      nock(SVFORB)
        .get('/api/v1/internal/savers/discover')
        .query({ lat: '-37.84', lng: '144.992', radiusKm: '25', sort: 'NEAREST', page: '1', pageSize: '3' })
        .reply(200, four);
      const res = await http.get('/api/savers/home?lat=-37.8396&lng=144.9924').set(bearer(token)).expect(200);
      expect(res.body.offers).toHaveLength(3);
      expect(res.body.saviRecommendation).toBeNull();
      recordFixture('home', 'response200', res.body);

      nock(SVFORB)
        .get(/discover/)
        .reply(200, { rows: [], pagination: { page: 1, pageSize: 3, total: 0, totalPages: 0 } });
      const none = await http.get('/api/savers/home?lat=10&lng=10').set(bearer(token)).expect(200);
      expect(none.body).toEqual({
        offers: [],
        saviRecommendation: { key: 'SAVERS_HOME_NONE_NEARBY', ctaKey: 'SAVERS_EXPLORE' },
      });
      recordFixture('home', 'response200NoneNearby', none.body);
    });
  });

  describe('offer detail', () => {
    it('adds isFavourite; READY_TO_EAT → mealIdeas []', async () => {
      const { token } = await t.login();
      nock(SVFORB)
        .get(`/api/v1/internal/savers/listings/${listingFx.response200.id}`)
        .query(true)
        .reply(200, listingFx.response200);
      const res = await http
        .get(`/api/savers/offers/${listingFx.response200.id}?lat=-37.8&lng=144.9`)
        .set(bearer(token))
        .expect(200);
      expect(res.body).toEqual({ ...listingFx.response200, isFavourite: false, mealIdeas: [] });
      recordFixture('offer', 'response200', res.body);
    });

    it('INGREDIENT offer → up to 3 recipes using the resolved ingredient (C06B)', async () => {
      const { token } = await t.login();
      t.fakes.ingredients.table.set('carrots', {
        ingredientId: 'ing1',
        name: 'Carrot',
        categoryId: 'cat1',
        heroImageUrl: null,
      });
      t.fakes.recipes.rows = [1, 2, 3, 4].map((i) => ({
        id: `r${i}`,
        title: `Recipe ${i}`,
        heroImageUrl: null,
        ingredientIds: i === 2 ? ['other'] : ['ing1'],
      }));
      const item = clone(listingFx.response200);
      Object.assign(item, { kind: 'ITEM', foodType: 'INGREDIENT', name: 'Carrots' });
      nock(SVFORB).get(`/api/v1/internal/savers/listings/${item.id}`).reply(200, item);
      const res = await http.get(`/api/savers/offers/${item.id}`).set(bearer(token)).expect(200);
      recordFixture('offer', 'response200Ingredient', res.body);
      expect(res.body.mealIdeas).toEqual([
        { recipeId: 'r1', title: 'Recipe 1', heroImageUrl: null },
        { recipeId: 'r3', title: 'Recipe 3', heroImageUrl: null },
        { recipeId: 'r4', title: 'Recipe 4', heroImageUrl: null },
      ]);
      // No ingredient match → [].
      Object.assign(item, { name: 'Mystery food' });
      nock(SVFORB).get(`/api/v1/internal/savers/listings/${item.id}`).reply(200, item);
      expect((await http.get(`/api/savers/offers/${item.id}`).set(bearer(token)).expect(200)).body.mealIdeas).toEqual(
        [],
      );
    });

    it('not buyable → svforb 404 SAVERS_LISTING_NOT_AVAILABLE passes through unchanged', async () => {
      const { token } = await t.login();
      nock(SVFORB).get('/api/v1/internal/savers/listings/gone').reply(404, listingFx.response404NotAvailable);
      const res = await http.get('/api/savers/offers/gone').set(bearer(token)).expect(404);
      recordFixture('offer', 'response404NotAvailable', res.body);
      expect(res.body).toEqual(listingFx.response404NotAvailable);
    });

    it('rejects a malformed id', async () => {
      const { token } = await t.login();
      await http.get('/api/savers/offers/bad%20id!').set(bearer(token)).expect(400);
    });
  });

  describe('favourites', () => {
    it('add is idempotent and unique per (user, shop); remove; validation; unknown fields rejected', async () => {
      const { token, userId } = await t.login();
      const first = await http
        .post('/api/savers/favourites')
        .set(bearer(token))
        .send({ siteRef: 'site_1' })
        .expect(201);
      expect(first.body).toEqual({ siteRef: 'site_1', createdAt: expect.any(String) });
      recordFixture('favourites-add', 'request', { siteRef: 'site_1' });
      recordFixture('favourites-add', 'response201', first.body);
      const again = await http
        .post('/api/savers/favourites')
        .set(bearer(token))
        .send({ siteRef: 'site_1' })
        .expect(200);
      expect(again.body.createdAt).toBe(first.body.createdAt);
      // Concurrent adds still leave one row.
      await Promise.all(
        [1, 2, 3].map(() => http.post('/api/savers/favourites').set(bearer(token)).send({ siteRef: 'site_2' })),
      );
      expect(await t.conn.collection('savers_favourites').countDocuments({ siteRef: 'site_2' })).toBe(1);
      expect(await t.conn.collection('savers_favourites').countDocuments()).toBe(2);

      await http.post('/api/savers/favourites').set(bearer(token)).send({ siteRef: 'shop-1' }).expect(400);
      await http.post('/api/savers/favourites').set(bearer(token)).send({ siteRef: 'site_3', userId }).expect(400);

      await http.delete('/api/savers/favourites').set(bearer(token)).send({ siteRef: 'site_1' }).expect(204);
      await http.delete('/api/savers/favourites').set(bearer(token)).send({ siteRef: 'site_1' }).expect(204);
      expect(await t.conn.collection('savers_favourites').countDocuments()).toBe(1);
    });

    it('SHOPS tab: names + live counts from sites/batch, unknown shops greyed; other users never see them', async () => {
      const a = await t.login();
      const b = await t.login();
      for (const ref of ['site_999999', 'site_1']) {
        await http.post('/api/savers/favourites').set(bearer(a.token)).send({ siteRef: ref }).expect(201);
      }
      nock(SVFORB)
        .post(
          '/api/v1/internal/savers/sites/batch',
          (body: Json) => body.siteRefs.length === 2 && body.lat === -37.8396,
        )
        .reply(200, batchFx.response200);
      const res = await http
        .get('/api/savers/favourites?tab=SHOPS&lat=-37.8396&lng=144.9924')
        .set(bearer(a.token))
        .expect(200);
      expect(res.body.pagination).toEqual({ page: 1, pageSize: 25, total: 2, totalPages: 1 });
      const byRef = Object.fromEntries(res.body.rows.map((r: Json) => [r.siteRef, r]));
      expect(byRef.site_1).toMatchObject({ available: true, ...batchFx.response200.rows[0] });
      expect(byRef.site_999999).toMatchObject({ available: false, name: null, liveOfferCount: 0 });
      recordFixture('favourites-list', 'response200Shops', res.body);

      const other = await http.get('/api/savers/favourites').set(bearer(b.token)).expect(200);
      expect(other.body.rows).toEqual([]);
    });

    it('OFFERS tab: offers of favourite shops via discover(siteRefs); lat/lng required', async () => {
      const a = await t.login();
      await http.get('/api/savers/favourites?tab=OFFERS').set(bearer(a.token)).expect(400);
      await http.post('/api/savers/favourites').set(bearer(a.token)).send({ siteRef: 'site_1' }).expect(201);
      nock(SVFORB)
        .get('/api/v1/internal/savers/discover')
        .query((q) => q.siteRefs === 'site_1')
        .reply(200, discoverFx.response200);
      const res = await http
        .get('/api/savers/favourites?tab=OFFERS&lat=-37.8&lng=144.9')
        .set(bearer(a.token))
        .expect(200);
      expect(res.body.rows[0].isFavourite).toBe(true);
      recordFixture('favourites-list', 'response200Offers', res.body);
    });
  });

  describe('locations', () => {
    const home = { label: 'Home', address: '12 Chapel St, Windsor VIC 3181', lat: -37.8556, lng: 144.9929 };

    it('CRUD with exactly one default; other users get 404; limit 10', async () => {
      const a = await t.login();
      const b = await t.login();
      const h = await http.post('/api/savers/locations').set(bearer(a.token)).send(home).expect(201);
      expect(h.body).toMatchObject({ ...home, isDefault: true });
      recordFixture('locations', 'request', home);
      recordFixture('locations', 'response201', h.body);
      const w = await http
        .post('/api/savers/locations')
        .set(bearer(a.token))
        .send({ ...home, label: 'Work', lat: -37.81, lng: 144.96 })
        .expect(201);
      expect(w.body.isDefault).toBe(false);
      await http.patch(`/api/savers/locations/${w.body.id}`).set(bearer(a.token)).send({ isDefault: true }).expect(200);
      let list = await http.get('/api/savers/locations').set(bearer(a.token)).expect(200);
      recordFixture('locations', 'response200List', list.body);
      expect(list.body.rows.map((r: Json) => [r.label, r.isDefault])).toEqual([
        ['Home', false],
        ['Work', true],
      ]);
      const idor = await http
        .patch(`/api/savers/locations/${w.body.id}`)
        .set(bearer(b.token))
        .send({ label: 'X' })
        .expect(404);
      expect(idor.body).toEqual({
        statusCode: 404,
        code: 'SAVERS_LOCATION_NOT_FOUND',
        message: 'Saved place not found',
      });
      recordFixture('locations', 'response404NotFound', idor.body);
      await http.delete(`/api/savers/locations/${w.body.id}`).set(bearer(b.token)).expect(404);
      await http.delete(`/api/savers/locations/${w.body.id}`).set(bearer(a.token)).expect(204);
      list = await http.get('/api/savers/locations').set(bearer(a.token)).expect(200);
      expect(list.body.rows).toEqual([expect.objectContaining({ label: 'Home', isDefault: true })]);
      await http.patch(`/api/savers/locations/not-an-id`).set(bearer(a.token)).send({}).expect(400);

      for (let i = 0; i < 9; i++) await http.post('/api/savers/locations').set(bearer(a.token)).send(home).expect(201);
      const over = await http.post('/api/savers/locations').set(bearer(a.token)).send(home).expect(409);
      recordFixture('locations', 'response409Limit', over.body);
      expect(over.body.code).toBe('SAVERS_LOCATION_LIMIT');
    });

    it('stores GeoJSON [lng, lat] with a working 2dsphere index ($geoNear)', async () => {
      const a = await t.login();
      await http.post('/api/savers/locations').set(bearer(a.token)).send(home).expect(201);
      await http
        .post('/api/savers/locations')
        .set(bearer(a.token))
        .send({ ...home, label: 'Far', lat: -33.86, lng: 151.2 })
        .expect(201);
      await t.conn.collection('savers_locations').createIndex({ location: '2dsphere' });
      const near = await t.conn
        .collection('savers_locations')
        .aggregate([
          {
            $geoNear: {
              near: { type: 'Point', coordinates: [144.99, -37.85] },
              distanceField: 'd',
              maxDistance: 5000,
              spherical: true,
            },
          },
        ])
        .toArray();
      expect(near.map((n) => n.label)).toEqual(['Home']);
    });

    it('validates input', async () => {
      const { token } = await t.login();
      await http
        .post('/api/savers/locations')
        .set(bearer(token))
        .send({ ...home, lat: 100 })
        .expect(400);
      await http
        .post('/api/savers/locations')
        .set(bearer(token))
        .send({ ...home, label: '' })
        .expect(400);
      await http
        .post('/api/savers/locations')
        .set(bearer(token))
        .send({ ...home, extra: 1 })
        .expect(400);
    });
  });

  describe('preferences + last-known location', () => {
    it('defaults without writing; partial PUT; ranges enforced', async () => {
      const { token } = await t.login();
      const d = await http.get('/api/savers/preferences').set(bearer(token)).expect(200);
      expect(d.body).toEqual({
        notifyFavourites: true,
        discovery: {
          enabled: false,
          radiusKm: 5,
          categories: [],
          times: ['LUNCH', 'DINNER'],
          maxPerDay: 2,
          pausedUntil: null,
        },
        locationConsent: false,
        marketingConsent: false,
      });
      expect(await t.conn.collection('savers_preferences').countDocuments()).toBe(0);
      recordFixture('preferences', 'response200Defaults', d.body);
      const u = await http
        .put('/api/savers/preferences')
        .set(bearer(token))
        .send({ marketingConsent: true, discovery: { enabled: true, radiusKm: 10, times: ['DINNER'] } })
        .expect(200);
      expect(u.body).toMatchObject({
        marketingConsent: true,
        discovery: { enabled: true, radiusKm: 10, times: ['DINNER'], maxPerDay: 2 },
      });
      recordFixture('preferences', 'requestPut', {
        marketingConsent: true,
        discovery: { enabled: true, radiusKm: 10, times: ['DINNER'] },
      });
      recordFixture('preferences', 'response200', u.body);
      for (const bad of [
        { discovery: { radiusKm: 0 } },
        { discovery: { radiusKm: 26 } },
        { discovery: { maxPerDay: 6 } },
        { discovery: { times: ['BREAKFAST'] } },
        { discovery: { pausedUntil: 'tomorrow' } },
        { userId: 'x' },
      ]) {
        await http.put('/api/savers/preferences').set(bearer(token)).send(bad).expect(400);
      }
    });

    it('last-known location only with locationConsent; overwritten; consent off deletes it', async () => {
      const { token, userId } = await t.login();
      const denied = await http
        .post('/api/savers/locations/last-known')
        .set(bearer(token))
        .send({ lat: -37.8, lng: 144.9 })
        .expect(403);
      expect(denied.body.code).toBe('SAVERS_LOCATION_CONSENT_REQUIRED');
      recordFixture('locations-last-known', 'request', { lat: -37.8, lng: 144.9 });
      recordFixture('locations-last-known', 'response403ConsentRequired', denied.body);
      expect(await t.conn.collection('savers_preferences').countDocuments({ lastKnownLocation: { $ne: null } })).toBe(
        0,
      );

      await http.put('/api/savers/preferences').set(bearer(token)).send({ locationConsent: true }).expect(200);
      await http
        .post('/api/savers/locations/last-known')
        .set(bearer(token))
        .send({ lat: -37.8, lng: 144.9 })
        .expect(204);
      await http.post('/api/savers/locations/last-known').set(bearer(token)).send({ lat: -37.9, lng: 145 }).expect(204);
      const doc = await t.conn.collection('savers_preferences').findOne({});
      expect(String(doc!.userId)).toBe(userId);
      expect(doc!.lastKnownLocation.point.coordinates).toEqual([145, -37.9]);
      expect(doc!.lastKnownLocation.at).toBeInstanceOf(Date);

      await http.put('/api/savers/preferences').set(bearer(token)).send({ locationConsent: false }).expect(200);
      expect((await t.conn.collection('savers_preferences').findOne({}))!.lastKnownLocation).toBeNull();
    });
  });
});
