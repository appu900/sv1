import { DynamicModule, Global, INestApplication, Module, Provider, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken, getModelToken, MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { BullModule } from '@nestjs/bullmq';
import { randomUUID } from 'crypto';
import { Connection, Model, Types } from 'mongoose';
import { WinstonModule } from 'nest-winston';
import * as winston from 'winston';
import { User, UserRole, UserSchema } from '../../../src/database/schemas/user.auth.schema';
import { JwtStrategy } from '../../../src/modules/auth/strategy/jwt.strategy';
import {
  INGREDIENT_MATCHER,
  IngredientMatch,
  RECIPE_CATALOG,
  RecipeSummaryLite,
  SAVERS_EMAIL,
  SAVERS_KITCHEN,
  SAVERS_COOKING,
  SaversCooking,
  CookingSavings,
  SAVERS_PUSH,
  SAVERS_USERS,
  SaversEmail,
  SaversPush,
  SaversPushMessage,
  SaversReceiptEmail,
  SaversRecallEmail,
} from '../../../src/modules/savers/integrations/ports';
import { saversEventsBodyParser } from '../../../src/modules/savers/events/events-body';
import { EVENTS_PATH } from '../../../src/modules/savers/events/events.constants';
import { SaversUsersAdapter } from '../../../src/modules/savers/integrations/users.adapter';
import { SaversKitchenAdapter } from '../../../src/modules/savers/integrations/kitchen.adapter';
import {
  UserInventoryItem,
  UserInventoryItemDocument,
  UserInventoryItemSchema,
} from '../../../src/database/schemas/user-inventory.schema';
import type { InventoryService } from '../../../src/modules/inventory/inventory.service';
import { SaversFeaturesModule } from '../../../src/modules/savers/savers-features.module';
import { RedisModule } from '../../../src/redis/redis.module';
import { RedisService } from '../../../src/redis/redis.service';

/** Fake ingredient names → matches, settable per spec. */
export class FakeIngredientMatcher {
  readonly table = new Map<string, IngredientMatch>();
  match(name: string): Promise<IngredientMatch | null> {
    return Promise.resolve(this.table.get(name.trim().toLowerCase()) ?? null);
  }
}

export class FakeRecipeCatalog {
  rows: RecipeSummaryLite[] = [];
  summaries(): Promise<RecipeSummaryLite[]> {
    return Promise.resolve(this.rows);
  }
}

/** Records pushes; `noDevices` users get NO_DEVICES; `failNext` makes the next N sends throw (retry tests). */
export class FakePush implements SaversPush {
  sent: Array<{ userId: string } & SaversPushMessage> = [];
  noDevices = new Set<string>();
  failNext = 0;
  send(userId: string, m: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'> {
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error('push provider down'));
    }
    if (this.noDevices.has(userId)) return Promise.resolve('NO_DEVICES');
    this.sent.push({ userId, ...m });
    return Promise.resolve('SENT');
  }
  /** V6 fan-out calls, one per batch. */
  batches: Array<{ userIds: string[] } & SaversPushMessage> = [];
  sendMany(userIds: string[], m: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'> {
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error('push provider down'));
    }
    this.batches.push({ userIds: [...userIds], ...m });
    return Promise.resolve('SENT');
  }
  reset(): void {
    this.sent = [];
    this.batches = [];
    this.noDevices.clear();
    this.failNext = 0;
  }
}

export class FakeEmail implements SaversEmail {
  receipts: Array<{ email: string; data: SaversReceiptEmail }> = [];
  recalls: Array<{ email: string; data: SaversRecallEmail }> = [];
  failNext = 0;
  private maybeFail(): Promise<void> | null {
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error('smtp down'));
    }
    return null;
  }
  receipt(email: string, data: SaversReceiptEmail): Promise<void> {
    const f = this.maybeFail();
    if (f) return f;
    this.receipts.push({ email, data });
    return Promise.resolve();
  }
  recall(email: string, data: SaversRecallEmail): Promise<void> {
    const f = this.maybeFail();
    if (f) return f;
    this.recalls.push({ email, data });
    return Promise.resolve();
  }
  reset(): void {
    this.receipts = [];
    this.recalls = [];
    this.failNext = 0;
  }
}

/** Stands in for InventoryService in the real Savers kitchen adapter: records My Kitchen cache refreshes. */
export class FakeInventoryCache {
  refreshed: string[] = [];
  refreshUserCache(userId: string): Promise<void> {
    this.refreshed.push(userId);
    return Promise.resolve();
  }
}

/** Stands in for the Track figures (AnalyticsService): records the `since` asked for. */
export class FakeCooking implements SaversCooking {
  value: CookingSavings = { potentialSavedMinor: 0, meals: 0 };
  calls: Array<Date | null> = [];
  summary(_userId: string, since: Date | null): Promise<CookingSavings> {
    this.calls.push(since);
    return Promise.resolve({ ...this.value });
  }
  reset(): void {
    this.value = { potentialSavedMinor: 0, meals: 0 };
    this.calls = [];
  }
}

export interface TestFakes {
  ingredients: FakeIngredientMatcher;
  recipes: FakeRecipeCatalog;
  push: FakePush;
  email: FakeEmail;
  inventoryCache: FakeInventoryCache;
  cooking: FakeCooking;
}

/** Stands in for SaversIntegrationsModule: real user reads (Mongo), fake ingredients/recipes. */
function fakeIntegrations(fakes: TestFakes, extra: Provider[]): DynamicModule {
  @Global()
  @Module({})
  class FakeIntegrationsModule {}
  return {
    module: FakeIntegrationsModule,
    imports: [
      MongooseModule.forFeature([
        { name: User.name, schema: UserSchema },
        { name: UserInventoryItem.name, schema: UserInventoryItemSchema },
      ]),
    ],
    providers: [
      { provide: INGREDIENT_MATCHER, useValue: fakes.ingredients },
      { provide: RECIPE_CATALOG, useValue: fakes.recipes },
      { provide: SAVERS_USERS, useClass: SaversUsersAdapter },
      { provide: SAVERS_PUSH, useValue: fakes.push },
      { provide: SAVERS_EMAIL, useValue: fakes.email },
      { provide: SAVERS_COOKING, useValue: fakes.cooking },
      {
        provide: SAVERS_KITCHEN,
        inject: [getModelToken(UserInventoryItem.name)],
        useFactory: (model: Model<UserInventoryItemDocument>) =>
          new SaversKitchenAdapter(model, fakes.inventoryCache as unknown as InventoryService),
      },
      ...extra,
    ],
    exports: [
      INGREDIENT_MATCHER,
      RECIPE_CATALOG,
      SAVERS_USERS,
      SAVERS_PUSH,
      SAVERS_EMAIL,
      SAVERS_KITCHEN,
      SAVERS_COOKING,
      ...extra.map((p) => (p as { provide: unknown }).provide),
    ],
  } as DynamicModule;
}

export interface SaversTestApp {
  app: INestApplication;
  fakes: TestFakes;
  conn: Connection;
  redis: RedisService;
  /** Creates a user and returns its id and a valid Bearer token (session stored in Redis like a real login). */
  login(opts?: {
    name?: string;
    role?: UserRole;
    country?: string;
    id?: string;
  }): Promise<{ userId: string; token: string }>;
  /** Drops every savers_* collection and the users created by specs; flushes Redis DB 6. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface CreateAppOptions {
  /** Extra global providers (e.g. fake push / mail ports from V3). */
  providers?: Provider[];
  imports?: (DynamicModule | (new () => unknown))[];
  override?: (b: TestingModuleBuilder) => TestingModuleBuilder;
}

/**
 * A Nest app like production for the Savers routes: `/api` prefix, the app-wide ValidationPipe of main.ts, real JWT
 * strategy (session in Redis), local Docker Mongo + Redis from .env.test (checked by test/setup-test-env.ts).
 */
export async function createSaversTestApp(opts: CreateAppOptions = {}): Promise<SaversTestApp> {
  const fakes: TestFakes = {
    ingredients: new FakeIngredientMatcher(),
    recipes: new FakeRecipeCatalog(),
    push: new FakePush(),
    email: new FakeEmail(),
    inventoryCache: new FakeInventoryCache(),
    cooking: new FakeCooking(),
  };
  const redisUrl = new URL(process.env.REDIS_URL!);
  let builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      MongooseModule.forRoot(process.env.MONGODB_URI!, { dbName: process.env.MONGODB_DBNAME }),
      BullModule.forRoot({
        prefix: '{bull-test}',
        connection: {
          host: redisUrl.hostname,
          port: Number(redisUrl.port) || 6379,
          db: Number(redisUrl.pathname.slice(1)) || 0,
          maxRetriesPerRequest: null,
        },
      }),
      EventEmitterModule.forRoot(),
      WinstonModule.forRoot({ transports: [new winston.transports.Console({ silent: true })] }),
      RedisModule,
      PassportModule,
      fakeIntegrations(fakes, opts.providers ?? []),
      SaversFeaturesModule,
      ...(opts.imports ?? []),
    ],
    providers: [JwtStrategy],
  });
  if (opts.override) builder = opts.override(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  app.use(EVENTS_PATH, saversEventsBodyParser()); // as main.ts
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ transform: true, forbidNonWhitelisted: false, whitelist: true }));
  await app.init();
  // Listen on 127.0.0.1 ourselves: supertest would otherwise listen on [::]:<random> and connect to 127.0.0.1:<port>,
  // which on macOS can reach another local process that holds the same IPv4 port (a stray 404 in the middle of a test).
  await app.listen(0, '127.0.0.1');

  const conn = app.get<Connection>(getConnectionToken());
  const redis = app.get(RedisService);
  const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });

  return {
    app,
    fakes,
    conn,
    redis,
    async login({
      name = 'Mia Rossi',
      role = UserRole.USER,
      country = 'AU',
      id,
    }: { name?: string; role?: UserRole; country?: string; id?: string } = {}) {
      const _id = id ? new Types.ObjectId(id) : new Types.ObjectId();
      await conn.collection('users').insertOne({
        _id,
        email: `t${String(_id)}@example.invalid`,
        name,
        passwordHash: 'x',
        role,
        country,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const sid = randomUUID();
      await redis.setSession(sid, String(_id), 3600);
      return { userId: String(_id), token: jwt.sign({ sub: String(_id), sid, role }) };
    },
    async reset() {
      const cols = await conn.db!.listCollections().toArray();
      for (const c of cols) {
        if (c.name.startsWith('savers_') || c.name === 'users' || c.name === 'userinventoryitems') {
          await conn.db!.collection(c.name).deleteMany({});
        }
      }
      await redis.getClient().flushdb();
      fakes.push.reset();
      fakes.email.reset();
      fakes.cooking.reset();
      fakes.inventoryCache.refreshed = [];
    },
    async close() {
      await app.close();
    },
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
