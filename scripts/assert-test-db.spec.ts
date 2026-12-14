import {
  assertLocalTelemetry,
  assertTestEnvironment,
  assertTestMongo,
  effectiveDbName,
  UnsafeDatabaseError,
} from './assert-test-db';

describe('assert-test-db (V0 guard)', () => {
  it('accepts the local Docker test database', () => {
    expect(() =>
      assertTestMongo('mongodb://localhost:27018/sv1_test?replicaSet=rs0&directConnection=true', 'sv1_test'),
    ).not.toThrow();
    expect(() => assertTestMongo('mongodb://127.0.0.1:27019/prodcopy_test')).not.toThrow();
  });

  it.each([
    ['a cloud cluster', 'mongodb+srv://cluster0.example.mongodb.net/saveful', undefined],
    ['a remote host', 'mongodb://db.example.com:27017/sv1_test', undefined],
    ['a local db without _test', 'mongodb://localhost:27018/saveful', undefined],
    ['a local URI whose MONGODB_DBNAME is not _test', 'mongodb://localhost:27018/sv1_test', 'saveful'],
    ['a mixed host list', 'mongodb://localhost:27018,db.example.com:27017/sv1_test', undefined],
    ['no URI', undefined, undefined],
  ])('refuses %s', (_label, uri, db) => {
    expect(() => assertTestMongo(uri, db)).toThrow(UnsafeDatabaseError);
  });

  it('uses MONGODB_DBNAME over the URI path, like DatabaseModule', () => {
    expect(effectiveDbName('mongodb://localhost/a_test', 'b')).toBe('b');
    expect(effectiveDbName('mongodb://localhost:1/a_test?x=1')).toBe('a_test');
  });

  it('refuses a remote Redis', () => {
    expect(() =>
      assertTestEnvironment({
        MONGODB_URI: 'mongodb://localhost/x_test',
        REDIS_URL: 'rediss://cache.example.com:6379',
      }),
    ).toThrow(UnsafeDatabaseError);
  });

  it('the setup file has loaded .env.test (this run is against the local test DB)', () => {
    expect(() => assertTestEnvironment(process.env)).not.toThrow();
    expect(process.env.MONGODB_DBNAME).toBe('sv1_test');
  });

  describe('assertLocalTelemetry (instrumentation.ts defaults to the production collector)', () => {
    const ok = {
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://localhost:9',
    };
    it('accepts local endpoints', () => expect(() => assertLocalTelemetry(ok)).not.toThrow());
    it.each([
      [{ ...ok, OTEL_EXPORTER_OTLP_ENDPOINT: '' }],
      [{ ...ok, OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: undefined }],
      [{ ...ok, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://3.108.206.237:4318' }],
    ])('refuses %j', (env) => expect(() => assertLocalTelemetry(env)).toThrow(UnsafeDatabaseError));
  });
});
