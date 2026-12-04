# CI and branch protection

How the gates in `docs/QUALITY.md` §2 are implemented, how to run them locally, and how `main` is protected.

## 1. The workflow
`.github/workflows/ci.yml` runs on every pull request and on every push to `main`, on GitHub-hosted runners. `.github/workflows/secret-scan.yml` runs the secret scan alone on every push to any other branch, including one that never gets a PR (GUARDRAILS §2.1: gitleaks on every branch).

- **One job (`CI`)**, so the dependency install runs once per run. Every gate after the install runs even when an earlier gate fails, so one run reports every failure.
- **Superseded runs are cancelled.** A new push to a PR cancels that PR's running CI. Each push to `main` runs in a concurrency group of its own (its SHA), so no run on `main` is cancelled or dropped while pending, and every merge gets a result.
- **Caches:** the pnpm store (through `actions/setup-node`) and the Turborepo cache (`.turbo/cache`, through `actions/cache`). A task whose inputs did not change is replayed from the cache.
- **Pinned actions:** every third-party action is pinned to a full commit SHA, with its version in a comment. The gitleaks binary is pinned by version and SHA-256.
- No secrets are used by the workflow. Its token is read-only (`permissions: contents: read`).

| QUALITY §2 gate | Step | Local command |
|---|---|---|
| 1. Install | `pnpm install --frozen-lockfile` | same |
| 2. Typecheck | `pnpm typecheck` (`tsc --noEmit` in every workspace, tests included) | same |
| 3. Lint | `pnpm lint` (ESLint in every workspace, whole glob) and `pnpm format:check` (Prettier) | same |
| 4. Unit and integration tests | `pnpm test` (unit), then `pnpm test:db` against a Postgres 16 service container (see §3) | `pnpm db:up`, then the same |
| 5. Migration replay | `drizzle-kit check`, the journal check (`db:check-history <base>`), then `pnpm db:replay` | `pnpm db:up`, then the same |
| 6. API contract | The OpenAPI snapshot test (with the unit tests), then `openapi:check <base>` (see §2) | `pnpm --filter @platform/api openapi:check origin/main` |
| 8. Secret scan | gitleaks over the full history of the checked-out ref, merge commits included (`.github/actions/secret-scan`) | `pnpm secrets:scan` |
| 9. Licence check | `pnpm licenses:check` | same |
| 10. Vulnerability audit | `pnpm audit:check` (`pnpm audit --audit-level high`) | same |
| 13. Mutation residue | `pnpm residue:scan <base>`: the lines added since the PR's base (on `main`, since the previous push) | `pnpm residue:scan origin/main` |

Gates 7, 11, 12 and 14 are added by their roadmap items (P0-17, P0-15, P1-30 and P3-06).

**The base of the diff-based gates** (the journal check, the API contract check and the residue scan): on a PR, the PR's base; on `main`, the push's previous head. A first push, such as the one that creates `main`, has no previous head, and GitHub sends the all-zero object id. The journal check and the residue scan then compare with git's empty tree, so they check the whole tree (`tools/ci/src/base.ts`); the API contract check treats it as "no base contract". Any other base that git cannot resolve still fails the gate.
- **Limit:** with no previous head there is no merged journal to compare with, so the journal check cannot see an edit to an already-merged migration on such a push. That happens only if `main` is deleted and pushed again, which branch protection forbids (§4). The residue scan stays whole-tree.

## 2. Gate details

### Secret scan (gitleaks)
- Config: `.gitleaks.toml`, the default rule set with no allow-list.
- Scope: the history of HEAD only (other fetched branches are not part of the change). Merge commits are scanned by their first-parent diff (`--diff-merges=first-parent`): plain `git log -p` shows no diff for a merge, so a secret added while resolving a conflict would otherwise be missed. The pre-push hook and `pnpm secrets:scan` use the same options.
- Inline `gitleaks:allow` comments are **not** honoured (`--ignore-gitleaks-allow`), and CI fails if a `.gitleaksignore` file exists. So the only way to silence a finding is a reviewed entry in `.gitleaks.toml`.
- **Before every push:** `pnpm install` sets `core.hooksPath` to `.githooks`, whose `pre-push` hook runs gitleaks. The hook refuses the push when gitleaks is not installed; install it from the gitleaks releases page or your package manager.
- An allow-list entry needs a reason and a review. A leaked secret is rotated first and cleaned up second (GUARDRAILS §2.1).

### Licence check
- Code: `tools/ci/src/licenses.ts`. Policy: `tools/ci/license-policy.json`.
- Every installed package (dependencies and devDependencies, as reported by `pnpm licenses list --json`) must have a licence expression satisfied by the allow-list. `OR` needs one allowed side; `AND` needs both. A missing or unreadable licence fails.
- The allow-list is the one in QUALITY §2 (MIT, Apache-2.0, BSD, ISC, MPL-2.0) plus two permissive licences that the toolchain already uses:
  - `0BSD`: public-domain-equivalent BSD.
  - `BlueOak-1.0.0`: permissive, used by `minimatch` and other glob tools.
- **MPL-2.0 is for files only:** we may depend on MPL-2.0 packages, but we never copy or modify their files in our code.
- Copyleft licences (GPL, LGPL, AGPL, SSPL and similar) are refused.
- An exception names the exact package and licence string, with a reason. An exception that no longer matches an installed package fails the check, so the list cannot go stale.

### Vulnerability audit
- `pnpm audit --audit-level high` fails on any high or critical advisory.
- A documented exception goes in `pnpm.auditConfig.ignoreGhsas` in the root `package.json`, with the advisory id, the reason and a review date recorded in the PR that adds it.

### API contract
- The OpenAPI document is generated from the routes' zod schemas (`apps/api/src/openapi.ts`) and committed as `packages/contracts/openapi.json`. After changing a route, run `pnpm --filter @platform/api openapi:write` and commit the file. The snapshot test fails until you do.
- `openapi:check <base>` fails if the committed file is not what the routes generate, or if it breaks the base's contract while `API_VERSION` (`packages/contracts`) keeps the base's major version. With no contract on the base (or the all-zero base) there is nothing to break.
- **Breaking** means, for a client built against the base:
  - a removed operation, response status, content type or parameter (a strict query string refuses a parameter it no longer lists, and the document does not say which query strings are strict);
  - a new required parameter, a request body that becomes required, or a request field that becomes required at any depth;
  - a changed type anywhere (parameter, request or response, record values included), a request field that gains a type, a request field that no longer accepts `null`, or a response field that may now be `null`;
  - a request enum value removed, or an enum added where any value was accepted;
  - a request constraint tightened (a lower `maxLength`, `maxItems`, `maxProperties` or `maximum`, a higher `min*`, a new or changed `pattern`, `format`, `multipleOf` or exclusive bound, `uniqueItems`, or `additionalProperties: false`), or a response constraint loosened (the same keywords, the other way), or a response field that loses its type;
  - any change to an `anyOf`, `oneOf` or `allOf` schema (other than a lone `allOf` member), including a change to a named schema it reaches, which the check cannot compare member by member: it fails closed;
  - a request field removed from an object that refuses unknown fields (`additionalProperties: false`), or whose unknown fields must match a schema the field's old type does not;
  - unknown fields: a request object that starts limiting their values; a response object that starts allowing them (`false` to open) or stops typing their values; a response array that stops typing its items, or a request array that starts;
  - a schema the check cannot resolve (a missing `$ref`), or one nested deeper than 64 levels;
  - a change to any schema keyword the check does not compare (`not`, `discriminator`, `readOnly`, `default` and the rest; only `description`, `title`, `example(s)`, `deprecated` and `externalDocs` are free): it fails closed;
  - a response field removed, or no longer always present, at any depth.
- Additions are compatible, including new response enum values: clients must handle unknown values (error codes grow). A lone `allOf` member (an optional or nullable named schema) is compared as that schema, keeping the wrapper's `nullable`. A recursive schema is walked once, whether it refers to itself directly or through such a wrapper; where it is reached again only the wrapper's `nullable` is compared. Inside a schema, a keyword the check does not compare fails closed. Not compared yet, so left to the snapshot review: a parameter's serialisation (`style`, `explode`) and response headers.
- A base whose contract file exists but cannot be read or parsed fails the check; it never passes as "no base".

### Mutation-residue scan
- Code: `tools/ci/src/residue.ts`. Allow-list: `tools/ci/residue-allowlist.json` (entries `{ file, rule, match, reason }`).
- Scans only the **added** lines, in:
  - code files (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts`, `.cts`);
  - files that can switch a gate off: workflows and other YAML, shell scripts, `.githooks/*` and every `package.json`.
- Rules: `if (false)`, `&& false`, `false &&`, `|| true`, `true ||`, the test modifiers `.only`, `.skip`, `.skipIf` and `.runIf` (including `.only.each` and `.skip.each`); in workflows and scripts also `if: false` (quoted or not), `continue-on-error: true`, `|| :` and `|| exit 0`.
- Consecutive added lines are scanned together with the unchanged line before and after them (`git diff --unified=1`). So a construct that the formatter split over lines is still found, even when only one operand changed (an unchanged `a &&` line followed by an added `false`). A match is reported only if it touches an added line. Each finding reports file, line and rule.
- Git's quoted file names (non-ASCII paths) are decoded. Hunk line counts decide what is content, so an added line that starts with `++` is never read as a file header.
- A legitimate use is allow-listed by its **exact line** (`match`: the trimmed line text, a trailing comma ignored) in one file for one rule, with a reason. Any other line in that file is still reported. For example, the root `prepare` script's `|| true` keeps an install working where git is absent.
- The whole-source census for the same patterns arrives with P0-17.

## 3. Database tests and migration replay
- **Roles** (`packages/db/sql/roles.sql`): `app_owner`, `app_user`, `app_platform` and `app_marketplace`. None is a superuser or can bypass RLS. A superuser creates them: the Compose init script locally, the test harness in CI, infrastructure in deployed environments.
- **Migrations** are SQL files in `packages/db/migrations`, applied by Drizzle's migrator as `app_owner`. `pnpm --filter @platform/db db:generate` writes a new one from the schema; hand-written SQL (policies, triggers, grants) goes in the same file.
- **Privileges** (migration 0000, tested in `harness.db.test.ts`). PUBLIC gets nothing:
  - The app roles get `USAGE` on schema `public` and `CONNECT` on the database. No `CREATE` and no `TEMPORARY`.
  - New functions are not executable by PUBLIC. Grant `EXECUTE` per function to the role that needs it. A `SECURITY DEFINER` function sets its own `search_path`.
  - Table privileges are granted per table, never by default.
  - No app role is a member of another role, so none can `SET ROLE` to the owner.
- **Harness** (`@platform/db/testing`): files named `*.db.test.ts` run under `vitest.db.config.ts`.
  - The global setup creates `pt_<run>_tpl` and migrates it once.
  - `useTestDatabase()` clones it for each test file (`CREATE DATABASE … TEMPLATE`), so files run in parallel on separate databases.
  - Tests use `testDb.db` or `testDb.pool()`, which connect as `app_user`. `testDb.pool('app_owner')` is for fixtures that `app_user` may not create.
  - The run's databases are dropped at the end, by their exact run-id prefix (`pt_<10 hex>_`) only. Each test file drops its own database. `inject('platformDb').scratchDir` is a temporary folder for the run, removed at the end.
  - `CREATE DATABASE` does not copy database-level privileges, so the harness re-applies 0000's database grants to every clone.
- **Replay** (`pnpm db:replay`): applies every migration to an empty database, then asks drizzle-kit for the SQL that would make it match `packages/db/src/schema`. Any statement is drift, and the gate fails. An ambiguous change (such as a rename) is reported as drift too.
  - **It sees** what Drizzle models in `public`: tables, columns, types, defaults, indexes, keys, checks, enums, sequences, views, enabling RLS, and the existence, roles and commands of policies. So it catches a migration without a schema change and a schema change without a migration.
  - **It does not see** policy bodies (`USING` / `WITH CHECK`), `FORCE ROW LEVEL SECURITY`, grants, triggers, functions or other schemas. Those are checked by tests and censuses instead: the tenant-coverage and append-only censuses (P0-17) and the isolation kit (P0-04).
  - **Every policy and every `ENABLE ROW LEVEL SECURITY`** in a migration must also be declared in the schema (`tenantPolicy(...)`, which wraps `pgPolicy`, and `.enableRLS()`). Otherwise replay reports a `DROP POLICY` or `DISABLE ROW LEVEL SECURITY` as drift.
  - **Hand-written in the migration:** `FORCE ROW LEVEL SECURITY` (the tables are owned by `app_owner`, and an owner bypasses RLS unless it is forced) and the grants to `app_user`. `packages/db/test/tenancy-coverage.db.test.ts` checks them on the migrated database for every table in `TENANT_TABLES`: RLS enabled and forced, only the tenant policy with the exact template body, the tenant column a non-null uuid with an index that starts with it, no `TRUNCATE` (it ignores RLS) for `app_user`, and no privilege for `app_platform` or `app_marketplace`. It also fails when a table in `public` is in neither `TENANT_TABLES` nor `GLOBAL_TABLES` (`packages/db/src/tenancy/registry.ts`), or when an entry is stale.
- **Journal check** (`pnpm --filter @platform/db db:check-history <base>`, in the same CI step). Drizzle's migrator applies only the files listed in `meta/_journal.json`. It skips an entry whose `when` is not later than the last one applied, and it never re-reads a file once applied. Replay cannot see these cases, so this check fails when:
  - a migration file is missing from the journal, or a journal entry has no file;
  - `idx` is not contiguous, or `when` does not strictly increase;
  - a migration already merged on the base (`main`) is edited, renamed or removed, or its journal entry changes. Merged migrations are immutable: fix forward with a new migration.
- **Ownership guard:** migration 0000 stops with an error unless the migrating role owns the database and schema `public`. Without the guard, a `REVOKE` by a role that is not the owner only warns, and the privileges would silently stay open.
- **Connection:** `DATABASE_ADMIN_URL` (a superuser URL). Locally it defaults to the Compose database on `127.0.0.1:${PLATFORM_DB_PORT:-5433}`, the same variable that Compose uses. Before any superuser work on that default URL, the harness checks that the server's `cluster_name` is `platform-local` (set in `docker-compose.yml`). So it never creates roles or drops databases on another project's Postgres that happens to hold the port. Local and CI Postgres use trust auth, so no password exists anywhere in the repo.
- **Development database** (`pnpm seed`, P0-21): creates `platform_dev` (or `PLATFORM_DEV_DATABASE`) on the admin connection above if it does not exist, applies the migrations as `app_owner`, and writes the seed businesses as `app_user` through `withBusiness()`. It only adds what is missing, so it is safe to run again; `pnpm db:reset` starts over. It refuses `NODE_ENV=production`, a server that is not on this machine (loopback or a Unix socket), and an existing database that it did not create (it marks its own with a database comment). Apps that use a database will connect to it as `app_user`.

## 4. Branch protection for `main`

### Required settings
| Setting | Value |
|---|---|
| Require a pull request before merging | on, 1 approval (2 for money, auth, tenancy, vault and security changes, enforced by review) |
| Require status checks to pass | on: `CI` |
| Require branches to be up to date before merging | on |
| Allow force pushes | off |
| Allow deletions | off |
| Automatically delete head branches | on |

As JSON for the REST API (`PUT /repos/{owner}/{repo}/branches/main/protection`):
```json
{
  "required_status_checks": { "strict": true, "contexts": ["CI"] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 1, "dismiss_stale_reviews": true },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
```

### Current state
- **Branch protection and rulesets cannot be applied yet.** GitHub refuses both for a private repository on the organisation's free plan (HTTP 403, "Upgrade to GitHub Pro or make this repository public"). Applying the JSON above is a single API call once the plan allows it. Until then the rules are kept by process: CLAUDE.md steps 6 and 7.
- Applied now: head branches are deleted after merge.

### How PRs are merged
GitHub's merge buttons (merge, squash and rebase) rewrite the commit author or committer to the merging account. That breaks the commit identity rule in CLAUDE.md step 8. So:
1. A PR is kept to one concern, written with the required identity.
2. It is brought up to date with `main` by merging `main` into the branch (CLAUDE.md step 6), and CI must be green on that head.
3. It is merged by fast-forwarding `main` to the PR head (`git push origin <branch>:main`). GitHub marks the PR as merged. Nothing is force-pushed.
4. After the merge, `main`'s CI run is watched until it is green.

**Open decision for when protection is applied:** "Require a pull request" blocks the fast-forward push above unless admins may bypass it. Then either:
- GitHub's rebase merge is used: it keeps the author, but GitHub becomes the committer, so CLAUDE.md step 8 would need to say "author" only; or
- `enforce_admins` is set to `false` for a merge account that fast-forwards after CI passes.
