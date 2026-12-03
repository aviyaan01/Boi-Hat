# Boi-Hat (বই হাট) — Used Book Marketplace (Bangladesh)

> **Two-Sided Marketplace for Used and Rare Books in Bangladesh**

---

## Project Overview

**Boi-Hat** (বই হাট) is a full-stack marketplace connecting book lovers, students, and bookshops across Bangladesh (Nilkhet, Bangla Bazar, Aziz Super Market, Dhanmondi, Mirpur, Uttara, and nationwide via courier).

### Key Features
* **Username + Password Authentication & Recovery Codes (No Email Required):**
  * `POST /auth/signup`, `POST /auth/login`, `POST /auth/recover`, `GET /auth/username-available`, `POST /auth/refresh`, `POST /auth/logout`.
  * Passwords validated (min 8 chars, common-password blocklist) and hashed with `bcryptjs` (cost 12); generic login error on failure; per-IP + per-username rate limits and temporary account lockout after repeated failures.
  * Generates 8 one-time recovery codes at signup (stored only as hashes, shown once) for password reset without email, plus an admin fallback password-reset endpoint (`POST /admin/users/:id/reset-password`).
  * Short-lived 15-minute JWT access tokens (kept in memory on web — never in `localStorage`) + 30-day `httpOnly` refresh cookies with `token_version` revocation and rotation.
* **3-Level Categorization & Search:**
  * Hierarchical categories (*Academic*, *Literature*, *Religion*, *Children & Comics*, *Rare & Vintage*) and filtering by author (Bangla/English/Banglish), publisher, language, condition, price range (BDT), and city.
* **Book Listings & Moderation:**
  * New seller listings start in `pending_review` and require admin approval before becoming `active`.
  * Enforces minimum **3 photos** per listing (**5 photos** for Rare & Vintage listings) and magic-byte image validation.
* **In-App Messaging:**
  * Participant-scoped buyer & seller conversation threads linked to book listings.
* **Orders, Payments, Escrow & Disputes:**
  * Atomic transactional book stock reservation/decrement on order creation.
  * Configurable courier delivery fees (Dhaka & outside Dhaka, weight-tiered) and signed webhook verification for Pathao, Steadfast, and RedX.
  * SSLCommerz payment integration with server-side Order Validation API (`val_id`) verification and idempotent webhook handling.
  * 48-hour buyer protection escrow credited on verified `DELIVERED` events, automated `@nestjs/schedule` cron jobs for releasing expired escrow and expiring featured ads, buyer dispute submission with evidence, and admin dispute resolution (`refund_buyer` / `release_to_seller`).
* **Featured Listing Boost Packages (from `AD_PACKAGES`):**
  * **Urgent Sale (3 Days):** ৳20 (`urgent_3d`)
  * **Featured Listing (5 Days):** ৳35 (`featured_5d`)
  * **Homepage Spotlight (7 Days):** ৳50 (`featured_home_7d`)
* **Seller Wallet & Payouts:**
  * Pending vs. available balance tracking, DTO-validated payout requests (minimum ৳100), and admin approve / reject (with automatic refund) / mark-paid endpoints.
* **Merchant Tools & Bilingual UI:**
  * CSV bulk upload, ISBN lookup/scanner, shop storefronts, and Bangla/English UI toggle.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Monorepo** | npm Workspaces + TypeScript | Shared typed DTOs and contracts (`packages/shared-types`) |
| **Backend API** | NestJS 10 + TypeScript | Modular domain API (`apps/api`) |
| **Web Client** | Next.js 14 (App Router) + React + TailwindCSS | Web client (`apps/web`) + Capacitor Android wrapper |
| **Mobile App** | Flutter (Android) | Native mobile client (`apps/mobile`, app ID `com.boihat.app`) |
| **Database & ORM** | PostgreSQL 16 + Prisma ORM | Relational persistence, transactions, versioned migrations |
| **Containerization** | Docker & Docker Compose | Local `postgres` + `api` + `web` stack |
| **Testing** | Jest + Supertest | API unit, security, and Postgres integration tests |

---

## Quick Start (Local Development)

### Prerequisites
* Node.js v20+ and npm v9+
* PostgreSQL 16 (local Docker or Neon Cloud)

### 1. Clone & Install
```bash
git clone <repo-url> boi-hat
cd boi-hat
npm install
```

### 2. Environment Configuration
Copy `.env.example` to `.env` and fill in your PostgreSQL `DATABASE_URL`, `DIRECT_URL`, and 32+ character `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`:
```bash
cp .env.example .env
```

### 3. Generate Prisma Client, Apply Migrations & Build Shared Types
```bash
npm --workspace=@boi-hat/api run prisma:generate
npm run migrate
npm run build:types
```

*(Optional, development only — refuses to run when `NODE_ENV=production`)*:
```bash
npm run seed
```

### 4. Run the Stack
**Terminal 1 — NestJS API (`http://localhost:4000`):**
```bash
npm run dev:api
```

**Terminal 2 — Next.js Web App (`http://localhost:3000`, requires `NEXT_PUBLIC_API_URL`):**
```bash
npm run dev:web
```

---

## Running with Docker Compose

Runs PostgreSQL 16, the NestJS API, and the Next.js Web client:
```bash
docker-compose up --build
```
* **Web Client:** `http://localhost:3000`
* **API Server:** `http://localhost:4000` (health check: `GET /health`, readiness: `GET /health/ready`)
* **PostgreSQL:** port `5432`

---

## Flutter Mobile App (Android)

```bash
# USB device (recommended)
adb reverse tcp:4000 tcp:4000
cd apps/mobile
flutter run --dart-define=API_BASE_URL=http://localhost:4000

# Android Emulator
flutter run
```

Release builds require a real signing keystore configured in `android/key.properties` (debug-key fallback is disabled).

---

## Testing

```bash
# Build shared-types and API
npm run build

# Build Web (requires NEXT_PUBLIC_API_URL)
NEXT_PUBLIC_API_URL=http://localhost:4000 npm --workspace=@boi-hat/web run build

# Run API Jest test suite (against isolated Postgres test schema)
npm --workspace=@boi-hat/api run test -- --maxWorkers=2 --testTimeout=60000
```

---

## Repository Structure

```text
/
├── docker-compose.yml           # postgres + api + web local stack
├── render.yaml                  # Render deployment config
├── .env.example                 # Environment variable template
├── package.json                 # npm workspaces root config
├── apps/
│   ├── api/                     # NestJS 10 + Prisma backend API
│   │   ├── src/modules/         # auth, users, books, orders, payments, wallet, couriers, messages, merchants, ads, admin, ...
│   │   ├── src/common/          # PrismaService, guards, scheduled jobs, env validation
│   │   └── prisma/              # schema.prisma, migrations/, dev seed/
│   ├── web/                     # Next.js 14 web client + Capacitor Android project
│   └── mobile/                  # Flutter Android app (com.boihat.app)
└── packages/
    └── shared-types/            # Shared TypeScript enums & types
```
