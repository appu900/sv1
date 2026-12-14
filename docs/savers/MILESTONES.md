<!-- Synced copy of ~/Documents/saveful/savers-milestones/milestones/4-sv1.md. Edit the master, then run scripts/sync-docs.sh. -->

# sv1 (consumer backend) — Saveful Savers milestones

> ## svforb is live (2026-12-14)
> sv1 talks to svforb's internal API at `https://s4b.saveful.app/api/v1/internal/savers/*` (HMAC, ARCHITECTURE §4).
> Keys (secrets are in sv1's `.env` on Basir's machine, never in docs): `SVFORB_KEY_ID=SV1_2026A` (sv1 → svforb),
> `SVFORB_EVENTS_KEY_ID=SVFORB_2026A` (svforb → sv1 events). svforb holds events as PENDING until its `SV1_EVENTS_URL`
> is set, which happens when V3 is deployed. Swagger: `https://s4b.saveful.app/api/docs`.

**Owner:** backend (Basir). **Repo:** `sv1` (NestJS 11, Mongoose/MongoDB — the same database saveful-india-web
reads, Redis, BullMQ, SQS, FCM + Expo push, prefix `/api`). **Starts after:** svforb S6 (internal API + outbox) is
merged and running locally. sv1 is a **BFF**: it owns consumer-side data (favourites, saved locations,
preferences, savings, My Kitchen, notifications) and proxies listings/orders/payments to svforb over HMAC.
**sv1 never stores order money or stock** — svforb is the source of truth.
**Every V milestone ends with an API handoff** (`API_HANDOFF.md`: Swagger, `api/V<n>.md`, fixtures) for the saveful-app team.

Read before any milestone: `docs/savers/SPEC.md` (§6–§9, §14), `ARCHITECTURE.md` (§4 HMAC, §6 flows, §8 deep links),
`CONTRACT.md` (§C, §F, §G, §H, §I), `TESTING.md`, `docs/savers/BASE_PROMPT.md`.

**Rules for this repo**
- New code lives in `src/modules/savers/` (module, controllers, services, DTOs with class-validator, specs next to
  files) and new schemas in `src/database/schemas/savers-*.schema.ts`. Follow the existing module patterns
  (e.g. `perks`, `inventory`) and the existing auth (`JwtAuthGuard`, `@Roles(UserRole.USER, …)`).
- Every outbound svforb call goes through **one** `SvforbClient` (signing, timeouts, retries for GET only, error
  mapping). Errors from svforb are passed through as `{ statusCode, code, message, details }` — never rewritten.
- Event handlers are **idempotent** (dedupe by `eventId`) and tolerate out-of-order delivery.
- Do not change existing endpoints' responses. Additive Mongo changes only (new collections, new enum values).
- Never run anything against the production Mongo in `.env`; tests use the local Docker Mongo (TESTING).

## Build order and status

| # | Milestone | Needs svforb | Unblocks | Status |
|---|---|---|---|---|
| V0 | Safety, Docker Mongo, test harness, flag, two small fixes | — | everything | ✅ 2026-12-14 (`2e52625`) |
| V1 | `SvforbClient` (HMAC), discovery & offer proxy, favourites, locations, preferences | S6 | app A1–A3 | ✅ 2026-12-14 (`61f0420`) |
| V2 | Checkout, payment status, order views, cancel, acknowledge receipt | S7, S8, S9 | app A4–A6 | ✅ 2026-12-14 (`95b9cb8`) |
| V3 | Events receiver + order notifications + receipt email | S6–S9 | app push | ✅ 2026-12-14 (`2d000eb`) |
| V4 | Collection: swipe, post-collection, My Kitchen auto-add, savings records | S8 | app A6, A8 | ✅ 2026-12-14 (`1b5c4b8`) |
| V5 | Gifts & nominees, issues, ratings, saved cards | S10, S11 | app A7 | ✅ 2026-12-14 (`9142ec8`) |
| V6 | Discovery notifications matcher | S6 | app A9 | ✅ 2026-12-14 (`094c2e7`) |
| V7 | My Savings, funnel analytics capture, account deletion, deep-link redirects | S10 | app A8, india-web W1 | ✅ 2026-12-14 (`9b245fc`) |
| V8 | Hardening: contract tests, load, alerts, QA, deployment | S15 | release | ✅ 2026-12-14 (`c9302da`) |

---

## V0 — Safety, local env, harness, flag
Tasks
0. **Baseline:** run `npm test` and record the result before changing anything.
1. **Docker**: add `mongo:7` to `docker-compose.yml` as a single-node replica set (`--replSet rs0`, healthcheck runs
   `rs.initiate()` once; port 27018 to avoid clashing with a local install) so transactions work. Keep `redis:7`.
2. **Test harness**: `.env.test` (no secrets; `MONGODB_URI=mongodb://localhost:27018/sv1_test?replicaSet=rs0`,
   `REDIS_URL=redis://localhost:6379/6` (DB **6**; svforb tests use DB 5 on the same Redis), fake svforb base URL).
   Both repos' compose files bind Redis to host 6379: when svforb's stack is already up, start only sv1's `mongo`
   service (`docker compose up -d mongo`) and share that Redis, `scripts/assert-test-db.ts` (refuse to run unless
   the DB name ends with `_test` and host is localhost), scripts `test:savers` (`jest src/modules/savers`),
   `test:savers:e2e` (`jest -c test/jest-e2e.json savers`). Add `nock` (dev) for svforb HTTP mocks.
3. **Flags**: `SAVERS_ENABLED` env (default false) → `SaversEnabledGuard` returning 404 on `/api/savers/*` and
   `/api/internal/savers/*` when off. Add **`savers`** to `REDESIGN_AREAS` in `src/modules/app-config/redesign-flags.ts`
   (+ spec) so the app's Savers tab rolls out by percent / allow list / `minAppVersion` (the native build that has
   Stripe). Mirror in saveful-app `resolveFlags.ts` (app milestone A0).
4. **Fixes (small, in scope because Savers adds admin/consumer routes):**
   - `src/modules/subscription/subscription.controller.ts:95` `@Roles('admin')` → `@Roles(UserRole.ADMIN)` (the
     lowercase value never matches, so the route always returns 403). Add a spec.
   - `src/common/guards/roles.guard.ts` remove `console.log(user)` (logs user objects into production logs).
5. Docs: verify `docs/savers/` present (sync script).
Accept when `npm test` passes, `npm run test:savers` runs against Docker Mongo, and the guard refuses a non-test DB.

## V1 — SvforbClient, discovery, offers, favourites, locations, preferences
CONTRACT §C (discover, listings, sites), §G; ARCHITECTURE §4.

Tasks
1. `SvforbClient` (`src/modules/savers/svforb.client.ts`): base `SVFORB_INTERNAL_BASE_URL`, key id `SVFORB_KEY_ID`,
   secret `SVFORB_HMAC_SECRET`; headers `X-Saveful-Key-Id`, `X-Saveful-Timestamp`, `X-Saveful-Nonce` (uuid),
   `X-Saveful-Signature` (hex HMAC-SHA256 of the canonical string in ARCHITECTURE §4), `X-Saveful-Consumer`
   (= `consumerRef` = `"usr_" + user._id`). Timeouts 4 s (8 s for checkout), GET retried twice with jitter, POST
   never retried except with the same `Idempotency-Key`. Circuit breaker: after 5 consecutive failures in 30 s return
   503 `SAVERS_UPSTREAM_UNAVAILABLE` for 15 s (already in CONTRACT §I).
   Unit tests: signature matches the shared fixture in `docs/savers/contracts/fixtures/hmac.json`.
2. Schemas: `savers_favourites` `{ userId, siteRef, createdAt }` (unique userId+siteRef), `savers_locations`
   `{ userId, label, address, location: GeoJSON Point, isDefault }` (2dsphere index), `savers_preferences`
   `{ userId, notifyFavourites, discovery: { enabled, radiusKm (1–25, default 5), categories[], times[], maxPerDay
   (1–5, default 2), pausedUntil }, locationConsent, marketingConsent, lastKnownLocation {point, at} }`.
3. Endpoints (§G): `/savers/home`, `/savers/discover`, `/savers/offers/:id`, favourites (SHOPS via
   `POST /internal/savers/sites/batch`; OFFERS = live offers of favourite shops), locations CRUD, preferences,
   `locations/last-known` (only when `locationConsent`; stored with timestamp, overwritten, never history).
4. Decoration: `isFavourite` on cards; offer `mealIdeas[]` for INGREDIENT food type: resolve the item name with
   `IngredientsService.findExistingByName` (`src/modules/ingredients/ingredients.service.ts:194`), then up to 3 recipes
   from `RecipeService.findSummaries(country)` (`recipe.service.ts:306`, cached) whose ingredient ids include it.
   No match → `mealIdeas: []`. No new AI calls.
5. `/savers/home` → nearest 3 offers or `saviRecommendation` (static copy keys from C01) when none.
6. Cache: discover responses cached in Redis 30 s per (rounded lat/lng 3 dp, filters, page) — **not** per user;
   `isFavourite` applied after cache.
Also add `npm run savers:fixtures:write`: writes every §G response produced in the V-specs to
`$SAVERS_MASTER_DIR/contracts/fixtures/sv1/` (skipped when unset); run it at the end of V1, V2, V4, V5 and V7.
Accept when nock specs cover signing headers, error passthrough (svforb 409 → same 409 body), retry rules, breaker,
favourite uniqueness, 2dsphere query, consent enforcement, and cache key excludes user.

## V2 — Checkout, payment status, orders, cancel
CONTRACT §C checkout + orders, §G. SPEC R-ORD-01..11, R-ORD-20/21.
- Proxy `POST /savers/checkout`, `POST /orders/:id/payment-status`, `GET /orders?scope=`, `GET /orders/:id`,
  `GET /orders/:id/status`, cancel-preview, cancel, and **`POST /orders/:id/acknowledge-receipt`** (C11 / My Orders
  "I received my food" after a staff handover). **Every money or state POST** (checkout, cancel, collect,
  acknowledge-receipt) requires `Idempotency-Key` and forwards it.
- Account completeness (SPEC D13): sv1 has no "verified" flag. An account that exists was created through the
  existing email OTP sign-up, so email counts as verified. Checkout requires `User.name` non-empty → otherwise 403
  `SAVERS_ACCOUNT_INCOMPLETE` (already in CONTRACT §I; the app asks for a name). `X-Saveful-Consumer-Name` = first
  word of `User.name`, URI-encoded (svforb stores it as `displayName` for gifts).
- `GET /orders/:id/status` is polled every 5 s by C10: cache in Redis 2 s per order+user; invalidated by events.
Accept when specs cover idempotency forwarding on every POST, price-changed passthrough, account-incomplete,
acknowledge-receipt passthrough (`SAVERS_*` errors unchanged), and the status cache.

## V3 — Events receiver, order notifications, receipt email
CONTRACT §F, §H; SPEC §9.
1. `POST /api/internal/savers/events` with `InternalHmacGuard` (verify svforb signature + nonce in Redis 10 min).
   Body `{ events: [] }` (≤ 100). Store `savers_event_receipts { eventId (unique), type, receivedAt, processedAt,
   error }`; insert first, process, respond `{ accepted: [...] }` (a duplicate eventId is accepted without reprocessing).
   Processing goes to a BullMQ `savers-events` queue (concurrency 10, 5 attempts, exponential) so the HTTP call
   returns fast.
2. Handlers per §F table: push via `NotificationService.sendToUser(userId, title, body, data, deepLink)` with
   `data.type` = `savers_order_paid`, `savers_order_collected`, … and deep links `saveful://savers/orders/{orderId}`.
   Copy from SPEC §9 / C-screens. "Collection opening soon" = delayed BullMQ job at `collectionStart − 15 min`
   (jobId `savers-open-{orderId}`, removed on cancel/refund).
   Event → owner in sv1 (every §F type has exactly one): `savers.order.paid`, `savers.order.no_show`,
   `savers.order.cancelled`, `savers.order.refunded` (push + savings adjust in V4), `savers.recall.issued` (push +
   recall email to every purchaser, template `savers-recall`) → **V3**; `savers.order.collected`,
   `savers.order.receipt_acknowledged` → **V4**; `savers.issue.updated`, `savers.gift.updated`,
   `savers.gift.reminder_due` → **V5**; `savers.listing.published`, `savers.listing.restocked` → **V6**. An unknown
   type is stored with `skipped` (never fails the batch).
3. Receipt email via existing `EmailQueueService` + new template `savers-receipt` (business name, ABN, GST line when
   `gstRegistered`, lines, total, saving, reference, collection window in `siteTimezone`, "Issued by Saveful on behalf
   of {business}" per R-ORD-10). There is no design for this email: build it on the existing transactional email
   layout and list every string in the report for content sign-off.
   The receiver's HMAC env vars are `SVFORB_EVENTS_KEY_ID` / `SVFORB_EVENTS_HMAC_SECRET` (DEPLOYMENT).
4. `consumerRef → userId`: parse `usr_<ObjectId>`; unknown/deleted users → mark processed with `skipped`.
Accept when specs: duplicate event processed once; recall push + email to every purchaser; unknown type skipped; out-of-order (collected before paid) handled; signature failures
401 `INTERNAL_AUTH_INVALID`; push called with correct type/deep link; delayed job removed on cancel.

## V4 — Collection, post-collection, My Kitchen, savings
SPEC §8.3, §8.6 (R-PST-01..04); CONTRACT §G collect + post-collection.
1. `POST /savers/orders/:id/collect` → svforb redeem (Idempotency-Key required).
2. Add `SAVERS = 'savers'` to `InventoryItemSource` (`src/database/schemas/user-inventory.schema.ts:49`).
   On `savers.order.collected` (and `receipt_acknowledged` when `receiptAckRequired`): add each line to the
   **food recipient's** My Kitchen (`foodRecipientRef`) following the existing auto-add pattern in
   `ShoppingListKitchenService` (`src/modules/inventory/shopping-list-kitchen.service.ts`): resolve the line name with
   `IngredientsService.findExistingByName` → set `ingredientId` + that ingredient's `categoryId`; no match → no
   ingredient/category (item still added by name); expiry from `foodDate` when `foodDateType` is USE_BY or
   BEST_BEFORE, otherwise the existing `expiry-basis.ts` default; `source: 'savers'`, `saversOrderId` + `lineId` (new optional fields,
   unique sparse index on `userId+saversOrderId+lineId` so replays never duplicate). Bags: one item named as the
   listing with note "Saver Bag – check contents" (`needsManualAdd: true` in post-collection).
3. `savers_savings` `{ userId, orderId, lines, retailValueMinor, paidMinor, savedMinor, currency, collectedAt,
   kind counts }` written on collected; reversed on `savers.order.refunded` (full) or reduced (partial).
4. `GET /savers/orders/:id/post-collection` (C11/C14): celebrate saving, kitchen items added, recipes using those
   items (same lookup as V1 `mealIdeas`).
Accept when specs: gift recipient (not purchaser) gets kitchen items + savings; replay never duplicates; refund
adjusts savings; receiptAckRequired waits for acknowledgement.

## V5 — Gifts & nominees, issues, ratings, saved cards
CONTRACT §C invites/issues/ratings/payment-methods; SPEC R-GFT-01..08, R-ORD-30..36.
- Proxy invites (create/revoke/resolve/accept/decline); `resolve` works for logged-in users only (app handles
  login first); share text built from svforb `url`.
- Issues: `POST /uploads/presign` proxied (svforb owns S3 issue-photo bucket), `POST /orders/:id/issues`.
- Ratings `PUT /order-lines/:lineId/rating` (1–5).
- Saved cards list/delete proxy.
- Push handlers for `savers.gift.updated`, `savers.gift.reminder_due`, `savers.issue.updated` (push only when
  `status` is `RESOLVED`; S11c sends it on every change). Issue reasons and presign shape: `api/S11.md` (S11c).
Accept when specs cover each proxy's passthrough and the gift price never appearing in recipient responses.

## V6 — Discovery notifications matcher
SPEC §9 (consumer discovery); ARCHITECTURE §6 "Nearby notifications".
- Handler for `savers.listing.published` / `restocked`: candidates = users with `discovery.enabled`,
  `marketingConsent`, not paused, whose **saved locations or last-known location (≤ 7 days old)** are within their
  radius (`$geoNear` on `savers_locations` + `savers_preferences.lastKnownLocation`, both 2dsphere), category match
  (empty = all), inside allowed times in the **site timezone** (lunch 11:00–13:30, dinner 16:30–19:00), under
  `maxPerDay` (Redis counter `savers:notif:{userId}:{yyyy-mm-dd}`), not already notified for this listing (Redis set,
  48 h TTL). Favourite shop new listing uses `notifyFavourites` and bypasses radius.
- Fan-out in batches of 500 through `NotificationProducer.enqueueBatches` (`src/modules/notification/notification.producer.ts:86`); deep link `saveful://savers/offer/{id}`.
- Kill switch env `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED`.
Accept when specs cover each filter, the daily cap, repeat suppression, timezone windows, and 10k-candidate batch
performance (< 2 s matching on local Docker).

## V7 — My Savings, funnel analytics capture, account deletion, deep-link redirects
- `GET /savers/savings?period=WEEK|MONTH|YEAR|ALL` from `savers_savings` (aggregation pipeline) + `cooking` from the
  existing Track food-saved figures (read the current Track summary service; do not recompute differently).
- Account deletion: in `AuthService.deleteAccount` (`src/modules/auth/auth.service.ts:683`) call svforb
  `POST /internal/savers/consumers/anonymise` **before** deleting the user; if svforb is down, enqueue a retry job
  (deletion still proceeds); delete `savers_*` documents for the user.
- Add `savers` destinations to `APP_DEEP_LINK_PATHS` (`/savers`, `/savers/orders`) for email links.
- **Funnel capture (SPEC R-RPT-13, brief §25):** schema `savers_funnel_events` (fields per R-RPT-13; indexes
  `{type, at}`, `{userId, at}`, TTL 400 days on `at`) written by the proxies themselves (discover → `DISCOVER_VIEWED`,
  offer → `LISTING_VIEWED`, checkout → `CHECKOUT_STARTED`, `savers.order.paid` → `ORDER_PAID`) plus
  `POST /api/savers/events` `{ type: SAVERS_TAB_OPENED|NOTIFICATION_OPENED, notificationType?, listingId?, source }`
  from the app (rate-limited 60/min/user). Writes are fire-and-forget (never fail the user request). A nightly job
  writes `savers_funnel_daily { date (Australia/Melbourne), market, visitors, discoverUsers, listingViewers,
  checkoutStarters, purchasers, notificationOpens, notificationPurchases }`.
Accept when savings totals equal the sum of collected orders minus refunds in specs, and deletion calls anonymise
(nock) and survives svforb failure; funnel specs: each proxy writes its event, a failing write doesn't fail the
request, and the daily rollup matches a seeded event set.

## V8 — Hardening & release
- Contract tests: every §G response shape validated against `docs/savers/contracts/fixtures/sv1/*.json` (written since V1);
  every svforb mock in nock uses `docs/savers/contracts/fixtures/internal/*.json` (same files svforb's contract tests produce).
- Local end-to-end with svforb Docker + sv1 Docker: TESTING E-scenarios touching consumers (purchase → paid push →
  swipe → kitchen + savings → refund adjusts).
- Load: discover p95 < 300 ms with cache (k6 script in `scripts/load/savers-discover.js`, local only).
- Alerts: event queue failed jobs > 0 for 10 min; svforb breaker open; event lag (occurredAt → processed) > 2 min.
- `docs/savers/DEPLOYMENT.md`: env vars (`SAVERS_ENABLED`, `SVFORB_INTERNAL_BASE_URL`, `SVFORB_KEY_ID`,
  `SVFORB_HMAC_SECRET`, `SVFORB_EVENTS_KEY_ID`, `SVFORB_EVENTS_HMAC_SECRET`, `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED`),
  index creation before deploy, rollout order (svforb → sv1 → app OTA flag).
