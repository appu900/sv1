import { randomUUID } from 'crypto';
import * as fs from 'fs';
import Redis from 'ioredis';
import * as jwt from 'jsonwebtoken';
import * as mongoose from 'mongoose';
import * as path from 'path';
import { assertTestEnvironment } from '../assert-test-db';

/**
 * Load-test users for scripts/load/savers-discover.js: N users with a Redis session and a 2-hour JWT, written to
 * scripts/load/tokens.json (gitignored). LOCAL TEST DB AND REDIS ONLY (refuses anything else). Never reads .env:
 *   npx dotenv -e .env.test -- npx ts-node --transpile-only scripts/load/savers-load-users.ts [N=50]
 */
async function main(): Promise<void> {
  assertTestEnvironment(process.env);
  const n = Math.max(1, Math.min(500, Number(process.argv[2] ?? 50)));
  await mongoose.connect(process.env.MONGODB_URI!, { dbName: process.env.MONGODB_DBNAME });
  const redis = new Redis(process.env.REDIS_URL!);
  const tokens: string[] = [];
  try {
    for (let i = 0; i < n; i++) {
      const _id = new mongoose.Types.ObjectId();
      await mongoose.connection.collection('users').insertOne({
        _id,
        email: `load-${String(_id)}@example.invalid`,
        name: `Load ${i}`,
        role: 'USER',
        country: 'AU',
        passwordHash: 'x',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const sid = randomUUID();
      await redis.set(`auth:session:${sid}`, String(_id), 'EX', 7200);
      tokens.push(jwt.sign({ sub: String(_id), sid, role: 'USER' }, process.env.JWT_ACCESS_SECRET!, { expiresIn: '2h' }));
    }
    fs.writeFileSync(path.join(__dirname, 'tokens.json'), JSON.stringify(tokens));
    console.log(`savers-load-users: ${n} local test users; tokens in scripts/load/tokens.json`);
  } finally {
    redis.disconnect();
    await mongoose.disconnect();
  }
}

main().catch((e: Error) => {
  console.error(`savers-load-users: REFUSED: ${e.message}`);
  process.exit(1);
});
