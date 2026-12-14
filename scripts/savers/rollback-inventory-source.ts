import * as mongoose from 'mongoose';
import { assertTestMongo, UnsafeDatabaseError } from '../assert-test-db';
import {
  InventoryItemSource,
  UserInventoryItem,
  UserInventoryItemSchema,
} from '../../src/database/schemas/user-inventory.schema';

/**
 * Emergency rollback helper for Savers V4 (My Kitchen).
 *
 * V4 adds the inventory source value `savers`. A build older than V4 does not know that value, and Mongoose
 * validates every path on `doc.save()`, so the old build cannot discard, partly discard or consume a Savers item.
 * The preferred rollback is the flag (SAVERS_ENABLED=false) on the NEW build. If the build itself must be rolled
 * back, run this first: it sets `source` to `manual` on Savers items. The optional saversOrderId / saversLineId /
 * saversNote fields stay, so nothing is lost and the unique (userId, saversOrderId, saversLineId) index still stops
 * duplicates if the new build comes back (it reads those fields, not `source`).
 *
 * Idempotent. Dry run by default: pass --apply to write.
 * It never reads .env: pass the environment explicitly, e.g.
 *   npx dotenv -e .env.test -- npx ts-node --transpile-only scripts/savers/rollback-inventory-source.ts [--apply]
 * A database that is not a local *_test database also needs --production-confirmed.
 * Never prints the Mongo URI.
 */
async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DBNAME || undefined;
  const apply = process.argv.includes('--apply');
  const productionConfirmed = process.argv.includes('--production-confirmed');
  if (!uri) throw new Error('MONGODB_URI is not set');

  let isTestDb = true;
  try {
    assertTestMongo(uri, dbName);
  } catch (err) {
    if (!(err instanceof UnsafeDatabaseError)) throw err;
    isTestDb = false;
  }
  if (!isTestDb && apply && !productionConfirmed) {
    throw new Error('not a local *_test database: add --production-confirmed to write to it');
  }

  await mongoose.connect(uri, dbName ? { dbName } : {});
  try {
    const Items = mongoose.model(UserInventoryItem.name, UserInventoryItemSchema);
    const filter = { source: InventoryItemSource.SAVERS };
    const matching = await Items.countDocuments(filter);
    console.log(`savers inventory items with source=savers: ${matching}${isTestDb ? ' (local test db)' : ''}`);
    if (!apply) {
      console.log('dry run: nothing written (pass --apply to write)');
      return;
    }
    const res = await Items.collection.updateMany(filter, { $set: { source: InventoryItemSource.MANUAL } });
    console.log(`updated ${res.modifiedCount} item(s) to source=manual`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err: Error) => {
  console.error(`rollback-inventory-source: ${err.message}`);
  process.exit(1);
});
