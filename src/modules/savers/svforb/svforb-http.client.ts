import { HttpException, Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'crypto';
import { SaversConfig } from '../common/savers.config';
import { upstreamUnavailable } from '../common/savers.errors';
import { CircuitBreaker } from './circuit-breaker';
import { HMAC_HEADER, signedHeaders } from './hmac';
import { SvforbConsumer } from './svforb.types';

export type QueryValue = string | number | boolean | string[] | undefined | null;

export interface SvforbCall {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Path under the base URL, starting with `/internal/savers/…`; path params already encoded. */
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  consumer?: SvforbConsumer;
  /** Forwarded unchanged. A POST is only ever retried when it carries one (svforb then returns the same result). */
  idempotencyKey?: string;
  /** Default 4 s (checkout 8 s). */
  timeoutMs?: number;
}

export interface SvforbResult<T> {
  status: number;
  body: T;
}

export const DEFAULT_TIMEOUT_MS = 4_000;
export const CHECKOUT_TIMEOUT_MS = 8_000;
/** Extra attempts after the first, for retriable calls. */
export const MAX_RETRIES = 2;

/** Thrown inside the client for "svforb did not answer usefully" (network, timeout, 5xx without a Savers code). */
class UpstreamFailure extends Error {}

/**
 * The ONLY place in sv1 that builds svforb URLs or signs requests (ARCHITECTURE §4).
 *
 * - Signs every request with HMAC-SHA256 (`X-Saveful-*` headers), adds the consumer headers when given.
 * - Per-call timeout (4 s, checkout 8 s).
 * - Retries only idempotent calls: GET, and calls carrying an `Idempotency-Key` (same key → svforb returns the same
 *   result). Up to 2 retries with exponential backoff + jitter, each attempt freshly signed (new nonce/timestamp).
 * - Circuit breaker: 5 consecutive failures within 30 s → 503 `SAVERS_UPSTREAM_UNAVAILABLE` for 15 s.
 * - svforb answers (2xx and 4xx, and 5xx that carry a Savers `code`, e.g. 503 `SAVERS_PAYMENT_FAILED`) are passed
 *   through unchanged (status + body, CONTRACT §I). A 401 from svforb means OUR signing/keys are wrong: it is logged as
 *   an error and becomes 503 `SAVERS_UPSTREAM_UNAVAILABLE` (users never see internal auth errors).
 * - Logs method, path (no query: it can hold a location), status, duration and attempt. Never bodies, headers or keys.
 */
@Injectable()
export class SvforbHttpClient {
  private readonly logger = new Logger('SvforbClient');
  readonly breaker = new CircuitBreaker();
  /** Overridable in tests. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));
  now: () => Date = () => new Date();

  constructor(private readonly config: SaversConfig) {}

  async request<T>(call: SvforbCall): Promise<SvforbResult<T>> {
    const base = this.config.svforbBaseUrl;
    if (!base || !this.config.svforbKeyId || !this.config.svforbSecret) {
      this.logger.error(
        'svforb client is not configured (SVFORB_INTERNAL_BASE_URL / SVFORB_KEY_ID / SVFORB_HMAC_SECRET)',
      );
      throw upstreamUnavailable();
    }
    const retriable = call.method === 'GET' || !!call.idempotencyKey;
    const attempts = retriable ? MAX_RETRIES + 1 : 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (!this.breaker.allowRequest()) {
        this.logger.warn(JSON.stringify({ msg: 'svforb breaker open', method: call.method, path: call.path }));
        throw upstreamUnavailable();
      }
      try {
        const result = await this.once<T>(base, call, attempt);
        this.breaker.onSuccess();
        return result;
      } catch (err) {
        if (!(err instanceof UpstreamFailure)) {
          // A real svforb answer (passed through): svforb is up.
          this.breaker.onSuccess();
          throw err;
        }
        if (this.breaker.onFailure()) {
          this.logger.error(JSON.stringify({ msg: 'svforb breaker opened', alert: 'SAVERS_SVFORB_BREAKER_OPEN' }));
        }
        if (attempt === attempts) throw upstreamUnavailable();
        await this.sleep(backoffMs(attempt));
      }
    }
    throw upstreamUnavailable();
  }

  private async once<T>(base: string, call: SvforbCall, attempt: number): Promise<SvforbResult<T>> {
    const url = new URL(base + call.path + buildQuery(call.query));
    const pathWithQuery = url.pathname + url.search;
    const raw = call.body === undefined ? '' : JSON.stringify(call.body);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...signedHeaders({
        keyId: this.config.svforbKeyId,
        secret: this.config.svforbSecret,
        method: call.method,
        pathWithQuery,
        body: raw,
        now: this.now(),
      }),
    };
    if (raw) headers['Content-Type'] = 'application/json';
    if (call.consumer) {
      headers['X-Saveful-Consumer'] = call.consumer.ref;
      if (call.consumer.name) headers['X-Saveful-Consumer-Name'] = encodeURIComponent(call.consumer.name);
    }
    if (call.idempotencyKey) headers['Idempotency-Key'] = call.idempotencyKey;

    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), call.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, { method: call.method, headers, body: raw || undefined, signal: ctrl.signal });
      text = await res.text();
    } catch (e) {
      this.log(call, 'ERR', started, attempt, ctrl.signal.aborted ? 'timeout' : (e as Error).name);
      throw new UpstreamFailure(ctrl.signal.aborted ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
    this.log(call, res.status, started, attempt);

    const body = parseJson(text);
    if (res.ok) return { status: res.status, body: (body ?? null) as T };

    const hasCode = isRecord(body) && typeof body.code === 'string';
    if (res.status === 401) {
      this.logger.error(
        JSON.stringify({ msg: 'svforb refused our signature', alert: 'SAVERS_SVFORB_AUTH', path: call.path }),
      );
      throw upstreamUnavailable();
    }
    if (res.status >= 500 && !hasCode) throw new UpstreamFailure(`status ${res.status}`);
    if (res.status === 429 && !hasCode) throw new UpstreamFailure('429');
    // Pass through unchanged: same status, same body.
    throw new HttpException(body ?? { statusCode: res.status, message: res.statusText }, res.status);
  }

  private log(call: SvforbCall, status: number | 'ERR', started: number, attempt: number, reason?: string): void {
    const line = JSON.stringify({
      msg: 'svforb call',
      method: call.method,
      path: call.path,
      status,
      ms: Date.now() - started,
      attempt,
      ...(reason ? { reason } : {}),
    });
    if (status === 'ERR' || (typeof status === 'number' && status >= 500)) this.logger.warn(line);
    else this.logger.debug(line);
  }
}

/** Deterministic query string: keys in the given order, undefined/null/empty skipped, arrays comma-joined. */
export function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      if (v.length) params.append(k, v.join(','));
    } else if (v !== '') {
      params.append(k, String(v));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function backoffMs(attempt: number): number {
  return 100 * 2 ** (attempt - 1) + randomInt(0, 100);
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export { HMAC_HEADER };
