# platform (codename)

Global software for small businesses: ordering, booking, online selling and a marketplace.
Businesses connect their own payment methods; the platform never holds customer money.

Status: foundation in progress. The brand name is configuration (`BRAND_NAME`); `platform` is a codename only.

Start with [CLAUDE.md](CLAUDE.md), then the documents in [docs/](docs/).

## Development

Requirements: Node 22 (see `.nvmrc`) and pnpm 10 (`packageManager` in `package.json`).

```sh
pnpm install          # frozen in CI: pnpm install --frozen-lockfile
pnpm typecheck        # tsc --noEmit in every app and package
pnpm lint             # ESLint in every app and package, tests included
pnpm test             # unit tests (Vitest)
pnpm format:check     # Prettier (pnpm format to fix)

pnpm db:up            # Postgres 16 in Docker on 127.0.0.1:5433 (db:down, db:reset)
pnpm test:db          # DB integration tests: migrated template, one database per test file
pnpm db:replay        # migration replay: migrated database vs the Drizzle schema
```

The CI gates and how to run each locally: [docs/CI.md](docs/CI.md).

Layout: `apps/*` and `packages/*` as in `docs/ARCHITECTURE.md` §2. Shared ESLint, TypeScript and
Prettier presets live in `packages/config`. The Phase 3 workspaces (`apps/business`,
`packages/ui-native`) are added by their roadmap items.
