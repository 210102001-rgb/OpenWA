# AGENTS.md

## Project

OpenWA — open-source, self-hosted WhatsApp API gateway. NestJS 11 backend (TypeScript 6, Node ≥22.13), React 19 + Vite 8 dashboard, multi-language SDKs.

## Repository layout

- `src/` — NestJS API (entry: `src/main.ts`, root module: `src/app.module.ts`)
- `src/engine/` — WhatsApp engine abstraction (Baileys + whatsapp-web.js adapters)
- `src/modules/` — feature modules (session, message, group, webhook, mcp, etc.)
- `src/database/` — TypeORM data sources, migrations (`migrations/` per-session, `migrations-main/` shared)
- `dashboard/` — separate npm project (React 19, Vite 8, TanStack Query, i18next). Has its own `package-lock.json`.
- `sdk/` — client SDKs (javascript, python, go, java, php)
- `scripts/` — shell and JS utility scripts
- `test/` — e2e specs and Jest mocks

## Commands

### API (root)

```bash
npm ci                          # install
npm run dev                     # API watch + dashboard Vite (concurrently)
npm run build                   # nest build (API only)
npm run build:all               # API + dashboard

npm run lint                    # ESLint on src/ + test/
npm run format:check            # Prettier check
npx tsc --noEmit -p tsconfig.json  # full type-check (including specs)

npm test                        # Jest unit tests (rootDir: src/)
npm run test:e2e                # e2e tests (requires Redis for queue-on suite)
npm run test:scripts            # node --test runner for scripts/*.spec.js
npm run test:cov                # unit tests with coverage

npm run openapi:export          # regenerate openapi.json from app bootstrap
npm run openapi:check           # diff openapi.json against live — must pass CI
```

### Dashboard

```bash
cd dashboard && npm ci
cd dashboard && npm run lint
cd dashboard && npm run format:check
cd dashboard && npm run typecheck       # tsc --noEmit -p tsconfig.test.json
cd dashboard && npm run i18n:check      # verify i18n key parity across locales
cd dashboard && npm run build           # tsc -b && vite build
cd dashboard && npm run test:unit       # node --experimental-strip-types --test
```

### Migrations (TypeORM)

```bash
npm run migration:generate --name=MyMigration   # per-session DB
npm run migration:generate:main --name=MyMig    # shared/main DB
npm run migration:run                            # apply per-session
npm run migration:run:main                       # apply shared
```

## CI pipeline (what must pass)

CI runs these jobs in parallel; `build` and `docker` gates require all:

1. **lint** — `npm run lint` → `npx tsc --noEmit -p tsconfig.json` → `npm run format:check` → `npm run check:versions` → `npm run check:dockerignore` → `npm run openapi:check`
2. **test** — `npm test --coverage` → `npm run test:scripts` → `npm run test:e2e` (Redis service container on port 6379)
3. **test-postgres** — migration + uuid-default smoke against Postgres 16, plus Postgres FTS spec
4. **dashboard** — lint → format:check → typecheck → i18n:check → build → test:unit
5. **scripts-smoke** — shellcheck on `scripts/*.sh` + backup/restore smoke test
6. **audit** — `npm audit --audit-level=high`

## Architecture rules

- **Controllers must not access the engine directly.** ESLint bans `getEngine()`, `EngineRegistry.require()/get()`, and importing `IWhatsAppEngine` or `EngineRegistry` in `*.controller.ts`. Add methods to the capability service (e.g. `GroupService`) instead.
- Two data sources: per-session (`data-source.ts`) and shared/main (`data-source-main.ts`), each with separate migration directories.
- `openapi.json` is committed and CI-checked. After changing controllers or DTOs, run `npm run openapi:export` and commit the updated file.

## Code style

- Prettier: single quotes, trailing commas, 120 char width, 2-space indent, `endOfLine: auto`
- TypeScript 6 strict mode. Entity/DTO properties populated by the framework use `!` (definite assignment).
- `tsconfig.json` uses `module: nodenext` / `moduleResolution: nodenext`. Jest overrides to CommonJS via ts-jest config in `package.json`.
- `@typescript-eslint/no-explicit-any` is off; `no-floating-promises` and `no-unsafe-argument` are warnings.

## Testing quirks

- Jest `moduleNameMapper` mocks `@whiskeysockets/baileys` and `archiver` globally — see `test/__mocks__/`.
- e2e tests run with `maxWorkers: 1`. The queue-on e2e suite needs a real Redis on `REDIS_HOST:REDIS_PORT`.
- Coverage thresholds are enforced per-module (see `jest.coverageThreshold` in `package.json`). New modules may need a threshold entry.
- Dashboard tests use Node's built-in test runner (`node --test`), not Jest.
- Script tests (`scripts/*.spec.js`) also use `node --test`.

## Environment

- `.env.example` is extensive (650+ lines). Dashboard-owned settings are commented out by design — uncommenting pins them and overrides the dashboard. A spec (`env-precedence.spec.ts`) enforces this.
- Precedence: `process env > .env > data/.env.generated` (dashboard-managed).
- Docker Compose: `docker-compose.yml` (prod), `docker-compose.dev.yml` (dev). Container always listens on port 2785.

## Before committing

1. `npm run lint`
2. `npx tsc --noEmit -p tsconfig.json`
3. `npm run format:check`
4. `npm test`
5. If controllers/DTOs changed: `npm run openapi:export` and commit `openapi.json`
6. If dashboard changed: `cd dashboard && npm run lint && npm run format:check && npm run typecheck && npm run i18n:check`
