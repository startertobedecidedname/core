# Quality

## 1. Testing strategy

| Layer | Tool | Runs against | What it must cover |
|---|---|---|---|
| Unit | Vitest | Pure code | `money`, `time`, `i18n`, `intl-data`, pricing, slot math, fee math, state machines. Property-based tests (fast-check) for money allocation, rounding and DST slot generation. |
| DB integration | Vitest + real Postgres | A fresh database built **from the SQL migrations**, never from a schema push. Tests connect as `app_user` with RLS on. | Repositories, RLS isolation, constraints, triggers, append-only enforcement, idempotency uniques, booking exclusion constraints. |
| API contract | Vitest + Fastify `inject` | The full app over a real DB | Every route: the success path **and** the failure paths (validation, auth, wrong tenant, idempotent replay, conflict). The OpenAPI snapshot diff blocks unannounced breaking changes. |
| Provider adapters | Vitest + recorded fixtures + provider sandboxes (nightly) | Provider test mode | Signature verification (valid, tampered, replayed); mismatched amount, currency or account refused; refund paths; capability checks. |
| Web e2e | Playwright | Web + API + DB + provider test mode | Journeys J1–J6 from PRODUCT.md on a 390 px mobile viewport (with throttling) and at 1440 px. The `en`, `en-XA` (pseudo) and a non-Latin locale. |
| Visual | Playwright screenshots | Same | Key screens at 390 and 1440, light and dark if supported. Diffs are reviewed in the PR. |
| Accessibility | axe-core in Playwright | Same | No serious or critical violations. Keyboard-only checkout works. |
| Mobile (Phase 3) | Jest + React Native Testing Library; Maestro flows on an Android emulator and an iOS simulator | Release builds | Order inbox, catalogue edit, AI import, bookings. Frame metrics (see §6). |
| Load | k6 | Staging | Storefront read, checkout and the webhook burst at 10× the expected peak, with no errors and the p95 budgets met. |

### Test rules (each one has burned teams before)
1. **Prove red first.** Run the new test without the fix, and paste the failure into the PR.
2. **A test that checks a side effect must first assert that the action succeeded**, for example:
   ```ts
   expect(res.statusCode, res.body).toBe(201)
   ```
   Without this, a 400 can make a side-effect test pass on nothing.
3. **Mutation checks:**
   1. Confirm that the mutation actually changed the file (diff it).
   2. Confirm that the red assertion is the one you meant.
   3. For race guards, inject the race (park a request mid-transaction); pre-arranging the state does not exercise the guard.

   Restore the mutation byte for byte afterwards.
4. **Tests are isolated under parallelism:**
   - Each test file gets its own database, cloned from a migrated template.
   - Never assert absolute counts on shared tables.
   - Fixture businesses are created inactive unless activation is the subject of the test.
5. **Never pass a possibly-undefined id into a delete or update filter.** In most ORMs, `undefined` means "no filter". Guard it, or use a helper that throws.
6. **Random fixture values fed to a validator must come from that validator's alphabet.** Random identifiers spliced into SQL identifiers must be stripped to `[a-z0-9_]`.
7. **Time comes from an injected `Clock`.** Tests never sleep on wall time, and never mix database time with app time. One deliberate exception: an audit entry's `at` is the database's time (ARCHITECTURE §12), so tests compare it only with other database times.
8. **Never "fix" another area's failing test to get your PR green** without evidence that your change caused it. Check whether main is green first.
9. **A green suite is the weakest signal.** Before pushing, run the suite, typecheck and lint (the whole package glob), plus a behavioural probe of the feature.

## 2. CI gates (all required on `main`)
1. **Install:** frozen lockfile.
2. **Typecheck:** `tsc --noEmit` for every package and app, tests included.
3. **Lint:** ESLint for every package and app, tests and scripts included. The rules include:
   - no unused variables or imports;
   - no literal UI strings (i18n);
   - no floating promises;
   - import boundaries.
4. **Unit and integration tests**, with Postgres migrated from SQL and run as `app_user`.
5. **Migration replay:** apply every migration to an empty database, then diff it against the schema definition. Any drift fails the run.
6. **API contract:** the OpenAPI snapshot. A breaking change needs an explicit version bump.
7. **Censuses** (§4).
8. **Secret scan:** gitleaks over the full history of the PR's commits.
9. **Licence check:** only an allow-list of licences (MIT, Apache-2.0, BSD, ISC, MPL-2.0 for files only). Copyleft licences (GPL, AGPL) are refused. Data copied into the repo rather than installed (for example Unicode CLDR tables) is listed in its package's `NOTICE` with source, version and licence, and its generator is committed; Unicode-3.0 is allowed for such data.
10. **Vulnerability audit:** no high or critical issue without a documented exception.
11. **Web build + budgets:**
    - bundle size per route (`size-limit`);
    - Lighthouse CI on the storefront, checkout and dashboard home, with the profile in §6.
12. **E2E:** the Playwright journeys.
13. **Mutation-residue scan:** no `if (false)`, `&& false`, `|| true`, `true ||`, `.only(` or `.skip(` in the diff unless allow-listed.
14. **(Phase 3) Mobile:** typecheck, Jest, and the Maestro smoke flow on a release build.

Branch protection rules (settings, current state and merge procedure: `docs/CI.md` §4):
- every gate is required;
- PRs are merged by fast-forwarding `main` to the green PR head, so that the commit identity from CLAUDE.md is kept (GitHub's merge buttons rewrite it);
- head branches are deleted on merge;
- no force-push to main.

## 3. Merge discipline
- Before merging, the latest main run must be green.
- If a same-area PR merged after your CI ran, merge main into your branch and re-run CI.
- Merge same-area PRs (billing, payments, auth, tenancy, checkout) **one at a time**.
- After each merge, watch main's run until it is green.
- A red main stops all merges. Fixing it is the only work.

## 4. Censuses: tests that scan the code
These live in `packages/censuses`. They read source files or the migrated schema, and they fail with **the file, the line and the rule broken**. They are bidirectional where it applies: they also fail on stale allow-list entries.

| Census | Fails when |
|---|---|
| Float money | `parseFloat`, `toFixed`, `Number(...)` or `* 0.0x`/`/ 100` appear on an identifier named like money (`price`, `amount`, `total`, `fee`, `tax`, `subtotal`, `*Minor`) outside `packages/money`; or a DB column named like money is not `bigint` with a sibling `currency`. Rates are not money: an `integer` column whose name ends in `_ppm` or `_bps` (`rate_ppm`, `fee_bps`) is a rate and needs a range `CHECK` instead of a currency sibling. The suffix never exempts a name from the float rules, and a `bigint` money column may not use it. |
| Tenant coverage | A table has `business_id` but no RLS `ENABLE` + `FORCE` + policy, or no index whose first column is `business_id`. A table lacks `business_id` and is not in `GLOBAL_TABLES`, the allow-list where each entry gives a reason. |
| Tenant access | Route or repository code queries a business table outside `withBusiness()`, or uses the raw pool. |
| Isolation kit enrolment | A route exists in the OpenAPI spec but not in the isolation test matrix (which must actually *call* it, not just list it). |
| Raw card fields | Request schemas, DB columns or log fields named like `card_number`, `pan`, `cvc`, `cvv`, `expiry` + `number`, or a string matching a card number pattern that passes a Luhn check. |
| Logged personal data | Logger calls whose arguments include fields named `phone`, `email`, `name`, `address`, `token`, `secret` or `key`, or whole `req.body` / `order` / `customer` objects. Only allow-listed log fields pass. |
| Provider SDK boundary | A provider SDK import outside `packages/payments/<provider>` or `packages/billing/rails/<provider>`. |
| Payment state writes | A write to `payment_attempts.status` or `refunds.status` outside `applyProviderState()`. |
| Bare clock | `Date.now()`, `new Date()` (no arguments) or `Temporal.Now` in domain packages outside `packages/time`; or an import of `@platform/time/system` anywhere but an app entrypoint (packages are already refused by lint). |
| Time zone literals | IANA zone literals in non-test code (zones come from the business record). |
| Literal UI strings | JSX text not going through i18n (lint, P0-07); user-facing template strings (P0-14). Every key used must exist in `en`, and every key in `en` must be used. |
| Brand literals | The configured brand name, or any string in `brand.forbiddenLiterals`, appearing outside `packages/brand` and config. |
| Dead settings | A platform setting, feature flag or business setting is defined but never read by the code, or is read but not defined. |
| Single source of truth | Order and booking status sets (terminal, live) are redeclared anywhere other than their state-machine module. |
| Queue handlers | A queue name is enqueued but has no registered handler, or a handler has no producer. |
| Append-only | An evidence table (GUARDRAILS §4) lacks its no-update/no-delete trigger, or `app_user` holds UPDATE or DELETE on it. |
| Mutation residue | As in CI gate 13. |

A census is never relaxed to make a PR pass. If a census is wrong, fix it in its own PR, with reasons, and with two reviews.

## 5. Review checklist
Reviewers get the diff and the roadmap item, not the author's summary.

**Every PR:**
- [ ] It does what the roadmap item says, and nothing else. The PR covers one concern.
- [ ] The test was red first (evidence in the PR). Failure paths are tested, not just the happy path.
- [ ] No UI without a working backend. No setting that is not read.
- [ ] i18n for every string. Money, time, phone and address use the shared packages.
- [ ] Errors, empty, loading and slow-network states are handled. Accessibility is checked.
- [ ] No personal data or secrets in code, logs, fixtures or PR text.
- [ ] Docs are updated where a decision or interface changed.

**Money / payments / billing (two reviewers):**
- [ ] Credits happen only via a verified webhook or a server lookup. Amount, currency, account and id all match.
- [ ] Idempotency: the key is persisted before the provider call. Unique constraints are present. A replay test exists.
- [ ] Every new pending state has a reconciliation path, and an alert exists for unresolved attempts.
- [ ] Integer minor units only. Rounding is explicit and tested at the boundaries (0.5 minor unit, zero-decimal and three-decimal currencies).
- [ ] No path routes order money through a platform account.
- [ ] Refunds and fee reversals are proportional, and the allocations sum exactly.

**Auth / tenancy / security (two reviewers):**
- [ ] Each route declares its auth. Permission checks live server-side.
- [ ] RLS covers new tables. The isolation kit calls the new routes. A cross-tenant request returns 404.
- [ ] Webhook signatures are verified on the raw body. Replay is refused.
- [ ] Vault use goes through the allow-list. No secret appears in a response or a log.
- [ ] Boot guards are untouched, or the change to them is reviewed and documented.

**UI:**
- [ ] It meets the performance budget (CI numbers attached).
- [ ] Screenshots are attached at 390 and 1440. Layouts are edge to edge. Nothing looks like a template.
- [ ] Press feedback appears in under 100 ms. No layout shift. Reduce Motion is respected.

## 6. Performance budgets (CI gates unless marked "field")

**Lab profile:** Lighthouse mobile, emulated mid-range Android, 4× CPU slowdown, 1.6 Mbps down, 150 ms RTT. Cold cache.

| Surface | Budget |
|---|---|
| Storefront (menu or catalogue page) | LCP ≤ **1.0 s** (lab), TBT ≤ 100 ms, CLS ≤ 0.02, Lighthouse performance score ≥ 95 |
| Storefront first-load JS | ≤ **80 KB** gzipped, critical CSS inlined, total transfer ≤ 200 KB excluding images below the fold |
| Storefront HTML | TTFB ≤ 200 ms from the CDN (cached), ≤ 600 ms uncached p95 |
| Checkout | LCP ≤ 1.2 s (lab). The provider's hosted fields load lazily and never block first paint. |
| Images | Responsive AVIF/WebP via the image CDN. Above-the-fold hero ≤ 60 KB. Fixed aspect boxes (no layout shift). |
| Business dashboard | LCP ≤ 2.0 s (lab). Route JS ≤ 170 KB gzipped. |
| Interactions (all web) | INP ≤ 100 ms (field p75). Visual press feedback ≤ 100 ms. |
| Field (RUM, p75, mobile) | LCP ≤ 1.0 s on the storefront, CLS ≤ 0.05, INP ≤ 100 ms. Reviewed weekly by country. |
| API | p95 ≤ 150 ms for storefront reads, ≤ 400 ms for order creation (excluding provider time). Error rate < 0.1%. |
| Mobile app (Phase 3) | Cold start ≤ 2 s on a mid-range Android (release build). Scrolling long lists: ≤ 2% slow frames, no frame > 33 ms, no blank cells. Animations run on the UI thread. |

Rules:
- A budget regression blocks the merge.
- Raising a budget needs a decision recorded in this file.
- Measure release builds only. Never judge speed from a dev build.
