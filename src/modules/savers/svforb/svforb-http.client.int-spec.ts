import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nock from 'nock';
import { fixture } from '../../../../test/savers/support/fixtures';
import { SaversConfig } from '../common/savers.config';
import { canonicalString, hmacHex, sha256Hex } from './hmac';
import { SvforbApiAdapter } from './svforb.api';
import { buildQuery, SvforbHttpClient } from './svforb-http.client';

const BASE = 'http://svforb.test';
const SECRET = 'test-secret-do-not-use-in-prod';
const config = new SaversConfig({
  get: (k: string) =>
    ({
      SVFORB_INTERNAL_BASE_URL: `${BASE}/api/v1`,
      SVFORB_KEY_ID: 'SV1_2026A',
      SVFORB_HMAC_SECRET: SECRET,
    })[k],
} as unknown as ConfigService);

interface Hmac {
  secret: string;
  keyId: string;
  method: string;
  pathWithQuery: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  bodySha256: string;
  canonicalString: string;
  signature: string;
}

describe('SvforbHttpClient (V1, nock)', () => {
  let http: SvforbHttpClient;
  let api: SvforbApiAdapter;

  beforeAll(() => nock.disableNetConnect());
  afterAll(() => nock.enableNetConnect());
  beforeEach(() => {
    http = new SvforbHttpClient(config);
    http.sleep = () => Promise.resolve();
    api = new SvforbApiAdapter(http);
  });
  afterEach(() => nock.cleanAll());

  it('reproduces the shared HMAC test vector (hmac.json)', () => {
    const v = fixture<Hmac>('hmac.json');
    expect(sha256Hex(v.rawBody)).toBe(v.bodySha256);
    const canonical = canonicalString(v.method, v.pathWithQuery, v.timestamp, v.nonce, v.bodySha256);
    expect(canonical).toBe(v.canonicalString);
    expect(hmacHex(v.secret, canonical)).toBe(v.signature);
  });

  it('signs every request: key id, ms timestamp, uuid nonce, signature over the exact path+query incl. /api/v1', async () => {
    const discover = fixture<{ response200: object }>('internal/discover.json');
    let seen: Record<string, string> = {};
    let seenPath = '';
    nock(BASE)
      .get(/\/api\/v1\/internal\/savers\/discover.*/)
      .reply(function (uri) {
        seen = this.req.headers;
        seenPath = uri;
        return [200, discover.response200];
      });
    const res = await api.discover({ lat: -37.8396, lng: 144.9924, radiusKm: 5, categories: ['BAKERY', 'DAIRY'] });
    expect(res).toEqual(discover.response200);
    expect(seenPath).toBe(
      '/api/v1/internal/savers/discover?lat=-37.8396&lng=144.9924&radiusKm=5&categories=BAKERY%2CDAIRY',
    );
    expect(seen['x-saveful-key-id']).toBe('SV1_2026A');
    expect(seen['x-saveful-timestamp']).toMatch(/^\d{13}$/);
    expect(seen['x-saveful-nonce']).toMatch(/^[0-9a-f-]{36}$/);
    const expected = hmacHex(
      SECRET,
      canonicalString('GET', seenPath, seen['x-saveful-timestamp'], seen['x-saveful-nonce'], sha256Hex('')),
    );
    expect(seen['x-saveful-signature']).toBe(expected);
    expect(seen['x-saveful-consumer']).toBeUndefined(); // shared-cache call: no consumer headers
  });

  it('sends consumer headers (name URI-encoded) and the Idempotency-Key, and signs the JSON body', async () => {
    let seen: Record<string, string> = {};
    let rawBody = '';
    nock(BASE)
      .post('/api/v1/internal/savers/x', (b) => {
        rawBody = JSON.stringify(b);
        return true;
      })
      .reply(function () {
        seen = this.req.headers;
        return [201, { ok: true }];
      });
    await http.request({
      method: 'POST',
      path: '/internal/savers/x',
      body: { a: 1 },
      consumer: { ref: 'usr_665f1c2ab3d4e5f6a7b8c9d0', name: 'Zoë' },
      idempotencyKey: '3f2b7c1e-9a4d-4e2b-8c1a-5d6e7f8a9b0c',
    });
    expect(seen['x-saveful-consumer']).toBe('usr_665f1c2ab3d4e5f6a7b8c9d0');
    expect(seen['x-saveful-consumer-name']).toBe('Zo%C3%AB');
    expect(seen['idempotency-key']).toBe('3f2b7c1e-9a4d-4e2b-8c1a-5d6e7f8a9b0c');
    const expected = hmacHex(
      SECRET,
      canonicalString(
        'POST',
        '/api/v1/internal/savers/x',
        seen['x-saveful-timestamp'],
        seen['x-saveful-nonce'],
        sha256Hex(rawBody),
      ),
    );
    expect(seen['x-saveful-signature']).toBe(expected);
  });

  it('passes svforb errors through unchanged (404 SAVERS_LISTING_NOT_AVAILABLE fixture, 409 body)', async () => {
    const listing = fixture<{ response404NotAvailable: object }>('internal/listing.json');
    nock(BASE).get('/api/v1/internal/savers/listings/abc').reply(404, listing.response404NotAvailable);
    await expect(api.listing('abc')).rejects.toMatchObject({
      status: 404,
      response: listing.response404NotAvailable,
    });
    const conflict = fixture<{ response409PriceChanged: object }>('internal/checkout.json').response409PriceChanged;
    nock(BASE).post('/api/v1/internal/savers/checkout').reply(409, conflict);
    const err = await http
      .request({ method: 'POST', path: '/internal/savers/checkout', body: {}, idempotencyKey: 'k' })
      .catch((e: HttpException) => e);
    expect((err as HttpException).getStatus()).toBe(409);
    expect((err as HttpException).getResponse()).toEqual(conflict);
  });

  it('passes a 5xx that carries a Savers code through (503 SAVERS_PAYMENT_FAILED) without retrying', async () => {
    const body = { statusCode: 503, code: 'SAVERS_PAYMENT_FAILED', message: 'Payment provider unavailable' };
    const scope = nock(BASE).post('/api/v1/internal/savers/checkout').once().reply(503, body);
    await expect(
      http.request({ method: 'POST', path: '/internal/savers/checkout', body: {}, idempotencyKey: 'k' }),
    ).rejects.toMatchObject({ status: 503, response: body });
    expect(scope.isDone()).toBe(true);
  });

  it('retries a GET twice on 5xx / network errors, then 503 SAVERS_UPSTREAM_UNAVAILABLE', async () => {
    const scope = nock(BASE).get('/api/v1/internal/savers/listings/a').times(3).reply(502, 'bad gateway');
    await expect(api.listing('a')).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ code: 'SAVERS_UPSTREAM_UNAVAILABLE' }),
    });
    expect(scope.isDone()).toBe(true);
  });

  it('a GET that fails once then succeeds returns the success', async () => {
    nock(BASE).get('/api/v1/internal/savers/listings/b').replyWithError('ECONNRESET');
    nock(BASE).get('/api/v1/internal/savers/listings/b').reply(200, { id: 'b' });
    await expect(api.listing('b')).resolves.toEqual({ id: 'b' });
  });

  it('never retries a POST without an Idempotency-Key', async () => {
    const scope = nock(BASE).post('/api/v1/internal/savers/sites/batch').times(1).reply(500);
    await expect(api.sitesBatch(['site_1'])).rejects.toMatchObject({ status: 503 });
    expect(scope.isDone()).toBe(true);
    expect(nock.pendingMocks()).toEqual([]);
  });

  it('retries a POST that carries an Idempotency-Key with the SAME key and a fresh nonce', async () => {
    const keys: string[] = [];
    const nonces: string[] = [];
    nock(BASE)
      .post('/api/v1/internal/savers/orders/o1/redeem')
      .times(2)
      .reply(function () {
        keys.push(String(this.req.headers['idempotency-key']));
        nonces.push(String(this.req.headers['x-saveful-nonce']));
        return keys.length === 1 ? [500, ''] : [200, { status: 'COLLECTED' }];
      });
    await expect(
      http.request({ method: 'POST', path: '/internal/savers/orders/o1/redeem', idempotencyKey: 'same-key' }),
    ).resolves.toMatchObject({ body: { status: 'COLLECTED' } });
    expect(keys).toEqual(['same-key', 'same-key']);
    expect(new Set(nonces).size).toBe(2);
  });

  it('times out (4 s default) and treats it as a failure', async () => {
    nock(BASE).get('/api/v1/internal/savers/listings/slow').times(3).delay(300).reply(200, {});
    await expect(
      http.request({ method: 'GET', path: '/internal/savers/listings/slow', timeoutMs: 50 }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('a 401 from svforb (our keys are wrong) becomes 503 SAVERS_UPSTREAM_UNAVAILABLE', async () => {
    nock(BASE)
      .get('/api/v1/internal/savers/listings/c')
      .reply(401, { statusCode: 401, code: 'INTERNAL_AUTH_INVALID', message: 'x' });
    await expect(api.listing('c')).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ code: 'SAVERS_UPSTREAM_UNAVAILABLE' }),
    });
  });

  it('breaker: 5 consecutive failures open it (fail fast, no call made) for 15 s, then a trial call closes it', async () => {
    let now = 1_000_000;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { CircuitBreaker } = require('./circuit-breaker') as typeof import('./circuit-breaker');
    Object.assign(http, { breaker: new CircuitBreaker(undefined, () => now) });
    nock(BASE).post('/api/v1/internal/savers/sites/batch').times(5).reply(500);
    for (let i = 0; i < 5; i++) await expect(api.sitesBatch(['site_1'])).rejects.toMatchObject({ status: 503 });
    expect(http.breaker.state()).toBe('OPEN');
    // Open: no HTTP call at all (nock would throw "no match" otherwise).
    await expect(api.sitesBatch(['site_1'])).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SAVERS_UPSTREAM_UNAVAILABLE' }),
    });
    now += 15_001;
    expect(http.breaker.state()).toBe('HALF_OPEN');
    nock(BASE).post('/api/v1/internal/savers/sites/batch').reply(200, { rows: [] });
    await expect(api.sitesBatch(['site_1'])).resolves.toEqual({ rows: [] });
    expect(http.breaker.state()).toBe('CLOSED');
  });

  it('buildQuery skips empty values and comma-joins lists', () => {
    expect(buildQuery({ a: 1, b: undefined, c: '', d: ['x', 'y'], e: [] })).toBe('?a=1&d=x%2Cy');
    expect(buildQuery({})).toBe('');
  });
});
