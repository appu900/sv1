import { DynamicModule, Global, INestApplication, Module, Provider, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { BullModule } from '@nestjs/bullmq';
import { randomUUID } from 'crypto';
import { Connection, Types } from 'mongoose';
import { WinstonModule } from 'nest-winston';
import * as winston from 'winston';
import { User, UserRole, UserSchema } from '../../../src/database/schemas/user.auth.schema';
import { JwtStrategy } from '../../../src/modules/auth/strategy/jwt.strategy';
import {
  INGREDIENT_MATCHER,
  IngredientMatch,
  RECIPE_CATALOG,
  RecipeSummaryLite,
  SAVERS_USERS,
} from '../../../src/modules/savers/integrations/ports';
import { SaversUsersAdapter } from '../../../src/modules/savers/integrations/users.adapter';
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

export interface TestFakes {
  ingredients: FakeIngredientMatcher;
  recipes: FakeRecipeCatalog;
}

/** Stands in for SaversIntegrationsModule: real user reads (Mongo), fake ingredients/recipes. */
function fakeIntegrations(fakes: TestFakes, extra: Provider[]): DynamicModule {
  @Global()
  @Module({})
  class FakeIntegrationsModule {}
  return {
    module: FakeIntegrationsModule,
    imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
    providers: [
      { provide: INGREDIENT_MATCHER, useValue: fakes.ingredients },
      { provide: RECIPE_CATALOG, useValue: fakes.recipes },
      { provide: SAVERS_USERS, useClass: SaversUsersAdapter },
      ...extra,
    ],
    exports: [
      INGREDIENT_MATCHER,
      RECIPE_CATALOG,
      SAVERS_USERS,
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
  login(opts?: { name?: string; role?: UserRole; country?: string }): Promise<{ userId: string; token: string }>;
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
  const fakes: TestFakes = { ingredients: new FakeIngredientMatcher(), recipes: new FakeRecipeCatalog() };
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
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ transform: true, forbidNonWhitelisted: false, whitelist: true }));
  await app.init();

  const conn = app.get<Connection>(getConnectionToken());
  const redis = app.get(RedisService);
  const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });

  return {
    app,
    fakes,
    conn,
    redis,
    async login({ name = 'Mia Rossi', role = UserRole.USER, country = 'AU' } = {}) {
      const _id = new Types.ObjectId();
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
    },
    async close() {
      await app.close();
    },
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
