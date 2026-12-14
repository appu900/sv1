import mongoose from 'mongoose';

/** V0: `npm run test:savers` runs against the local Docker Mongo replica set (transactions available). */
describe('local test database (V0)', () => {
  let conn: mongoose.Connection;

  beforeAll(async () => {
    conn = await mongoose
      .createConnection(process.env.MONGODB_URI!, { dbName: process.env.MONGODB_DBNAME })
      .asPromise();
  });
  afterAll(async () => {
    await conn
      .db!.collection('v0_probe')
      .drop()
      .catch(() => undefined);
    await conn.close();
  });

  it('is sv1_test on localhost, a replica set that supports transactions', async () => {
    expect(conn.db!.databaseName).toBe('sv1_test');
    expect(['localhost', '127.0.0.1']).toContain(conn.host);
    const hello = await conn.db!.admin().command({ hello: 1 });
    expect(hello.setName).toBe('rs0');
    const session = await conn.startSession();
    await session.withTransaction(async () => {
      await conn.db!.collection('v0_probe').insertOne({ ok: 1 }, { session });
    });
    await session.endSession();
    expect(await conn.db!.collection('v0_probe').countDocuments()).toBe(1);
  });
});
