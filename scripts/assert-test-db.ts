/**
 * Refuses to continue unless the Mongo that sv1 would use is a local test database:
 * host localhost/127.0.0.1 and the EFFECTIVE database name ends with `_test`.
 *
 * The effective name is MONGODB_DBNAME when set (DatabaseModule passes it as `dbName`, which wins over the URI path),
 * else the URI path. Run before anything that writes to a database and from every Savers test setup file.
 * Never prints the URI: on failure it names only the rule that was broken.
 *
 * `allowPort` lets the production-copy check (its own local container) pass the same rules on another port.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

export class UnsafeDatabaseError extends Error {}

export function effectiveDbName(uri: string, dbNameEnv?: string): string {
  if (dbNameEnv && dbNameEnv.trim()) return dbNameEnv.trim();
  const afterHosts = uri.replace(/^mongodb(\+srv)?:\/\/[^/]*/, '');
  return decodeURIComponent(afterHosts.replace(/^\//, '').split('?')[0] ?? '');
}

export function assertTestMongo(uri: string | undefined, dbNameEnv?: string): void {
  if (!uri) throw new UnsafeDatabaseError('MONGODB_URI is not set');
  if (!/^mongodb:\/\//.test(uri)) {
    throw new UnsafeDatabaseError('MONGODB_URI must be a plain mongodb:// URI (no +srv, no cloud cluster)');
  }
  const hostPart = uri.replace(/^mongodb:\/\//, '').split('/')[0] ?? '';
  const hostList = hostPart.includes('@') ? hostPart.split('@').pop()! : hostPart;
  const hosts = hostList.split(',').map((h) => h.replace(/:\d+$/, '').replace(/^\[|\]$/g, ''));
  if (hosts.length === 0 || hosts.some((h) => !LOCAL_HOSTS.has(h))) {
    throw new UnsafeDatabaseError('MONGODB_URI host must be localhost or 127.0.0.1');
  }
  const db = effectiveDbName(uri, dbNameEnv);
  if (!db.endsWith('_test')) {
    throw new UnsafeDatabaseError('the Mongo database name (MONGODB_DBNAME or URI path) must end with _test');
  }
}

export function assertTestRedis(url: string | undefined): void {
  if (!url) return; // RedisService then uses REDIS_HOST (default 127.0.0.1)
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeDatabaseError('REDIS_URL is not a valid URL');
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) throw new UnsafeDatabaseError('REDIS_URL host must be localhost or 127.0.0.1');
}

export function assertTestEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  assertTestMongo(env.MONGODB_URI, env.MONGODB_DBNAME);
  assertTestRedis(env.REDIS_URL);
  if (!env.REDIS_URL && env.REDIS_HOST && !LOCAL_HOSTS.has(env.REDIS_HOST)) {
    throw new UnsafeDatabaseError('REDIS_HOST must be localhost or 127.0.0.1');
  }
  assertLocalTelemetry(env);
}

/**
 * src/instrumentation.ts exports traces and logs to the PRODUCTION OpenTelemetry collector when the endpoints are
 * empty, so a local run must point both endpoints at this machine.
 */
export function assertLocalTelemetry(env: NodeJS.ProcessEnv = process.env): void {
  for (const key of ['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT']) {
    let host = '';
    try {
      host = new URL(env[key] ?? '').hostname;
    } catch {
      /* empty or invalid → refused below */
    }
    if (!LOCAL_HOSTS.has(host))
      throw new UnsafeDatabaseError(`${key} must be set to a local URL (empty means the production collector)`);
  }
}

if (require.main === module) {
  try {
    assertTestEnvironment();
    console.log('assert-test-db: OK (local test database)');
  } catch (err) {
    console.error(`assert-test-db: REFUSED: ${(err as Error).message}`);
    process.exit(1);
  }
}
