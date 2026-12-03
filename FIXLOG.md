# Fix Log (`hardening` branch)

Record of each fix applied during hardening. Every entry documents the issue, the files changed, and how it was tested.

---

## Baseline (2026-12-01)

- **Branch:** `hardening` (branched from `shreya`)
- **Environment:** Windows, Node `v24.21.0`, npm `11.19.0`
- **Dependencies:** `npm install` passed (`up to date, audited 859 packages`); 29 audit vulnerabilities (3 low, 12 moderate, 12 high, 2 critical); 4 `allowScripts` install-script warnings (`@nestjs/core`, `@prisma/client`, `@prisma/engines`, `prisma`).
- **Builds:**
  - `@boi-hat/shared-types` + `@boi-hat/api` (`npm run build`): **PASS**
  - `@boi-hat/web` (`npm --workspace=@boi-hat/web run build`): **PASS** (16/16 static pages generated, Next.js type/lint check passed)
- **Tests:**
  - `apps/api` (`npm --workspace=@boi-hat/api run test`): **PASS** — 14/14 test suites, 77/77 tests (with `ts-jest` `.js` warning on `packages/shared-types/dist/index.js` and Jest worker force-exit / open-handles warning).
  - `apps/web`: **NO UNIT TESTS** (no `test` script or `.test.*`/`.spec.*` files; no ESLint config file for `next lint`).
  - Root E2E (`npm run test:e2e` / `e2e/marketplace.spec.ts`): **FAIL** — `Cannot find module '@playwright/test'` (`@playwright/test` missing from `package.json` devDependencies).

---

## Fixes

### [FIX-001] Remove legacy phone-OTP routes, hardcoded phone numbers/OTP `123456`, and phone-based admin seed
- **Issue:** Legacy `POST /auth/otp/request` and `POST /auth/otp/verify` routes allowed authentication bypass with hardcoded phone numbers (`+8801700000000`, etc.) and hardcoded OTP `123456`. Admin seeding depended on a hardcoded phone number (`+8801700000000`) and default email fallback instead of `ADMIN_EMAIL` env var only.
- **Files Changed:**
  - `apps/api/src/modules/auth/auth.controller.ts`
  - `apps/api/src/modules/auth/auth.service.ts`
  - `apps/api/src/modules/auth/dto/auth.dto.ts`
  - `apps/api/prisma/seed/seed-admin.ts`
  - `apps/api/prisma/seed/seed.ts`
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
  - `apps/api/src/modules/auth/auth.service.spec.ts`
  - `apps/api/src/test/e2e-flow.spec.ts`
  - `apps/api/src/modules/ads/ads.spec.ts`, `couriers/couriers.spec.ts`, `payments/payments.spec.ts`, `reviews/reviews.spec.ts`, `wallet/wallet.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts` (confirmed `POST /auth/otp/request` and `POST /auth/otp/verify` return `404`; confirmed `seed-admin.ts` and `seed.ts` contain no `+8801700000000` or `'123456'` and require `ADMIN_EMAIL`), plus full `npm --workspace=@boi-hat/api run test` (15/15 suites, 88/88 tests passed).

### [FIX-002] Strict whitelist DTO for `PATCH /users/me` + global `ValidationPipe`
- **Issue:** `PATCH /users/me` accepted an untyped plain object body and forwarded it directly to `db.updateUser`, enabling mass assignment / privilege escalation (`role`, `is_banned`, `token_version`).
- **Files Changed:**
  - `apps/api/src/modules/users/dto/update-me.dto.ts` (new)
  - `apps/api/src/modules/users/users.controller.ts`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts` under global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`: verified whitelisted fields (`name`, `city`) succeed with `200`, while `role`, `is_banned`, and `token_version` are rejected with `400` and never persisted.

### [FIX-003] Never return `dev_otp`/`dev_code` in production; default `OTP_DEV_MODE` to `'false'`
- **Issue:** Legacy phone OTP defaulted `OTP_DEV_MODE` to `'true'` and `docker-compose.yml` defaulted `OTP_DEV_MODE` to `true`, risking OTP disclosure in production responses.
- **Files Changed:**
  - `apps/api/src/modules/auth/auth.service.ts`
  - `docker-compose.yml`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts`: verified `requestSignupCode` and `requestLoginCode` return neither `dev_code` nor `dev_otp` when `NODE_ENV=production` even with `ALLOW_DEV_CODE=true` and `OTP_DEV_MODE=true`; verified `docker-compose.yml` defaults `OTP_DEV_MODE` to `false`.

### [FIX-004] Remove all hardcoded JWT secret fallbacks & fail at startup if missing or < 32 chars
- **Issue:** `JwtStrategy`, `AuthService`, and `docker-compose.yml` had hardcoded JWT secret fallbacks, and `env.validation.ts` only validated JWT secret length in production.
- **Files Changed:**
  - `apps/api/src/common/jwt.strategy.ts`
  - `apps/api/src/modules/auth/auth.service.ts`
  - `apps/api/src/common/env.validation.ts`
  - `docker-compose.yml`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts`: verified `JwtStrategy`, `AuthService`, and `validateEnvironmentOrExit()` fail when JWT secrets are missing or `< 32` chars (including in development), and verified `docker-compose.yml` has no hardcoded JWT secret fallbacks.

### [FIX-005] Revocable refresh tokens, `token_version` checks in JWT strategy & refresh, logout revocation, and refresh token rotation
- **Issue:** Neither `JwtStrategy` nor `AuthService.refreshToken` checked `token_version`, `POST /auth/logout` did not revoke tokens server-side, and refresh tokens were not rotated on use.
- **Files Changed:**
  - `apps/api/src/common/database.service.ts` (`incrementTokenVersion` + `token_version: 1` on seeded users)
  - `apps/api/src/common/jwt.strategy.ts`
  - `apps/api/src/modules/auth/auth.service.ts`
  - `apps/api/src/modules/auth/auth.controller.ts`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts`: verified `POST /auth/logout` increments `token_version` and invalidates both prior access tokens (`GET /users/me` -> `401`) and refresh tokens (`POST /auth/refresh` -> `401`), and verified `POST /auth/refresh` rotates tokens and rejects reuse of the previous refresh token (`401`).

### [FIX-006] Stop trusting `x-forwarded-for` directly for rate limiting; configure Express `trust proxy` via env
- **Issue:** `AuthController.extractClientIp` parsed `req.headers['x-forwarded-for']` directly, allowing trivial rate-limit bypass via spoofed headers.
- **Files Changed:**
  - `apps/api/src/modules/auth/auth.controller.ts`
  - `apps/api/src/main.ts` (`TRUST_PROXY` env configuration)
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts`: verified a spoofed `X-Forwarded-For: 1.2.3.4` header is ignored when `trust proxy` is disabled and `req.ip` is passed to rate-limiting instead.

### [FIX-007] Fix `RefreshTokenDto` so `refreshToken` is `@IsOptional()` and cookie is used on empty body
- **Issue:** `RefreshTokenDto.refreshToken` had `@IsString()` without `@IsOptional()`, causing `POST /auth/refresh` with an empty JSON body `{}` and an `HttpOnly` `refreshToken` cookie to fail validation with `400 Bad Request`.
- **Files Changed:**
  - `apps/api/src/modules/auth/dto/auth.dto.ts`
  - `apps/api/src/modules/auth/auth.controller.ts`
  - `apps/api/src/modules/auth/auth.security.spec.ts`
- **How It Was Tested:** TDD red/green in `auth.security.spec.ts`: verified `POST /auth/refresh` with `{}` body and `Cookie: refreshToken=<token>` succeeds (`200`) under `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` and returns rotated tokens.


### [FIX-008] Disable `/payments/mock/complete` in production and enforce auth + ownership in non-production
- **Issue:** `POST /payments/mock/complete` was publicly accessible with no authentication, no ownership check, and remained active even when `NODE_ENV=production`, allowing anyone to mark arbitrary payments as `paid`.
- **Files Changed:**
  - `apps/api/src/modules/payments/payments.controller.ts`
  - `apps/api/src/modules/payments/payments.service.ts`
  - `apps/api/src/modules/payments/sslcommerz.provider.ts`
  - `apps/api/src/modules/payments/dto/payments.dto.ts` (new)
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/payments/payments.security.spec.ts` (new)
- **How It Was Tested:** TDD red/green in `payments.security.spec.ts`: verified unauthenticated calls return `401`, non-owner calls return `403`, and calls under `NODE_ENV=production` return `404` even for a valid owned transaction.

### [FIX-009] Real SSLCommerz session creation + server-side Order Validation API (`val_id`) & idempotency
- **Issue:** `SslCommerzProvider.initPayment` never called SSLCommerz's session creation API, and `handleWebhook` blindly trusted client-supplied `status` (and `/sslcommerz/success` hardcoded `status: 'VALID'`) without calling SSLCommerz's Order Validation API or verifying `tran_id`, `amount`, and `currency`.
- **Files Changed:**
  - `apps/api/src/modules/payments/sslcommerz.provider.ts`
  - `apps/api/src/modules/payments/payments.service.ts`
  - `apps/api/src/modules/payments/payments.controller.ts`
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/payments/payments.security.spec.ts`
  - `apps/api/src/modules/payments/payments.spec.ts`
- **How It Was Tested:** TDD red/green in `payments.security.spec.ts` and `payments.spec.ts`: verified missing `val_id`, amount mismatch, and currency mismatch return `400`; verified client-supplied `status` is ignored in favor of server-side `validateOrder(val_id)`; verified duplicate IPN calls are idempotent and do not re-run validation or double-credit.

### [FIX-010] Compute payment amount on the server from Order / feature package and verify ownership
- **Issue:** `PaymentsService.initPayment` trusted client-supplied `dto.amount` and did not verify that the authenticated user owned the target Order or Book.
- **Files Changed:**
  - `apps/api/src/modules/payments/payments.service.ts`
  - `apps/api/src/modules/payments/dto/payments.dto.ts`
  - `apps/api/src/modules/payments/payments.security.spec.ts`
  - `apps/api/src/modules/payments/payments.spec.ts`
- **How It Was Tested:** TDD red/green in `payments.security.spec.ts`: verified `amount: 1` from the client is ignored and replaced by `order.total_amount` or `AD_PACKAGES` server price (`35` BDT for `FEATURED_5D`), and verified non-owners receive `403 Forbidden`.

### [FIX-011] Prevent open redirect on payment callbacks
- **Issue:** `POST /payments/sslcommerz/success` redirected directly to `payload.redirect_url`, allowing attackers to redirect users to arbitrary external phishing domains.
- **Files Changed:**
  - `apps/api/src/modules/payments/sslcommerz.provider.ts` (`getWhitelistedFrontendOrigin`, `buildSafeFrontendRedirectUrl`)
  - `apps/api/src/modules/payments/payments.service.ts`
  - `apps/api/src/modules/payments/payments.controller.ts`
  - `apps/api/src/modules/payments/payments.security.spec.ts`
- **How It Was Tested:** TDD red/green in `payments.security.spec.ts`: verified `POST /payments/sslcommerz/success` with `redirect_url: 'https://evil.example.com/phish'` ignores it and redirects (`302`) strictly to the whitelisted frontend origin (`https://boihat.com/orders?payment=success&tran_id=...`).

### [FIX-012] Require authentication and ownership on `GET /payments/status/:tranId`
- **Issue:** `GET /payments/status/:tranId` had no authentication guard or ownership check, exposing payment records and raw gateway payloads to anyone who guessed or obtained a `tranId`.
- **Files Changed:**
  - `apps/api/src/modules/payments/payments.controller.ts`
  - `apps/api/src/modules/payments/payments.service.ts`
  - `apps/api/src/modules/payments/payments.security.spec.ts`
  - `apps/api/src/modules/payments/payments.spec.ts`
- **How It Was Tested:** TDD red/green in `payments.security.spec.ts`: verified unauthenticated requests return `401`, non-owner requests return `403`, and owner requests return `200`.


### [FIX-013] Courier webhook signature/secret verification per provider & admin-only mock simulate (disabled in production)
- **Issue:** Pathao, Steadfast, and RedX webhook handlers bypassed signature verification (always returning `true` in non-live mode or unconditionally), and `POST /couriers/mock/simulate` was unauthenticated and active in production.
- **Files Changed:**
  - `apps/api/src/modules/couriers/providers/pathao.provider.ts`
  - `apps/api/src/modules/couriers/providers/steadfast.provider.ts`
  - `apps/api/src/modules/couriers/providers/redx.provider.ts`
  - `apps/api/src/modules/couriers/couriers.controller.ts`
  - `apps/api/src/modules/couriers/couriers.service.ts`
  - `apps/api/src/modules/orders/orders-couriers.security.spec.ts` (new)
  - `apps/api/src/modules/couriers/couriers.spec.ts`
- **How It Was Tested:** TDD red/green in `orders-couriers.security.spec.ts` and `couriers.spec.ts`: verified missing/invalid signatures for Pathao, Steadfast, and RedX return `401 Unauthorized`; verified valid HMAC-SHA256 / secret signatures succeed; verified `POST /couriers/mock/simulate` returns `401` unauthenticated, `403` for non-admins, and `404` when `NODE_ENV=production`.

### [FIX-014] Strict order status state machine, role enforcement, receipt confirmation, and self-purchase block
- **Issue:** `PATCH /orders/:id/status` lacked a strict state machine, allowing buyers to set `CONFIRMED`, `SHIPPED`, or `DELIVERED`, or cancel after shipping.
- **Files Changed:**
  - `apps/api/src/modules/orders/dto/orders.dto.ts` (new)
  - `apps/api/src/modules/orders/orders.controller.ts`
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/orders/orders-couriers.security.spec.ts`
  - `apps/api/src/test/e2e-flow.spec.ts`
- **How It Was Tested:** TDD red/green in `orders-couriers.security.spec.ts`: verified self-purchase returns `400`; verified buyer cannot set `CONFIRMED`/`SHIPPED`/`DELIVERED` (`403`) or cancel after `SHIPPED` (`400`); verified seller cannot set `DELIVERED` (`403`); verified only verified courier webhook or admin can set `DELIVERED`; verified buyer can cancel before shipping (restoring book stock/status) and confirm receipt via `POST /orders/:id/confirm-receipt` after delivery.

### [FIX-015] Idempotent seller wallet credit strictly on verified `DELIVERED` event
- **Issue:** Seller escrow wallet credit ran on any `updateOrderStatus(..., DELIVERED)` call without requiring a verified courier webhook or admin source.
- **Files Changed:**
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/orders/orders.controller.ts`
  - `apps/api/src/modules/orders/orders-couriers.security.spec.ts`
  - `apps/api/src/modules/wallet/wallet.spec.ts`
- **How It Was Tested:** TDD red/green in `orders-couriers.security.spec.ts` and `wallet.spec.ts`: verified firing a signed Pathao `DELIVERED` webhook twice credits seller `pending_balance` strictly once (`book.price`), and unverified status updates do not credit the wallet.

### [FIX-016] Atomic book reservation/stock decrement on order placement to prevent double orders
- **Issue:** `DatabaseService.createOrder` did not check or decrement book stock or mark the book `SOLD`, allowing multiple concurrent orders on a single-copy book.
- **Files Changed:**
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/orders/orders-couriers.security.spec.ts`
- **How It Was Tested:** TDD red/green in `orders-couriers.security.spec.ts`: fired two concurrent `POST /orders` requests on a 1-stock book and verified exactly one returns `201` and the other returns `409 Conflict`, with book status updated to `SOLD` (and restored to `ACTIVE` if cancelled before shipping).

### [FIX-017] Config/courier-rate driven delivery fee instead of hardcoded ৳60
- **Issue:** `DatabaseService.createOrder` hardcoded `delivery_fee = 60` regardless of destination city, book weight, or environment config.
- **Files Changed:**
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/orders/dto/orders.dto.ts`
  - `apps/api/src/modules/orders/orders.controller.ts`
  - `apps/api/src/modules/couriers/providers/pathao.provider.ts`, `steadfast.provider.ts`, `redx.provider.ts`
  - `apps/api/src/modules/orders/orders-couriers.security.spec.ts`
  - `apps/api/src/modules/orders/orders.spec.ts`
- **How It Was Tested:** TDD red/green in `orders-couriers.security.spec.ts` and `orders.spec.ts`: verified Chattogram orders receive outside-Dhaka courier rates (`>= 120` BDT) and `DELIVERY_FEE_DHAKA=75` env override is reflected in `order.delivery_fee`.


### [FIX-018] Add JWT auth + role guard on `merchants/*` and remove hardcoded `user-uuid-seller-1`
- **Issue:** Merchant management endpoints (`GET /merchants/template`, `POST /merchants/inventory/csv-preview`, `POST /merchants/inventory/bulk-import`, `GET/PATCH /merchants/my-store`) lacked authentication and role checks, and hardcoded `userId = 'user-uuid-seller-1'`.
- **Files Changed:**
  - `apps/api/src/modules/merchants/merchants.controller.ts`
  - `apps/api/src/modules/books/access-control.security.spec.ts` (new)
- **How It Was Tested:** TDD red/green in `access-control.security.spec.ts`: verified unauthenticated calls return `401`, buyer role returns `403`, and authenticated seller bulk-imports assign `seller_id = req.user.id` (not `'user-uuid-seller-1'`).

### [FIX-019] Enforce participant authorization on `GET/POST /conversations/:id/messages`
- **Issue:** Any authenticated user could read or post messages to any conversation by knowing or guessing its `:id`.
- **Files Changed:**
  - `apps/api/src/modules/messages/messages.controller.ts`
  - `apps/api/src/common/database.service.ts` (`getConversationById`)
  - `apps/api/src/modules/books/access-control.security.spec.ts`
- **How It Was Tested:** TDD red/green in `access-control.security.spec.ts`: verified participants can read/send messages (`200`) while unrelated third users receive `403 Forbidden` on both `GET` and `POST`.

### [FIX-020] Strict DTO whitelist on `PATCH /books/:id` + `PENDING_REVIEW` on `createBook` requiring admin approval
- **Issue:** `PATCH /books/:id` accepted untyped `any` body allowing sellers to modify `status`, `seller_id`, or `is_featured`, and `createBook` published listings directly as `ACTIVE` without admin approval.
- **Files Changed:**
  - `apps/api/src/modules/books/dto/book.dto.ts` (`UpdateBookDto`)
  - `apps/api/src/modules/books/books.controller.ts`
  - `apps/api/src/common/database.service.ts`
  - `apps/api/src/modules/books/access-control.security.spec.ts`
  - `apps/api/src/test/e2e-flow.spec.ts`
- **How It Was Tested:** TDD red/green in `access-control.security.spec.ts`: verified new books start as `PENDING_REVIEW` until `PATCH /admin/books/:id/approve`; verified non-owners receive `403`; verified `status`, `seller_id`, and `is_featured` on `PATCH /books/:id` return `400` while whitelisted fields (`price`, `description`) succeed (`200`).

### [FIX-021] Always require verified payment on `POST /books/:id/feature` & admin-guard `/admin/ads/expire-check`
- **Issue:** `POST /books/:id/feature` accepted `pay_now: false` to activate featured ads for free without payment, and `POST /admin/ads/expire-check` had no authentication or admin role guard.
- **Files Changed:**
  - `apps/api/src/modules/ads/ads.controller.ts`
  - `apps/api/src/modules/ads/ads.spec.ts`
  - `apps/api/src/modules/books/access-control.security.spec.ts`
  - `apps/api/src/test/e2e-flow.spec.ts`
- **How It Was Tested:** TDD red/green in `access-control.security.spec.ts` and `ads.spec.ts`: verified `POST /books/:id/feature` always returns `requires_payment: true` and keeps `is_featured: false` until payment completes; verified `POST /admin/ads/expire-check` returns `401` unauthenticated, `403` for non-admin, and `201` for admin.

### [FIX-022] Harden `/uploads/image` (auth, magic-byte validation, size limit, fixed folder whitelist, dev static serving)
- **Issue:** `POST /uploads/image` and `/uploads/images` were unauthenticated, trusted client-reported `mimetype`, accepted arbitrary client `folder` query values (path traversal risk), and had no static serving route for local dev uploads.
- **Files Changed:**
  - `apps/api/src/modules/storage/storage.controller.ts`
  - `apps/api/src/modules/storage/storage.service.ts` (`detectImageMimeByMagicBytes`, `ALLOWED_UPLOAD_FOLDERS`, `MAX_UPLOAD_BYTES`)
  - `apps/api/src/main.ts` (`express.static` on `/uploads` in non-production)
  - `apps/api/src/modules/books/access-control.security.spec.ts`
- **How It Was Tested:** TDD red/green in `access-control.security.spec.ts`: verified unauthenticated uploads return `401`, HTML/script disguised as `image/png` returns `400`, `?folder=../../etc/passwd` is ignored in favor of `boihat/books` (`/uploads/boihat_books/...`), and uploaded files are served via `GET /uploads/...` (`200`).


### [FIX-023] Migrate Books, Categories, Wishlist, and Reviews from in-memory to Prisma repositories
- **Issue:** `Books`, `Categories`, `Wishlist`, and `Reviews` were backed by in-memory arrays in `DatabaseService`, causing complete data loss on restart or multi-instance deployments.
- **Files Changed:**
  - `apps/api/src/modules/categories/categories.repository.ts` (new — `CategoriesRepository`)
  - `apps/api/src/modules/books/books.repository.ts` (new — `BooksRepository`)
  - `apps/api/src/modules/wishlist/wishlist.repository.ts` (new — `WishlistRepository`)
  - `apps/api/src/modules/reviews/reviews.repository.ts` (new — `ReviewsRepository`)
  - `apps/api/src/common/common.module.ts`
  - `apps/api/src/modules/categories/categories.controller.ts`
  - `apps/api/src/modules/books/books.controller.ts`
  - `apps/api/src/modules/wishlist/wishlist.controller.ts`
  - `apps/api/src/modules/reviews/reviews.controller.ts`
  - `apps/api/src/modules/admin/admin.controller.ts`
  - `apps/api/src/common/database.service.ts` (removed in-memory `wishlists`, `reviews`, and `categories` CRUD methods; added Prisma bridge for `getBookById`/orders)
  - `apps/api/src/test/test-db.helper.ts` (new — isolated `test_boihat` Postgres schema helper)
  - `apps/api/src/test/prisma-repositories.integration.spec.ts` (new — Postgres integration tests for all 4 repositories)
  - `apps/api/src/modules/reviews/reviews.spec.ts` (ported to Postgres)
  - `apps/api/src/modules/books/access-control.security.spec.ts` (ported to Postgres)
  - `apps/api/src/test/e2e-flow.spec.ts` (ported to Postgres)
  - `apps/api/src/modules/recommendations/recommendations.spec.ts`
- **How It Was Tested:** Pushed Prisma schema to isolated Postgres schema `test_boihat`; ran `npm run build` (0 errors) and `npm --workspace=@boi-hat/api run test -- --testTimeout=30000` (19/19 test suites, 116/116 tests passed).

### FIX-024: Migrate Orders, Payments, Wallet, and Payouts to Prisma (Transactional Money Safety)
- **Issue:** Orders, payments, seller wallets, escrow credits/releases, and payout requests were stored in in-memory arrays in `DatabaseService`, risking race conditions (double payment, double escrow release, concurrent overselling on a single book, payout overdraft) and total data loss on restart.
- **Files Changed:**
  - `apps/api/prisma/schema.prisma` (added `WalletTransaction` model with unique `idempotency_key`; added `escrow_credited`, `escrow_released`, `buyer_confirmed_at` on `Order`; added `user_id`, `book_id`, `ad_package`, `currency`, unique `provider_transaction_id` on `Payment`; added `account_number`, `bank_name`, `branch_name` on `PayoutRequest`)
  - `apps/api/src/modules/orders/orders.repository.ts` (new — atomic `prisma.$transaction` stock decrement + row-lock reservation, state machine, stock restore on cancel, idempotent escrow credit on verified `DELIVERED`)
  - `apps/api/src/modules/payments/payments.repository.ts` (new — atomic CAS `updatePaymentStatus` preventing double payment / duplicate `FeaturedAd` / status downgrade)
  - `apps/api/src/modules/wallet/wallet.repository.ts` (new — atomic CAS `releaseExpiredDisputes` with `escrow_release:<orderId>` idempotency key, atomic conditional balance deduction in `requestPayout`)
  - `apps/api/src/modules/orders/orders.controller.ts`, `apps/api/src/modules/payments/payments.service.ts`, `apps/api/src/modules/wallet/wallet.controller.ts`, `apps/api/src/modules/couriers/couriers.service.ts`, `apps/api/src/common/common.module.ts`
  - `apps/api/src/test/money-operations.integration.spec.ts` (new — real Postgres concurrency tests for double payment, double escrow credit/release, concurrent orders on one book, and concurrent payout overdraft)
  - `apps/api/src/modules/orders/orders.spec.ts`, `apps/api/src/modules/payments/payments.spec.ts`, `apps/api/src/modules/wallet/wallet.spec.ts`, `apps/api/src/modules/couriers/couriers.spec.ts`, `apps/api/src/modules/payments/payments.security.spec.ts`, `apps/api/src/modules/orders/orders-couriers.security.spec.ts` (ported to `test_boihat` Postgres)
- **How It Was Tested:** Ran `npm run build` (0 errors) and `money-operations.integration.spec.ts` (4/4 concurrency tests passed) plus all ported orders/payments/wallet/couriers suites against `test_boihat` Postgres.

### FIX-025: Migrate Conversations/Messages, Merchants, Auth/Users, Ads, Couriers, Recommendations & Delete In-Memory DatabaseService
- **Issue:** Remaining modules still depended on `DatabaseService` in-memory arrays and fallback logic, preventing zero-data-loss restarts.
- **Files Changed:**
  - `apps/api/prisma/schema.prisma` (added `CourierParcel` model and `SubscriptionPlan.merchant_standard`; removed legacy `User.otp_code`/`otp_expires_at`; documented `Dispute` and `Report` models)
  - `apps/api/src/modules/users/users.repository.ts` (new)
  - `apps/api/src/modules/auth/auth.repository.ts` (new)
  - `apps/api/src/modules/messages/messages.repository.ts` (new)
  - `apps/api/src/modules/merchants/merchants.repository.ts` (new)
  - `apps/api/src/modules/ads/ads.repository.ts` (new)
  - `apps/api/src/modules/couriers/couriers.repository.ts` (new)
  - `apps/api/src/modules/recommendations/recommendations.repository.ts` (new)
  - `apps/api/src/common/database.service.ts` (**deleted**)
  - `apps/api/src/common/common.module.ts`, `apps/api/src/common/jwt.strategy.ts`, `apps/api/src/common/prisma.service.ts`, `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/modules/users/users.controller.ts`, `apps/api/src/modules/messages/messages.controller.ts`, `apps/api/src/modules/merchants/merchants.service.ts`, `apps/api/src/modules/ads/ads.controller.ts`, `apps/api/src/modules/couriers/couriers.service.ts`, `apps/api/src/modules/recommendations/recommendations.controller.ts`, `apps/api/src/modules/wishlist/wishlist.controller.ts`, `apps/api/src/modules/admin/admin.controller.ts`
  - `apps/api/src/test/restart-persistence.integration.spec.ts` (new — verifies all domain records survive a full NestJS app shutdown & cold restart)
  - `apps/api/src/modules/ads/ads.spec.ts`, `apps/api/src/modules/merchants/merchants.spec.ts`, `apps/api/src/modules/recommendations/recommendations.spec.ts`, `apps/api/src/modules/auth/auth.service.spec.ts`, `apps/api/src/modules/auth/auth.security.spec.ts`, `apps/api/src/modules/books/access-control.security.spec.ts` (ported to Postgres)
- **How It Was Tested:** Verified 0 remaining references to `DatabaseService` in `apps/api/src`, `npm run build` passed, `restart-persistence.integration.spec.ts` passed (1/1), and all 21 API test suites passed against `test_boihat` Postgres.

### FIX-026: Production Deployment Safety (Baseline Migrations, No Prod Seed, Real Email Provider & Health Check)
- **Issue:** `apps/api/Dockerfile` ran `prisma db push` and `npm run prisma:seed` on container start; `apps/api/package.json` mapped `prisma:migrate` to `prisma db push`; `render.yaml` set `EMAIL_PROVIDER=console` in production; `EmailService` allowed console fallback in production and lacked Resend support; `GET /health` did not report email readiness.
- **Files Changed:**
  - `apps/api/prisma/migrations/migration_lock.toml` (new — `provider = "postgresql"`)
  - `apps/api/prisma/migrations/20261101000000_init/migration.sql` (regenerated clean baseline migration from current `schema.prisma` via `prisma migrate diff --from-empty`)
  - `apps/api/Dockerfile` (changed `CMD` to `npx prisma migrate deploy && npm run start:prod`; removed `prisma db push` and `prisma:seed`)
  - `render.yaml` (aligned `buildCommand`/`startCommand` with `prisma:migrate:deploy` and `start:prod`; switched `EMAIL_PROVIDER` from `console` to `resend` with `RESEND_API_KEY` & `EMAIL_FROM`)
  - `apps/api/package.json` & `package.json` (removed `prisma db push`; standardized `prisma:migrate:deploy` / `prisma:migrate` / `migrate` on `prisma migrate deploy`)
  - `apps/api/prisma/seed/seed.ts` (added hard `NODE_ENV === 'production'` exit guard)
  - `apps/api/src/modules/email/email.service.ts` (added Resend HTTPS API provider alongside SMTP & Brevo; prohibited `EMAIL_PROVIDER=console` or unset in production; added `getHealthStatus()`)
  - `apps/api/src/common/env.validation.ts` (added production fail-fast checks for `EMAIL_PROVIDER` and Resend/SMTP/Brevo credentials)
  - `apps/api/src/modules/health/health.controller.ts` & `apps/api/src/modules/health/health.module.ts` (added email readiness status to `GET /health` and added `GET /health/ready` returning `503` when DB or email is unready)
  - `apps/api/src/modules/email/email-and-deploy.spec.ts` (new — 11 tests covering Dockerfile, render.yaml, package.json, baseline migration, seed prod guard, Resend/SMTP/console prod fail-fast, and `/health/ready`)
- **How It Was Tested:** Verified `npx prisma migrate deploy` + `npx prisma migrate status` against a clean Postgres schema (`test_boihat_migcheck` -> `Database schema is up to date!`, then dropped); ran `npm run build` (0 errors) and `email-and-deploy.spec.ts` + `health.controller.spec.ts` + `brevo-email.provider.spec.ts` (3/3 suites, 17/17 tests passed).

### FIX-027: Dispute Resolution with Escrow Hold, Payout DTO & Admin Workflow, and Scheduled Cron Jobs
- **Issue:** Disputes lacked an `evidence` field and admin resolution endpoints to refund buyers or release held escrow to sellers; `POST /wallet/payout-request` lacked a class-validator DTO and admin approve/reject/mark-paid workflow; `POST /wallet/release-pending` was callable by any authenticated user instead of automated cron jobs + admin-only access.
- **Files Changed:**
  - `apps/api/prisma/schema.prisma` & `apps/api/prisma/migrations/20261101000000_init/migration.sql` (added `evidence String[] @default([])` to `Dispute`)
  - `apps/api/src/modules/orders/dto/orders.dto.ts` (added validated `evidence?: string[]` to `RaiseDisputeDto`)
  - `apps/api/src/modules/orders/orders.repository.ts` & `apps/api/src/modules/orders/orders.controller.ts` (persisted `Dispute` with `evidence`, held escrow while disputed, added transactional `getDisputes` & `resolveDispute` for `refund_buyer` and `release_to_seller`)
  - `apps/api/src/modules/wallet/dto/payout.dto.ts` (new — `RequestPayoutDto` with `@IsNumber()`, `@IsPositive()`, `@Min(100)`, `@IsEnum(PayoutMethod)`, `@IsNotEmpty()`)
  - `apps/api/src/modules/wallet/wallet.repository.ts` (added transactional `getPayoutRequests`, `approvePayout`, `rejectPayout` with automatic balance refund, and `markPayoutPaid`)
  - `apps/api/src/modules/wallet/wallet.controller.ts` (wired `RequestPayoutDto` and restricted `POST /wallet/release-pending` to `@Roles(Role.ADMIN)`)
  - `apps/api/src/modules/admin/dto/admin.dto.ts` (new — `ResolveDisputeDto`)
  - `apps/api/src/modules/admin/admin.controller.ts` (added `GET /admin/disputes`, `POST /admin/disputes/:id/resolve`, `GET /admin/payouts`, `PATCH /admin/payouts/:id/approve`, `PATCH /admin/payouts/:id/reject`, `PATCH /admin/payouts/:id/mark-paid`)
  - `apps/api/src/common/scheduled-jobs.service.ts` (new — `@Cron(CronExpression.EVERY_10_MINUTES)` jobs for `releaseExpiredDisputes` and `checkExpiredAds`)
  - `apps/api/src/app.module.ts` & `apps/api/package.json` (installed `@nestjs/schedule@^4.1.2`, registered `ScheduleModule.forRoot()` and `ScheduledJobsService`)
  - `apps/api/src/test/disputes-payouts-cron.integration.spec.ts` (new — full Postgres integration suite)
- **How It Was Tested:** Pushed schema to `test_boihat`, ran `npm run build` (0 errors) and `disputes-payouts-cron.integration.spec.ts` + `wallet.spec.ts` (2/2 suites, 8/8 tests passed).

### FIX-028: Web Auth Refresh Flow (httpOnly Cookies + In-Memory Token) & Mobile/Capacitor Hardening
- **Issue:** `apps/web` stored JWT access tokens in `localStorage` (XSS exposure), did not send `credentials: 'include'` or auto-refresh on `401`, and fell back to `http://<host>:4000` when `NEXT_PUBLIC_API_URL` was unset. On mobile/Capacitor, app IDs were mismatched (`com.boihat.app` vs `com.boihat.boi_hat_mobile` vs `www.boihat.com`), `capacitor.config.ts` hardcoded a LAN IP with `cleartext: true` and `allowMixedContent: true`, `google-services (2).json` with a real Firebase API key was committed to git, and Android release builds fell back to the debug signing key.
- **Files Changed:**
  - `apps/web/lib/api.ts` (removed `localStorage` access token storage and `http://<host>:4000` fallback; enforced required `NEXT_PUBLIC_API_URL`; added in-memory token store, `credentials: 'include'`, deduplicated `refreshAccessToken()`, and automatic 401 retry)
  - `apps/web/lib/auth.tsx` (removed all `localStorage` access token calls; bootstrapped session via `httpOnly` cookie refresh on mount)
  - `apps/web/capacitor.config.ts` (removed LAN IP, `cleartext: true`, and `allowMixedContent: true`; switched to env-based `CAPACITOR_SERVER_URL`)
  - `apps/mobile/android/app/build.gradle.kts`, `apps/mobile/android/app/src/main/kotlin/com/boihat/app/MainActivity.kt`, `apps/web/android/app/build.gradle` (unified App ID to `com.boihat.app`; added `gradle.taskGraph.whenReady` fail-fast check requiring a real `key.properties` release keystore)
  - `google-services (2).json` (**removed via `git rm -f`**)
  - `google-services.example.json` (new — sanitized template with unified `package_name: "com.boihat.app"`)
  - `.gitignore` (added `google-services*.json`, `!google-services.example.json`, `GoogleService-Info*.plist`)
- **How It Was Tested:** Verified `git rm -f "google-services (2).json"` and ran `NEXT_PUBLIC_API_URL=http://localhost:4000 npm --workspace=@boi-hat/web run build` (0 errors, 16/16 routes built).

### FIX-029: Repo Cleanup (Dead Files, Unused Deps/Docker Services) & Accurate README
- **Issue:** `apps/web/app/(buyer)/page.original.tsx` and `.agents/` were committed to git; unused `@neon/config`, `@neon/env`, and `@neondatabase/serverless` packages were listed in `package.json`; unused `redis` and `meilisearch` services remained in `docker-compose.yml`; `README.md` still described removed phone OTP (`+8801700000000` / `123456`), in-memory fallback, wrong boost prices (৳49/৳29/৳19), and Redis/Meilisearch.
- **Files Changed:**
  - `apps/web/app/(buyer)/page.original.tsx` (**deleted via `git rm -f`**)
  - `.agents/` (**removed via `git rm -rf`**) & `.gitignore` (added `.agents/`)
  - `package.json` (removed `@neon/config` and `@neon/env`)
  - `apps/web/package.json` (removed `@neondatabase/serverless`)
  - `docker-compose.yml` (removed unused `redis` and `meilisearch` services, volumes, and env vars)
  - `README.md` (updated to reflect npm workspaces, Email OTP + Username auth, PostgreSQL + Prisma persistence, exact `AD_PACKAGES` prices ৳20/৳35/৳50, and `postgres`+`api`+`web` Docker Compose stack; removed inaccurate claims)
- **How It Was Tested:** Verified `npm run build` (0 errors) and `NEXT_PUBLIC_API_URL=http://localhost:4000 npm --workspace=@boi-hat/web run build` (0 errors, 16/16 routes built).

---

### FIX-030: Remove Email/OTP Completely — Username + Password Auth & Recovery Codes (2026-12-04)
- **API (`apps/api`)**:
  - Removed `apps/api/src/modules/email/` (`email.service.ts`, `brevo-email.provider.ts`, `email.module.ts`, tests), `nodemailer` / `@types/nodemailer` dependencies, and all `EMAIL_PROVIDER` / SMTP / Brevo / Resend env checks.
  - Added Prisma migration `20261204000000_username_password_auth/migration.sql` dropping `email`, `email_verified_at`, and `email_verifications`, and adding `password_hash`, `failed_login_attempts`, `locked_until`, case-insensitive username unique index, and `recovery_codes`.
  - Implemented `POST /auth/signup`, `POST /auth/login`, `POST /auth/recover`, rate-limited `GET /auth/username-available`, bcrypt cost-12 password hashing + common-password blocklist + 5-failure temporary lockout + 8 one-time hashed recovery codes + `POST /admin/users/:id/reset-password`.
  - Updated `seed-admin.ts` and `seed.ts` to use `ADMIN_USERNAME` and `ADMIN_PASSWORD` only.
- **Mobile (`apps/mobile`, Flutter)** & **Web (`apps/web`, Next.js)**:
  - Replaced email/OTP auth UI with username + password signup/login, show/hide toggles, live username availability check, one-time recovery codes screen (copy button + required saved confirmation checkbox), and forgot-password recovery flow.
- **Configs & Docs**: Cleaned `README.md`, `.env.example`, `render.yaml`, and `docker-compose.yml`.
