<p align="center">
  <img src="docs/assets/banner.svg" alt="Splitranch: shared expenses for flats, trips and couples" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Frankovg/split-ranch/actions/workflows/ci.yml"><img src="https://github.com/Frankovg/split-ranch/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Android-first-178264?logo=android&logoColor=white" alt="Android first">
  <img src="https://img.shields.io/badge/Expo_SDK-58-000020?logo=expo&logoColor=white" alt="Expo SDK 58">
  <img src="https://img.shields.io/badge/FastAPI-Python_3.12-009688?logo=fastapi&logoColor=white" alt="FastAPI on Python 3.12">
  <img src="https://img.shields.io/badge/Supabase-Postgres_%2B_Auth-3ECF8E?logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/hosting-%E2%82%AC0%2Fmonth-0E3B2F" alt="Runs on free tiers">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

**Splitranch** is an Android app for sharing expenses in a group: a flat, a trip, a couple. Everyone logs
what they pay, the app knows how each expense is split, and at any moment it shows each person's
balance and the fewest payments that settle the group. There are no periods to close: one running
balance per group, and "how much did we spend last month" is just a date filter.

It also ships **Quick splits**, a separate tool that works offline and without an account, for splitting
a dinner bill with friends who don't have the app.

## Demo

<p align="center">
  <a href="https://youtu.be/CuToC6rc58c">
    <img src="https://img.youtube.com/vi/CuToC6rc58c/maxresdefault.jpg" alt="Watch the Splitranch demo on YouTube" width="720">
  </a>
  <br>
  <sub>▶ Click to watch the demo on YouTube</sub>
</p>

## Features

- **Groups with one running balance.** Create or join several groups with an invitation code. Any member
  adds or edits expenses; the creator is the admin.
- **Flexible splits.** Equal, weights or percentages, exact amounts, one person, or personal (left out of
  the balance), over any subset of members. Rules cascade: expense → category → group default.
- **Fewest payments.** A deterministic settle algorithm suggests at most _n − 1_ payments. The payer
  records a payment and the receiver confirms it; money never moves through the app.
- **Exact money.** Integer cents and a largest-remainder allocation, so the parts always add up to the
  total. The same logic exists in TypeScript and Python, kept identical by shared test vectors.
- **Full history.** Every change goes to an append-only history table: who changed what, and when.
- **AI assistant.** A chat in each group, by text or push-to-talk voice: "I paid 45 € for electricity, half
  with Juli". It proposes expenses (you confirm them), answers questions and draws charts. Built on Claude,
  with voice transcribed by Groq Whisper.
- **Insights.** Spending by category and month.
- **Google Sheets.** One spreadsheet per group, shared with every member, with the monthly totals.
- **Push notifications** for new expenses and payments.
- **Quick splits.** Offline, no sign-in, results shared as text (WhatsApp-ready).
- **Spanish and English**, light and dark themes.

## Tech stack

| Layer | Technologies |
|---|---|
| **Mobile** | [Expo SDK 58](https://expo.dev) (React Native 0.88, New Architecture, dev client), Expo Router, TypeScript strict, [NativeWind](https://www.nativewind.dev) + [React Native Reusables](https://reactnativereusables.com), TanStack Query, Zustand, React Hook Form + Zod, i18next, MMKV (encrypted), Vercel AI SDK (chat UI), Gifted Charts |
| **API** | [FastAPI](https://fastapi.tiangolo.com), Pydantic v2 (strict), SQLAlchemy 2.0, Alembic, psycopg 3, PyJWT (JWKS), structlog, Anthropic SDK, Groq SDK |
| **Shared domain** | `@split-ranch/domain` (TS) and `split_ranch.domain` (Python): money, split and settle logic, checked against the same JSON vectors |
| **API contract** | OpenAPI exported from FastAPI → generated TS types + Zod schemas (`@split-ranch/api-client`), used by `openapi-fetch` |
| **Data and auth** | [Supabase](https://supabase.com): Postgres (private `app` schema, RLS on) and Auth (Google sign-in) |
| **Hosting** | [Render](https://render.com) (API), [EAS](https://expo.dev/eas) (Android builds and over-the-air updates) |
| **Quality** | Vitest, Jest + React Native Testing Library, pytest + Hypothesis, ruff, mypy (strict), ESLint, gitleaks, GitHub Actions |
| **Monorepo** | pnpm workspaces (JS/TS) + [uv](https://docs.astral.sh/uv/) (Python) |

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Architecture: the Android app signs in with Supabase Auth and calls the FastAPI API, which verifies the JWT and reads Postgres; optional services are Claude, Groq, Google Sheets, Expo Push and Sentry" width="100%">
</p>

- The app uses Supabase **only for sign-in**. All data goes through the FastAPI API (`/v1/...`), which
  verifies the Supabase JWT against the project's public keys.
- The API is a modular monolith: thin routers → use cases (one function per business action) →
  repositories (always scoped by group) → SQLAlchemy models. There is no background worker or queue.
- Tenant isolation is enforced in the database too: composite foreign keys, deferred constraint triggers
  on share sums, an append-only trigger on `history`, and RLS enabled with no policies.
- Balances are computed on request from live expenses and confirmed payments; nothing is precomputed.

More detail in [docs/01-architecture.md](docs/01-architecture.md).

## Repository layout

```
apps/
  api/                 FastAPI service (Python package split_ranch)
  mobile/              Expo / React Native app
packages/
  domain/              money, split and settle logic in TypeScript
  domain-vectors/      shared JSON test vectors (TS ⇄ Python parity)
  api-client/          OpenAPI spec + generated types and Zod schemas (never edited by hand)
supabase/              local Supabase stack config (Postgres + Auth)
infra/                 Render blueprint and cloud runbooks
docs/                  design docs: the spec for business rules, data model and API
```

## Run it locally

### Prerequisites

- [Node.js](https://nodejs.org) (current LTS) and pnpm: `corepack enable` picks the version pinned in `package.json`
- [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 for you)
- [Docker](https://www.docker.com) and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
- Android Studio (Android SDK + an emulator) or an Android phone with USB debugging. The app uses native
  modules, so it runs in a **development build**, not in Expo Go.

### 1. Install and configure

```sh
git clone https://github.com/Frankovg/split-ranch.git
cd split-ranch
pnpm install
cp .env.example .env                              # API + local stack
cp apps/mobile/.env.example apps/mobile/.env.local  # mobile (all values optional)
cd apps/api && uv sync && cd ../..
```

The defaults in `.env.example` already point at the local stack. To sign in with Google locally, fill in
`SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` / `SECRET` and `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (see
[Services](#services-you-need-to-register)). Without them the app still runs signed out, and Quick splits
work fully.

### 2. Start the database

```sh
pnpm db:up       # supabase start: Postgres on :54322, Auth on :54321 (Docker)
```

The API connects as its own role, `split_api`. Create it once in the local database, then run the
migrations, which create the `app` schema and grant the role what it needs. Always pass the local URL to
Alembic explicitly, because its default is the cloud database:

```sh
psql postgresql://postgres:postgres@localhost:54322/postgres \
  -c "create role split_api login password 'split_api' bypassrls"

cd apps/api
uv run alembic -x url=postgresql+psycopg://postgres:postgres@localhost:54322/postgres upgrade head
cd ../..
```

No `psql` installed? Open the SQL editor in Supabase Studio (http://localhost:54323) and run the same
statement there.

### 3. Run the API and the app

```sh
pnpm api:dev      # FastAPI on http://localhost:8000 (Swagger UI at /v1/docs)
```

In a second terminal, build and install the development client once, then start Metro:

```sh
cd apps/mobile && npx expo run:android && cd ../..   # first time, or after native changes
pnpm mobile:dev   # expo start --dev-client, and keeps adb reverse for ports 8081 and 8000
```

`pnpm mobile:dev` keeps `adb reverse` applied on every connected emulator or phone, so the app reaches
Metro and the API on `localhost`.

> **Windows tip:** if the native build fails with `ninja: error: mkdir(...)`, replace the `ninja.exe`
> bundled with the Android SDK's CMake by ninja 1.12 or newer (long paths must be enabled). Details in
> [apps/mobile/README.md](apps/mobile/README.md).

## Services you need to register

Everything runs on free tiers, so the target cost is **€0/month**. Only Supabase, Render, Google Cloud
and Expo are needed for the core app; every other service is off until its key is set.

| Service | What it is used for | Needed? | Where its values go |
|---|---|---|---|
| [Supabase](https://supabase.com) | Postgres database and Auth (Google provider) | **Required** | `DATABASE_URL`, `DATABASE_URL_SESSION`, `SUPABASE_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_SECRET_KEY` (Render); `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (EAS) |
| [Google Cloud](https://console.cloud.google.com) | OAuth clients for Google sign-in (Web + Android) | **Required** | Web client ID and secret in Supabase's Google provider; `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (EAS) |
| [Render](https://render.com) | Hosts the FastAPI API (one free web service) | **Required** | Env group `split-ranch-prod` |
| [Expo / EAS](https://expo.dev) | Android builds (APK), OTA updates, push service | **Required** | EAS environment variables; `EXPO_ACCESS_TOKEN` (Render, optional) |
| [Firebase](https://console.firebase.google.com) | FCM v1 credentials for Android push | For push | `google-services.json` in `apps/mobile`; the FCM service-account key is uploaded to EAS, never committed |
| [Anthropic Console](https://console.anthropic.com) | Claude for the AI assistant | Optional | `ANTHROPIC_API_KEY` (Render) |
| [Groq](https://console.groq.com) | Whisper speech-to-text for voice input | Optional (needs Anthropic) | `GROQ_API_KEY` (Render) |
| Google Sheets + Drive APIs | Spreadsheet export per group | Optional | `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_OAUTH_CLIENT_IDS` (Render) |
| [Sentry](https://sentry.io) | Error and crash reporting (EU region) | Optional | `SENTRY_DSN` (Render), `EXPO_PUBLIC_SENTRY_DSN` (EAS) |
| GitHub Actions | CI and a weekly encrypted database backup | Recommended | Repo secrets `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE` |

> Anything prefixed `EXPO_PUBLIC_` is bundled into the app and is public. Never put a secret there.

## Deploy to production

The full checklist, with every setting and free-tier limit, is in [infra/README.md](infra/README.md). In
short:

1. **Google Cloud.** Create the OAuth consent screen (`openid email profile`), a **Web** client and an
   **Android** client (package `com.splitranch.app` plus the SHA-1 of each signing key you use).
2. **Supabase.** Create a project (Frankfurt). Under Auth, enable **Google only**, using the Web client.
   Never expose the `app` schema in the Data API. In SQL, create the `split_api` role with `BYPASSRLS` and
   give it the `app` schema. Copy the **pooler** URLs: transaction (6543) for the API and session (5432)
   for migrations.
3. **Render.** Create a new Blueprint from [`infra/render.yaml`](infra/render.yaml) and fill in the
   `split-ranch-prod` env group. Every push to `main` deploys once CI passes, and
   `alembic upgrade head` runs at the end of each build.
4. **EAS.** Run `eas init` in `apps/mobile`, set the `EXPO_PUBLIC_*` variables for the `production`
   environment, upload the FCM key, and build:

   ```sh
   cd apps/mobile
   eas build --platform android --profile preview      # installable APK
   eas update --channel preview                        # JS-only changes, over the air
   ```

   The `production` profile builds an `.aab` for Google Play instead.
5. **Backups.** Add the two GitHub secrets and run the `db-backup` workflow once by hand. After that it
   runs every Monday.

## Testing and quality

```sh
pnpm test         # every workspace: domain, mobile (Vitest + Jest)
pnpm typecheck
pnpm lint
pnpm api:test     # pytest: parity vectors, Hypothesis properties, unit and DB integration tests
pnpm api:openapi  # after an API change: export OpenAPI and regenerate packages/api-client
```

```sh
cd apps/api
uv run ruff check . && uv run ruff format --check . && uv run mypy
```

DB tests start a throwaway Postgres with `pgserver`, so they need no Docker. If you set
`TEST_DATABASE_URL`, the fixture **drops and recreates the `app` schema** in that database, so never
point it at a real one.

CI runs all of the above, plus an Android bundle export, `alembic check` for model/migration drift, an
API-contract check that fails when `packages/api-client` is stale, and a gitleaks scan.

## Design docs

The docs in [`docs/`](docs) are the spec. Start with the [executive summary](docs/00-executive-summary.md).

| Doc | Topic |
|---|---|
| [00](docs/00-executive-summary.md) | Executive summary, scope, key decisions |
| [01](docs/01-architecture.md) | Architecture, layers, flows |
| [02](docs/02-data-model.md) | Data model, ERD, migrations, audit |
| [03](docs/03-business-rules.md) | Split engine, money algorithm, balance, payments |
| [04](docs/04-api.md) | REST API |
| [05](docs/05-mobile-app.md) | Mobile app |
| [06](docs/06-google-sheets.md) | Google Sheets export |
| [07](docs/07-future-ai.md) | AI assistant |
| [08](docs/08-security-and-privacy.md) | Security, privacy, GDPR |
| [09](docs/09-testing-and-quality.md) | Testing, CI/CD, quality |
| [10](docs/10-roadmap.md) | Roadmap |
| [11](docs/11-repo-structure.md) | Monorepo layout, local development |
| [12](docs/12-open-questions.md) | Open questions |
| [13](docs/13-design-system.md) | Design system |

## License

[MIT](LICENSE) © 2026 Franco Amoroso
