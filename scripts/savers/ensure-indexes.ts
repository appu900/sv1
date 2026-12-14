import * as mongoose from 'mongoose';
import { assertTestMongo, UnsafeDatabaseError } from '../assert-test-db';
import { SaversDeliverySchema } from '../../src/database/schemas/savers-delivery.schema';
import { SaversEventReceiptSchema } from '../../src/database/schemas/savers-event-receipt.schema';
import { SaversFavouriteSchema } from '../../src/database/schemas/savers-favourite.schema';
import { SaversFunnelDailySchema } from '../../src/database/schemas/savers-funnel-daily.schema';
import { SaversFunnelEventSchema } from '../../src/database/schemas/savers-funnel-event.schema';
import { SaversLocationSchema } from '../../src/database/schemas/savers-location.schema';
import { SaversOrderStateSchema } from '../../src/database/schemas/savers-order-state.schema';
import { SaversPreferencesSchema } from '../../src/database/schemas/savers-preferences.schema';
import { SaversSavingSchema } from '../../src/database/schemas/savers-saving.schema';
import { UserInventoryItemSchema } from '../../src/database/schemas/user-inventory.schema';

type Keys = Record<string, number | string>; // 1, -1 or an index type such as '2dsphere'
type Spec = { collection: string; keys: Keys; options: Record<string, unknown> };

/** Every index the Savers build declares. On the existing `userinventoryitems`, ONLY the Savers one. */
export function saversIndexSpecs(): Spec[] {
  const own: Array<[string, mongoose.Schema]> = [
    ['savers_favourites', SaversFavouriteSchema],
    ['savers_locations', SaversLocationSchema],
    ['savers_preferences', SaversPreferencesSchema],
    ['savers_event_receipts', SaversEventReceiptSchema],
    ['savers_order_states', SaversOrderStateSchema],
    ['savers_deliveries', SaversDeliverySchema],
    ['savers_savings', SaversSavingSchema],
    ['savers_funnel_events', SaversFunnelEventSchema],
    ['savers_funnel_daily', SaversFunnelDailySchema],
  ];
  const specs: Spec[] = [];
  for (const [collection, schema] of own) {
    for (const [keys, options] of schema.indexes()) {
      specs.push({ collection, keys: keys as Keys, options: { ...(options as Record<string, unknown>) } });
    }
  }
  const inv = UserInventoryItemSchema.indexes().find(
    ([, o]) => (o as { name?: string }).name === 'savers_order_line_unique',
  );
  if (!inv) throw new Error('savers_order_line_unique is not declared on UserInventoryItemSchema');
  specs.push({
    collection: 'userinventoryitems',
    keys: inv[0] as Keys,
    options: { ...(inv[1] as Record<string, unknown>) },
  });
  return specs;
}

const keyOf = (k: Keys) => JSON.stringify(Object.entries(k));

/**
 * Builds the Savers indexes ahead of a deploy (V8). ONLY creates: it never drops, changes or rebuilds an index, and
 * never touches documents. An index with the same keys already present is left alone (reported as `exists`).
 * Idempotent. Dry run by default (lists what it would create); `--apply` creates.
 *
 * It never reads .env: pass the environment explicitly, e.g.
 *   npx dotenv -e .env.test -- npx ts-node --transpile-only scripts/savers/ensure-indexes.ts [--apply]
 * A database that is not a local *_test database also needs --production-confirmed to write. Never prints the URI.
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

  const conn = await mongoose
    .createConnection(uri, { ...(dbName ? { dbName } : {}), autoIndex: false, autoCreate: false })
    .asPromise();
  let failed = 0;
  try {
    const db = conn.db!;
    const existingCollections = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name),
    );
    console.log(`database: ${db.databaseName}${isTestDb ? ' (local test db)' : ''}; ${apply ? 'APPLY' : 'dry run'}`);
    for (const s of saversIndexSpecs()) {
      const existing = existingCollections.has(s.collection) ? await db.collection(s.collection).indexes() : [];
      const label = `${s.collection} ${JSON.stringify(s.keys)}${s.options.unique ? ' unique' : ''}`;
      if (existing.some((i) => keyOf(i.key as Keys) === keyOf(s.keys))) {
        console.log(`exists   ${label}`);
        continue;
      }
      if (!apply) {
        console.log(`missing  ${label}`);
        continue;
      }
      try {
        const t0 = Date.now();
        const name = await db
          .collection(s.collection)
          .createIndex(s.keys as mongoose.mongo.IndexSpecification, s.options);
        console.log(`created  ${label} as ${name} (${Date.now() - t0} ms)`);
      } catch (e) {
        failed++;
        console.log(`FAILED   ${label}: ${(e as Error).message}`);
      }
    }
    if (!apply) console.log('dry run: nothing created (pass --apply to create)');
  } finally {
    await conn.close();
  }
  if (failed) throw new Error(`${failed} index(es) could not be created`);
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`ensure-indexes: ${err.message}`);
    process.exit(1);
  });
}
