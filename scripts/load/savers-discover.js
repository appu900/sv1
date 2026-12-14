/**
 * V8 load test (k6, not npm): GET /api/savers/discover with the 30 s query cache. LOCAL TEST STACK ONLY.
 *
 * Pass (MILESTONES V8): p95 < 300 ms with the cache, zero 5xx.
 * Users browse around a handful of nearby points (what the app sends: the device location rounded by sv1 to 3 dp),
 * so most requests are served from the cache and the first one per point per 30 s goes to svforb.
 *
 *   npx dotenv -e .env.test -- npx ts-node --transpile-only scripts/load/savers-load-users.ts 50   # tokens.json
 *   k6 run -e BASE_URL=http://127.0.0.1:3200 scripts/load/savers-discover.js
 */
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const TOKENS = JSON.parse(open('./tokens.json'));
const BASE = __ENV.BASE_URL || 'http://127.0.0.1:3200';
const POINTS = [
  [-37.8396, 144.9924],
  [-37.8401, 144.9931],
  [-37.8136, 144.9631],
  [-37.8452, 144.9801],
  [-37.8298, 145.0012],
];
const serverErrors = new Counter('server_errors');

export const options = {
  scenarios: {
    browse: {
      executor: 'ramping-vus',
      stages: [
        { duration: '15s', target: 50 },
        { duration: '60s', target: 50 },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    'http_req_duration{route:discover}': ['p(95)<300'],
    server_errors: ['count==0'],
    checks: ['rate>0.99'],
  },
};

export default function () {
  const token = TOKENS[(__VU - 1) % TOKENS.length];
  const [lat, lng] = POINTS[Math.floor(Math.random() * POINTS.length)];
  const page = Math.random() < 0.8 ? 1 : 2;
  const res = http.get(`${BASE}/api/savers/discover?lat=${lat}&lng=${lng}&radiusKm=5&sort=NEAREST&page=${page}`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { route: 'discover' },
  });
  if (res.status >= 500) serverErrors.add(1);
  check(res, { '200': (r) => r.status === 200 });
}
