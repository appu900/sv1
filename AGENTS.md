# sv1 — agent guide

Saveful consumer backend: NestJS 11, Mongoose/MongoDB (shared with saveful-india-web), Redis, BullMQ, SQS,
RevenueCat, Stripe (Perks), FCM + Expo push. API prefix `/api` (prod `https://backend.saveful.app/api`).
Serves the Saveful consumer app (saveful-app).

## Current work: Saveful Savers
- **Branch: all Savers work goes on `feature/savers`** (never on `main`). One commit or more per milestone, message
  `feat(savers): <milestone id> <title>`. Merge `main` into `feature/savers` regularly to stay current. `feature/savers`
  is merged to `main` only after this repo's QA milestone passes and Basir approves (see `docs/savers/README.md`).
- Start every Savers session with `docs/savers/BASE_PROMPT.md`, then your milestone in `docs/savers/MILESTONES.md` (V0–V8).
- sv1 is a **BFF** for Savers: consumer data (favourites, locations, preferences, savings, My Kitchen, notifications)
  lives here; listings, orders and payments live in svforb and are reached only through `SvforbClient` (HMAC,
  `docs/savers/ARCHITECTURE.md` §4). Events arrive at `POST /api/internal/savers/events` (CONTRACT §F/§H).
- Binding docs: `docs/savers/SPEC.md`, `ARCHITECTURE.md`, `CONTRACT.md` (§C, §F, §G, §H, §I), `TESTING.md`.
- Master copies: `~/Documents/saveful/savers-milestones/` (edit there, then `scripts/sync-docs.sh`).

## Commands (gate)
```bash
docker compose up -d        # redis (+ mongo replica set after V0)
npx tsc --noEmit
npm run lint                # NOTE: eslint --fix — review the diff
npm test
npm run test:savers         # after V0, uses .env.test + local Docker Mongo only
npm run test:e2e
```

## Rules
- **Never** connect tests, scripts or backfills to the Mongo in `.env` (production). Tests use `.env.test` and the
  `assert-test-db` guard. Never print secrets.
- Additive Mongo changes only (new collections, new enum values, sparse indexes). The same database is read by
  saveful-india-web: do not rename or remove fields.
- Use `UserRole` enum values in `@Roles(...)`, never string literals.
- Event handlers are idempotent (dedupe by `eventId`) and tolerate out-of-order events.
- No commits, pushes or branches unless asked. Ask (with a recommendation) when anything is unclear.
