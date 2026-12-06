# Roadmap

Each item is a single PR, or at most a short series of PRs on one concern.

How to pick an item:
- Take one whose **Deps** are all merged.
- Claim it by opening a draft PR named `<ID>: <title>`.
- Items in the same phase that have no shared dependency can be built in parallel.
- The **Area** tag says which items must merge one at a time (CLAUDE.md, step 6).

Acceptance criteria are tests, not opinions. Every item also meets the Definition of done in CLAUDE.md.

**Seed data** is used in every phase. These fictional businesses cover the edge cases:

| Business | Location | Type | Currency (minor units) | Edge case |
|---|---|---|---|---|
| Lumen Café | Lisbon | ordering | EUR (2) | DST zone |
| Kumo Noodle Bar | Osaka | ordering | JPY (0) | zero-decimal currency |
| Bloom Studio | Nairobi | booking | KES (2) | no-DST zone |
| Harbor Tools | Austin | selling | USD (2) | US DST |
| Al-Noor Auto | Kuwait City | booking | KWD (3) | three-decimal currency |
| Ridge Tutors | Kathmandu | booking | NPR (2) | +05:45 offset |

All contact details in seed data are fictional: `example.com` addresses and reserved test phone numbers.

---

## Phase 0: Foundation

| ID | Title | Area | Deps |
|---|---|---|---|
| P0-01 | Monorepo scaffold | infra | none |
| P0-02 | CI pipeline and branch protection | infra | P0-01 |
| P0-03 | Database package and test harness | db | P0-01 |
| P0-04 | Tenancy: businesses, RLS, isolation kit | tenancy | P0-03 |
| P0-05 | Money package | money | P0-01 |
| P0-06 | Time package | time | P0-01 |
| P0-07 | i18n package | i18n | P0-01 |
| P0-08 | International data: countries, phone, address | intl | P0-01 |
| P0-09 | API skeleton | api | P0-01, P0-03 |
| P0-10 | Auth and roles | auth | P0-04, P0-09, P0-11 |
| P0-11 | Append-only audit log | db | P0-03 |
| P0-12 | Jobs and outbox (pg-boss) and worker | jobs | P0-03, P0-09 |
| P0-13 | Credentials vault | security | P0-03, P0-11 |
| P0-14 | Notifications core and email channel | notify | P0-07, P0-12 |
| P0-15 | Web app skeleton, brand config, performance gates | web | P0-01, P0-07 |
| P0-16 | Design system v1 | web | P0-15 |
| P0-17 | Census framework and first censuses | quality | P0-02, P0-03 |
| P0-18 | Observability | infra | P0-09, P0-15 |
| P0-19 | Environments and deploy pipeline | infra | P0-02, P0-09, P0-12, P0-15 (production step: P0-22) |
| P0-20 | Platform settings and feature flags | db | P0-04, P0-11 |
| P0-21 | Seed data and dev fixtures | db | P0-04, P0-05, P0-06 |
| P0-22 | Audit head anchoring | security | P0-11, P0-12 |

**P0-01 Monorepo scaffold.**
- pnpm workspaces and Turborepo, with the layout from ARCHITECTURE §2: empty packages, each with a `test` script.
- TypeScript strict across the repo, plus shared ESLint and Prettier configs.
- Node 22 pinned in `.nvmrc` and `engines`.
- *Accept:* `pnpm install`, `pnpm typecheck`, `pnpm lint` and `pnpm test` all pass from a clean clone. A package that imports from an app fails lint.

**P0-02 CI pipeline and branch protection.**
- A GitHub Actions workflow implementing QUALITY §2 gates 1–4, 8, 9, 10 and 13. Later items add the rest.
- The branch protection settings, documented in `docs/` and applied.
- *Accept:* a planted test secret fails the secret scan. A planted GPL dependency fails the licence check. A planted `if (false)` fails the residue scan. Each check is proven by a throwaway PR, linked in the PR.

**P0-03 Database package and test harness.**
- Drizzle, SQL migrations, and Docker Compose with Postgres 16.
- The roles `app_owner`, `app_user`, `app_platform` and `app_marketplace`.
- A test harness that migrates a template database once and clones it for each test file.
- The migration-replay CI gate.
- *Accept:* tests connect as `app_user`. Replay drift fails CI, proven with a planted drift. Two test files run in parallel without interfering.

**P0-04 Tenancy: businesses, RLS, isolation kit.**
- Tables `businesses` (country, currency, timezone, locale, status) and `memberships`.
- `withBusiness()`, the RLS policy template, and `GLOBAL_TABLES`.
- An isolation test kit with a route matrix.
- *Accept:*
  - Business A cannot read or write B's rows through the repository layer or by direct SQL as `app_user`. Each case is its own test.
  - Dropping a policy turns a named test red (mutation check).
  - A query without the context returns zero rows; it does not return everything.

**P0-05 Money package.**
- The `Money` type, the ISO 4217 minor-unit table, add, subtract, multiply by basis points (fees) and by an integer ratio (`multiplyRatio`, used for tax in ppm and for proportional refunds), each with an explicit rounding mode (half up by default), `allocate()`, compare, and a locale-aware format and parse.
- *Accept:*
  - Property tests: allocations always sum to the whole.
  - Fee math, and exclusive tax at a ppm rate (8.875%), hold for JPY, USD and KWD.
  - Parsing rejects too many decimals for the currency.
  - Mixing currencies throws.
  - 0.5-minor-unit boundary cases are covered.

**P0-06 Time package.**
- The `Clock` interface, zoned conversions with the Temporal polyfill, the opening-hours model (weekly rules plus exceptions), and an `isOpenAt()` check.
- *Accept:* the DST suite from ARCHITECTURE §5 passes:
  - no slot is offered inside a spring-forward gap;
  - no slot is duplicated in a fall-back overlap;
  - Kathmandu and Chatham offsets are correct.

**P0-07 i18n package.**
- ICU catalogues, locale negotiation, a `next-intl` and `use-intl` setup, and the pseudo-locale `en-XA`.
- An ESLint rule against literal UI strings.
- A check that every key used exists in `en`, and every key in `en` is used.
- *Accept:* a planted literal fails lint. A missing key fails CI. `en-XA` renders a sample page.

**P0-08 International data: countries, phone, address.**
- Country defaults (currency, locale, first day of week, tax mode).
- E.164 parse and validate with `libphonenumber-js`.
- The free-form address type and a per-country display format.
- *Accept:* valid and invalid numbers for 10 or more countries. Addresses round-trip without being re-ordered. Validation applies to the country code only.

**P0-09 API skeleton.**
- Fastify with a zod type provider and OpenAPI generation.
- The error model: `{ code, message, details }` with i18n message keys.
- Request ids, `/health` and `/ready`, rate-limit plugin wiring, raw-body capture for webhook routes, and the zod-validated env config with boot guards.
- *Accept:* the OpenAPI snapshot is committed. A production boot with a dev setting refuses to start (tested). The raw body is available byte-exact on webhook routes.

**P0-10 Auth and roles.**
- Better Auth with email magic link, passkeys, and Google and Apple sign-in. Sessions live in Postgres.
- Business roles `owner`, `manager` and `staff` with a permission map. Staff invites.
- Every route declares its auth.
- *Accept:*
  - A route without an auth declaration fails a test.
  - A `staff` user cannot open billing or payments routes; each refusal is its own test.
  - Sessions can be revoked.
  - The login and magic-link routes are rate-limited.
  - Sign-ins and other events with no business are audited in the platform chain (ARCHITECTURE §12), never held until a business is known.
  - Two reviewers.

**P0-11 Append-only audit log.**
- An `audit_logs` table hash-chained to the previous row, with a trigger that rejects UPDATE and DELETE, no UPDATE or DELETE grant for `app_user`, and a helper `audit(ctx, { actor, action, subject, meta })`.
- *Accept:* an update or delete by `app_user` fails, and by `app_owner` the trigger rejects it. A chain verification test detects a tampered row.

**P0-12 Jobs, outbox and worker.**
- pg-boss inside the same transaction as the business write.
- A worker entrypoint, retries with back-off, a dead-letter queue, and singleton schedules.
- A heartbeat that `/ready` reads.
- *Accept:* a rolled-back transaction enqueues nothing. A committed one always enqueues. The queue-handler census passes. A stalled scheduler fails `/ready`.

**P0-13 Credentials vault.**
- Envelope encryption with AES-256-GCM and AAD, a `KeyProvider` with AWS KMS and dev implementations, the `vault_secrets` table, the caller allow-list, audited decrypts and a rotation job.
- *Accept:*
  - Ciphertext under the wrong AAD fails to decrypt.
  - The dev provider refuses to start in production.
  - Every decrypt writes an audit row.
  - Rotation re-wraps without changing plaintexts.
  - Two reviewers.

**P0-14 Notifications core and email channel.**
- `send()`, templates as i18n messages (with the census or lint check that templates hold no literal user-facing text, which P0-07 covers for JSX only), `consent_records` (append-only), `notification_log` with hashed recipients, an email provider adapter over HTTPS, and fallback ordering.
- *Accept:* a send with no consent for marketing is refused. A failed send retries, then falls back to the next channel. Logs hold no plaintext email addresses.

**P0-15 Web app skeleton, brand config, performance gates.**
- Next.js App Router, `packages/brand` (`BRAND_NAME` and the rest), next-intl, the image loader, and `size-limit` plus Lighthouse CI wired into CI.
- The next-intl request config is wired here (deferred from P0-07, which had no Next.js app): `negotiateLocale` for the locale, `loadMessages` for the messages, and `STRICT_ERROR_HANDLING` for `onError` and `getMessageFallback`, because next-intl's defaults log and render a fallback instead of throwing.
  - The same two handlers also go to a client `NextIntlClientProvider` wrapper: functions cannot be passed from the server to client components, so the client side does not get them from the request config.
  - The strict `onError` throws on `ENVIRONMENT_FALLBACK`, so the time zone (and `now` where needed) must be configured in both.
  - `negotiateLocale` returns a `Locale`, so `loadMessages(negotiateLocale(…))` type-checks without a cast.
- *Accept:* changing `BRAND_NAME` changes every rendered title. A missing brand config fails the production build. A sample page meets the storefront budget in CI.

**P0-16 Design system v1.**
- Tokens: colour, type scale, spacing, radii, motion.
- Primitives: button with press feedback, input, select, sheet or dialog, toast, list row, tabs, skeleton, empty state.
- Edge-to-edge layout rules, dark mode if adopted, Reduce Motion, and RTL-safe logical properties.
- A component gallery page.
- *Accept:* axe passes. Visual snapshots at 390 and 1440 are committed. Press feedback is under 100 ms, measured by a Playwright trace. An independent design critique is attached to the PR.

**P0-17 Census framework and first censuses.**
- The `packages/censuses` runner plus these censuses: float money, tenant coverage, raw card fields, logged personal data, bare clock, brand literals, provider-SDK boundary and mutation residue.
- *Accept:* each census has a planted-violation test that fails with file and line, and its own allow-list staleness test.

**P0-18 Observability.**
- pino with allow-list redaction, OpenTelemetry traces, Sentry with scrubbers, a metrics endpoint, and the web-vitals RUM beacon.
- *Accept:* a log of an object that contains `email` and `phone` emits neither (tested). A Sentry event holds no request body.

**P0-19 Environments and deploy pipeline.**
- Infrastructure as code for staging and production, the secret manager, a pipeline that runs migrations before the release, and per-PR web previews.
- A production deploy needs a manual approval step.
- The production step stays closed until audit head anchoring (P0-22) is live; staging does not wait for it.
- *Accept:* a staging deploy from main is green end to end, and the rollback is documented and rehearsed on staging.

**P0-20 Platform settings and feature flags.**
- Versioned, typed settings, including `fee.bps` (default 800), `trial.days`, `dunning.*` and `trial.feeMode`.
- Per-business overrides where allowed. Every change is audited.
- The dead-settings census.
- *Accept:* an unread setting fails the census. A change writes an audit row, and the old value stays retrievable.

**P0-21 Seed data and dev fixtures.**
- The six fictional businesses above, with catalogues, hours and staff, through a single `pnpm seed`.
- *Accept:* the seed is idempotent, and every edge case in the table above is present.
- As built: the data is `packages/db/seed/businesses.json`, validated by the shared packages at load (geographic zones, the country's currency, valid hours, whole minor-unit prices, unknown fields refused). `pnpm seed` creates and migrates the local `platform_dev` database and writes the businesses (inactive) and their staff memberships. The hours and catalogues are validated fixtures until their tables exist: P1-05 (hours), P1-02 (catalogue) and P0-10 (users for the staff) each extend `seedDatabase()` to write them.

**P0-22 Audit head anchoring.**
- At least hourly, a job publishes every audit chain head (each business's and the platform chain's), and the entries added since the last run, outside the database: to write-once storage with object lock, which this item provisions. The job needs a read grant on every chain and head that no role has today: add it as its own reviewed role.
- A verifier job checks each chain against its last published head (`verifyAuditChain` and `verifyPlatformAuditChain` with the known head, which recompute hashes and check the table's catalog in the application) and the exported entries against the live ones, and alerts on a mismatch: a rewrite, a cut tail or a changed table (`schema`).
- Must land before the first production deploy (product-lead ruling): P0-19's production step depends on it; its staging deploys do not.
- *Accept:* a head is published within the hour after an entry. A chain rewritten by the table owner, or cut, after its head was published raises an alert (tested), and so does a rewrite by a superuser that also forged the catalog (caught by the exported entries). A published head cannot be overwritten or deleted before its retention ends.

---

## Phase 1: Ordering, storefront, dashboard, Stripe, cash, billing, trial

| ID | Title | Area | Deps |
|---|---|---|---|
| P1-01 | Business signup and onboarding wizard | onboarding | P0-10, P0-08, P0-16 |
| P1-02 | Catalogue model | catalogue | P0-04, P0-05 |
| P1-03 | Catalogue editor (dashboard) | catalogue | P1-02, P0-16 |
| P1-04 | AI import from photo | catalogue | P1-02, P1-03, P0-12 |
| P1-05 | Opening hours and ordering windows | catalogue | P0-06, P1-01 |
| P1-06 | Tax rates | pricing | P0-05, P1-02 |
| P1-07 | Pricing engine (totals, tax, fee, tip) | pricing | P1-06, P0-20 |
| P1-08 | Storefront web | storefront | P1-02, P1-05, P0-16 |
| P1-09 | Cart, guest checkout, order placement, order state machine | checkout | P1-07, P1-08 |
| P1-10 | Fulfilment: pickup, dine-in, business delivery, flat shipping | checkout | P1-09 |
| P1-11 | Stock tracking for online selling | catalogue | P1-02, P1-09 |
| P1-12 | Order tracking page and customer notifications | checkout | P1-09, P0-14 |
| P1-13 | Business orders inbox (live) | dashboard | P1-09 |
| P1-14 | Links and QR (store and table) | storefront | P1-08 |
| P1-15 | Payments core | payments | P0-13, P0-12, P0-11, P1-09 |
| P1-16 | Stripe Connect Standard: connect | payments | P1-15 |
| P1-17 | Stripe card payments and refunds at checkout | payments | P1-16 |
| P1-18 | Cash and bank-transfer methods | payments | P1-15 |
| P1-19 | Fee ledger and accrual | billing | P1-09, P0-11, P0-20 |
| P1-20 | Plans, price book, subscriptions, invoices | billing | P1-19 |
| P1-21 | Billing rail: Stripe card on file and charge | billing | P1-20 |
| P1-22 | Dunning and ordering pause | billing | P1-21, P0-14 |
| P1-23 | Free trial lifecycle | billing | P1-20, P1-21, P1-22 |
| P1-24 | WhatsApp channel | notify | P0-14 |
| P1-25 | SMS channel with cost and fraud guard | notify | P0-14 |
| P1-26 | Dashboard home | dashboard | P1-13, P1-19 |
| P1-27 | Refunds and cancellations | payments | P1-17, P1-18, P1-19 |
| P1-28 | Legal texts and consent versioning | legal | P0-11, P1-01 |
| P1-29 | Signup risk checks and catalogue moderation | trust | P1-01, P1-02 |
| P1-30 | Phase 1 hardening: e2e, load, security review | quality | all P1 |
| P1-31 | Storefront header: cover, identity, info strip, fulfilment switcher | storefront | P1-08, P1-05, P1-07, P1-10 |
| P1-32 | Sticky category nav, scroll-spy, in-menu search | storefront | P1-08 |
| P1-33 | Item cards and item detail sheet (modifiers, quantity, instructions, deep link) | storefront | P1-08, P1-02 |
| P1-34 | Dietary and allergen tags with filters | catalogue | P1-02, P1-03, P1-33 |
| P1-35 | Sold-out / 86 handling, live availability | catalogue | P1-02, P1-33, P1-09 |
| P1-36 | Featured, popular and "goes well with" | storefront | P1-33, P1-09 |
| P1-37 | Cart persistence and offline-tolerant cart | storefront | P1-09, P1-33 |
| P1-38 | Reorder | storefront | P1-12, P1-37 |
| P1-39 | Scheduled orders | checkout | P1-05, P1-09, P1-31 |
| P1-40 | Tracking page v2 (timeline, honest ETA, I'm here, order again) | checkout | P1-12, P1-31 |
| P1-41 | SEO and share previews | storefront | P1-08, P1-33 |
| P1-42 | WCAG 2.2 AA conformance for customer pages | storefront | P1-31 … P1-40 |
| P1-43 | Storefront performance gates and RUM | storefront | P1-31 … P1-40, P0-18 |
| P1-44 | Storefront language switcher and formatting | i18n | P1-08, P0-07 |
| P1-45 | Storefront benchmark review gate | quality | P1-31 … P1-44 |

**P1-01 Business signup and onboarding wizard.**
- Covers PRODUCT J3, steps 1–2 and 4–6: the account, the business profile with defaults from the country, a slug, preview and publish.
- *Accept:* the e2e test completes signup to publish in under 10 minutes of scripted steps. Each seed country gets the correct currency, time zone and locale defaults. A taken slug is refused.

**P1-02 Catalogue model.**
- Categories, items, variants, option groups (min/max) and options with price deltas, images, availability flags, and sort order. All tenant-scoped.
- *Accept:* the isolation kit covers it. Option min/max rules are validated server-side. Prices use the money type (census). `pnpm seed` writes the seed catalogues (P0-21).

**P1-03 Catalogue editor (dashboard).**
- Create, edit, reorder and hide items, categories and options, with image upload.
- *Accept:* e2e tests cover CRUD. Optimistic UI rolls back on a server error. Edits never alter placed orders (snapshot test).

**P1-04 AI import from photo.**
- An upload is sent to the vision model (the model id is config). The response is zod-validated into a draft catalogue, which goes to a review screen, then publish.
- *Accept:*
  - A malformed model output is refused cleanly.
  - Prices are parsed with the business's currency rules.
  - Nothing goes live without explicit approval.
  - No customer data is sent to the model.
  - Fixture photos are tested for EUR, JPY and KWD menus.

**P1-05 Opening hours and ordering windows.**
- Weekly hours, holiday exceptions, and "closed now" or "opens at" labels in the business's time zone. Optional scheduled-for-later orders.
- *Accept:* DST tests for Lisbon and Austin. The storefront refuses an order outside the hours (API test). `pnpm seed` writes the seed hours (P0-21).

**P1-06 Tax rates.**
- Business-defined rates (name, `rate_ppm` in integer parts per million from 0 to 1000000, inclusive or exclusive; 8.875% = `88750`; ARCHITECTURE §4), assigned per item or category, with a default and a rounding mode. Branded `Ppm` and `Bps` types and a named tax helper that takes all of a line's rates keep the two units apart and check the range.
- *Accept:*
  - Inclusive and exclusive totals are correct for EUR, JPY and KWD, including a rate that basis points cannot express (8.875%).
  - Two inclusive rates on one line each use the sum of the rates in the denominator, and the net is the gross minus both rounded taxes, so net plus taxes equals the gross exactly.
  - Tax is rounded per line: in a snapshot of three lines, the order's tax equals the sum of the rounded line taxes, which differs from rounding the tax on the order total.
  - A rate below 0 or above 1000000 is refused (API test and database `CHECK`). A typed percent with more than 4 decimals, or with a separator the locale would not use, is refused (form parser test, including a decimal-comma locale).
  - The order snapshots each line's rates (name, ppm, inclusive or exclusive), the rounding mode and every computed tax amount; a placed order is never recomputed.

**P1-07 Pricing engine.**
- Lines with options, business discounts, the delivery or shipping charge, tax, the fee (`fee.bps` over the base from PRODUCT §3), an optional tip and the grand total. The whole quote is returned with its components.
- *Accept:*
  - Property tests: the total equals the sum of its components.
  - The fee base excludes tax and tip, including tax inside tax-inclusive prices and a taxed delivery charge (PRODUCT §3).
  - JPY and KWD rounding is correct.
  - The quote computed on the server is the only one trusted; a tampered client total is refused.

**P1-08 Storefront web.**
- The business page, categories, an item sheet with options, and a cart drawer. SSR with CDN caching and revalidation when the catalogue is edited.
- This is the shell. `docs/STOREFRONT-STANDARD.md` is the bar for every customer page, and P1-31 … P1-45 build the rest of it.
- *Accept:*
  - Storefront budgets are met (QUALITY §6) in CI.
  - axe passes.
  - `en-XA` renders without overflow.
  - Closed and paused states render.

**P1-09 Cart, guest checkout, order placement, order state machine.**
- The state machine module is the single source of every status and edge.
- `POST /orders` takes an `Idempotency-Key`, a quote id and contact details (phone in E.164 or email). Order lines and totals are snapshotted, and a status log is written (append-only).
- *Accept:*
  - Replaying the same key returns the same order.
  - An illegal transition is refused.
  - A paused business refuses the order.
  - An order without the minimum contact details is refused.
  - Two reviewers (money path).

**P1-10 Fulfilment.**
- Pickup, dine-in with a table id from the QR, business delivery (radius or zones plus the business's fee), and flat-rate shipping with a free-form address.
- *Accept:* each mode places an order end to end in e2e. An address outside the delivery radius is refused. The business's charge feeds the fee base.

**P1-11 Stock tracking.**
- Optional stock count per item or variant, decremented at order acceptance and restored on cancellation, with a sold-out state.
- *Accept:* two concurrent orders for the last unit cannot both succeed (race test). Cancellation restores the stock.

**P1-12 Order tracking page and customer notifications.**
- A tokenised tracking link with live status (SSE), the receipt with fee and tax lines, and messages on confirmation and status changes.
- *Accept:* a guessed or expired token returns 404. The receipt shows the fee line. Messages are in the customer's locale.

**P1-13 Business orders inbox.**
- Live list with sound, accept or reject with a reason, preparing, ready, completed, and "mark paid" for cash or transfer orders.
- New-order alerts repeat until they are acknowledged.
- *Accept:* a new order appears within 2 s on staging. An unacknowledged alert escalates. Every action is audited.

**P1-14 Links and QR.**
- A store link, a store QR code and a table QR code (table id), with print-ready PDF and PNG and scan counts.
- *Accept:* table QR codes carry the table into the order. A QR code for a deleted table resolves to the store without an error.

**P1-15 Payments core.**
- Tables `payment_accounts`, `payment_attempts`, `payment_events` (append-only) and `refunds`.
- The provider registry, `applyProviderState()`, webhook ingress per provider, and a reconciliation job with alerts.
- *Accept:*
  - A webhook with a bad signature is refused.
  - Mismatched amount, currency or account is refused.
  - A replayed event is a no-op.
  - Each attempt is reconciled until final.
  - The payment-state-writes census passes.
  - Two reviewers.

**P1-16 Stripe Connect Standard: connect.**
- OAuth for existing accounts and hosted onboarding for new ones. Stores only `acct_…`. Capability checks, a disconnect, and handling of deauthorisation webhooks.
- *Accept:* in test mode, the account connects and shows its capabilities. A revoked account disables card checkout at once. Flows cite Stripe's docs.

**P1-17 Stripe card payments and refunds at checkout.**
- Direct charges on the connected account through the Payment Element, which is lazy-loaded.
- The return page only triggers a server lookup.
- Refunds are made through the adapter.
- *Accept:*
  - E2e in test mode: pay, then the webhook arrives, then the order shows paid.
  - The return URL alone never marks the order paid (test).
  - A 3-D Secure challenge works.
  - A double submit creates one charge.
  - Two reviewers.

**P1-18 Cash and bank-transfer methods.**
- The business enables each method and enters bank instructions. The customer sees them with a reference. The business marks the order paid, and the action is audited.
- *Accept:* a customer cannot mark an order paid. Marking paid twice is idempotent.

**P1-19 Fee ledger and accrual.**
- `fee_ledger` (append-only) accrues at the trigger from PRODUCT §3, in the same transaction as the trigger. A refund writes a proportional reversal. Cash cancellations are flagged.
- *Accept:*
  - There is no double accrual, even under concurrent transitions.
  - The ledger sum equals the expected value over the seed scenarios.
  - The ledger cannot be updated or deleted.
  - Two reviewers.

**P1-20 Plans, price book, subscriptions, invoices.**
- Plans and prices per currency as data. Subscription states. A period-close job in the business's time zone builds an immutable invoice with numbering that has no gaps, plus a PDF.
- *Accept:* period close at a DST boundary bills exactly one period. Numbering has no gaps under concurrency. A "fee so far" endpoint matches the invoice at close.

**P1-21 Billing rail: Stripe card on file.**
- A SetupIntent saves the card on the platform account. The invoice is charged off-session, with the invoice id as the idempotency key. Payment counts only on the webhook plus a lookup.
- *Accept:* a retried charge never double-charges. A failed charge creates a dunning event. Two reviewers.

**P1-22 Dunning and ordering pause.**
- A reminder, retries on the schedule from settings, then a pause: the storefront and booking stop new orders, and accepted orders finish. Payment resumes ordering at once.
- *Accept:* a time-travel test with the fixed clock walks the whole schedule. A paused business refuses new orders. Ordering resumes within one minute of a confirmed payment.

**P1-23 Free trial lifecycle.**
- The trial starts at publish. Reminders go out at −7 and −1 days. Conversion follows `trial.feeMode`, and the business is paused at trial end without a card.
- *Accept:* both PRODUCT J6 branches pass in a time-travel e2e test.

**P1-24 WhatsApp channel.**
- The WhatsApp Business Platform Cloud API, template registry per locale, opt-in capture, delivery-status webhooks, and fallback to email or SMS.
- *Accept:* in the sandbox, a confirmation and a reminder are delivered. Without opt-in, nothing is sent and the message falls back. Webhook signatures are verified.

**P1-25 SMS channel with cost and fraud guard.**
- A global SMS provider adapter, per-country cost caps, rate limits per phone, IP and country, and a daily spend ceiling with an alert.
- *Accept:* sends are refused once a cap is reached (tested). A burst from one IP is throttled.

**P1-26 Dashboard home.**
- Today's orders and revenue, compared with the previous period. A "needs you" queue. The fee so far this month and the trial status. A recent-orders panel. Real data only.
- *Accept:* every figure is backed by an API test against seed data. The page meets the dashboard budget. An independent design critique is attached.

**P1-27 Refunds and cancellations.**
- Full and partial refunds through the provider, allocated across lines. Fee reversals. Customer and business cancellation rules by state.
- *Accept:* partial refunds sum exactly. A refund over the paid amount is refused. A cash refund is recorded, never sent through a provider. Two reviewers.

**P1-28 Legal texts and consent versioning.**
- Terms, privacy notice and business agreement as versioned documents. Acceptance is recorded at signup and checkout. A version bump forces re-acceptance. The texts are marked as drafts until counsel approves them.
- *Accept:* a version bump blocks dashboard actions until the business re-accepts. Acceptance rows are append-only.

**P1-29 Signup risk checks and catalogue moderation.**
- Signup velocity limits, email-domain checks, and a prohibited-category classifier on publish and on edit (the list is held as data). A hold state blocks orders.
- *Accept:* a seeded prohibited item blocks publish. A held business can edit but cannot take orders.

**P1-30 Phase 1 hardening.**
- All of journeys J1, J3, J4, J5 and J6 in Playwright.
- A k6 load test at 10× peak.
- A security review of money, auth and tenancy by two independent reviewers.
- A performance audit against the budgets.
- *Accept:* every check is green, and the findings are fixed or ticketed with a severity. No S0 or S1 is open.

### Storefront standard items (P1-31 … P1-45)

These build `docs/STOREFRONT-STANDARD.md` on top of the P1-08 shell. Each PR cites the section of the standard it implements, and each meets the storefront budgets of QUALITY §6.

**P1-31 Storefront header.**
- Cover in a fixed aspect box (never lazy, `fetchpriority="high"`), logo, name as `h1`, info strip (open status in the business time zone, ETA for the selected mode from the quote, delivery fee and minimum, Details sheet with hours, exceptions, address, phone, fee rules and policies), and the fulfilment switcher with address-first delivery check. Standard §3.
- *Accept:*
  - Open/closed labels are correct across the Lisbon and Austin DST transitions (fixed clock).
  - The ETA shown equals the server quote for that mode (API + e2e).
  - An address outside every zone is told so before any item is added; one inside shows that zone's fee and minimum.
  - A table-QR visit locks dine-in to that table.
  - No cover → the designed fallback renders; CLS stays ≤ 0.02 with and without a cover.

**P1-32 Sticky category nav.**
- Sticky chips (mobile) / left rail (desktop), scroll-spy, tap-to-section, in-menu search that filters in place. Standard §3 row 6.
- *Accept:* the active chip matches the section in view (e2e at 390 and 1440); focus is never hidden under sticky bars (WCAG 2.4.11 test that tabs through the menu); search finds items by name and description in `en` and a non-Latin locale; Reduce Motion turns the scroll instant.

**P1-33 Item cards and item detail sheet.**
- Card states (available, sold out, limited stock), deep link `?item=`, option groups with Required/Optional and min/max wording, one level of nested groups, quantity stepper, optional special instructions (business setting, 140 chars), sticky add button with live total, edit from cart. Standard §3.1–§3.2.
- *Accept:*
  - Tapping Add with an unmet required group scrolls to it and announces it; the server still refuses an invalid selection (API test).
  - The live total equals the server quote for 50 random option combinations (property test against P1-07).
  - Back closes the sheet and restores scroll position; a shared `?item=` link opens the sheet on first load.
  - Sheet first frame ≤ 100 ms after tap on the lab profile (Playwright trace).
  - Cards without photos render the text-only layout with no empty image box.

**P1-34 Dietary and allergen tags.**
- Taxonomy as data (diets + EU and US allergen lists), business-set tags in the catalogue editor, AI-import suggestions that stay unpublished until confirmed, filter chips, allergen notice. Standard §5.
- *Accept:* an AI-suggested tag is invisible on the storefront until confirmed (API + e2e); filters combine with search; every tag has an accessible name; the allergen notice shows on every page with tags.

**P1-35 Sold-out / 86.**
- Item and option availability with end-of-day / until-time / indefinite durations, show-greyed or hide, `availability_events` append-only, live push to open storefronts and carts, checkout revalidation per line. Standard §4.1.
- *Accept:*
  - "Until end of day" restores at the business's day start across a DST change (fixed clock).
  - An open storefront updates within 5 s (e2e with two browsers).
  - Checkout refuses a line that sold out after it was added, naming the line.
  - Stock reaching zero (P1-11) marks the item sold out; restoring stock restores it.
  - `availability_events` cannot be updated or deleted.

**P1-36 Featured, popular and goes-well-with.**
- Business-picked featured (≤ 6); nightly popular job (28 days, ≥ 10 distinct accepted orders); business pairs then co-purchase pairs (≥ 20 shared orders); item sheet (≤ 3) and one cart row (≤ 6). Standard §4.2–§4.3.
- *Accept:* below the threshold the Popular section is absent (not empty); a sold-out item never appears as an upsell; nothing is pre-selected; no upsell renders in checkout; aggregate impression/add counts contain no personal data (logged-data census).

**P1-37 Cart persistence and offline tolerance.**
- Versioned `localStorage` cart per business; service worker caching shell and last menu (stale-while-revalidate); reconnect revalidation showing changed prices; placement retry with the same `Idempotency-Key`. Standard §4.4, §10.
- *Accept:*
  - Reload, tab close and airplane-mode browsing keep the cart (e2e with network emulation).
  - A price changed on the server shows "was …" after reconnect, and the server total is the one charged.
  - Dropping the network after "Place order" and restoring it yields exactly one order (API + e2e).
  - A cart schema bump discards the old cart with a notice, without a crash.

**P1-38 Reorder.**
- Last 10 order tokens per business on the device; "Order again" on the storefront and tracking page; rebuild at current prices and availability with a list of differences. Standard §4.6.
- *Accept:* reorder of an order with one sold-out line and one changed price lists both before opening the cart; tokens never leave the device except to fetch their own order; an expired token is skipped silently.

**P1-39 Scheduled orders.**
- Business settings (on/off, max days ahead default 7, minimum lead time), 15-minute slots from ordering windows in the business time zone, aligned to :00/:15/:30/:45 (ARCHITECTURE §5), device-zone note, `.ics`, "Scheduled" labels everywhere. Standard §4.7.
- *Accept:* no slot inside a spring-forward gap and no duplicate in a fall-back overlap (Lisbon, Austin); a slot outside the windows is refused by the API; the order stores the slot as instants; the confirmation and tracking page show the same slot.

**P1-40 Tracking page v2.**
- Timeline with timestamps, honest ETA updated from the quote, "running late" after the promise, receipt, contact-the-business, "Order again", pickup "I'm here" alert to the business, background-tab refresh. Standard §4.9.
- *Accept:* "I'm here" reaches the orders inbox within 2 s and is audited; the ETA never moves earlier before `ready`; after the promise passes, "running late" shows (fixed clock); reopening a backgrounded tab shows the current status within 1 s.

**P1-41 SEO and share previews.**
- Server HTML with full menu, titles and descriptions, `Restaurant`/`LocalBusiness` JSON-LD without self-review markup, Open Graph + Twitter tags, generated share images per business and item, canonical, `hreflang`, per-business sitemap, `noindex` for unpublished/held/paused/preview, slug redirects. Standard §9.
- *Accept:* JSON-LD validates against schema.org types in a unit test and contains no `aggregateRating`/`review`; a held business serves `noindex`; an old slug answers 308 to the new one; the share image renders for EUR, JPY and KWD prices; the menu text is present with JS disabled.

**P1-42 WCAG 2.2 AA conformance.**
- Audit and fixes for storefront, item sheet, cart, checkout and tracking against standard §12.
- *Accept:* axe has no serious/critical issue on every customer page; keyboard-only J1 passes; accessibility-tree snapshots of the item sheet and checkout are committed; 320 px / 200% zoom has no horizontal scroll; the manual VoiceOver/TalkBack script is attached with results.

**P1-43 Storefront performance gates and RUM.**
- Adds the standard §13 rows to QUALITY §6 as CI gates (booking and tracking pages, menu HTML ≤ 60 KB gzipped for the 150-item fixture, sheet open, add-to-cart, 500-item scroll), RUM dashboards by country and connection.
- *Accept:* each new gate fails CI on a planted regression (an un-sized image, a 100 KB script, a lazy hero); the RUM beacon reports LCP, CLS and INP for the storefront by country with no personal data.

**P1-44 Storefront language switcher and formatting.**
- Locale switcher for the launch locales, viewer-locale formatting of money and dates in the business currency and time zone, `lang` on business content, no currency conversion. Standard §11.
- *Accept:* switching locale keeps the cart and scroll position; `en-XA` shows no overflow on cards, sheet, cart or checkout (screenshot diff); KWD shows three decimals and JPY none in every locale.

**P1-45 Storefront benchmark review gate.**
- Independent design critique and the side-by-side task test of standard §14 on a mid-range Android over throttled 4G.
- *Accept:* the critique, recordings and Lighthouse/axe/RUM evidence are attached; every finding is fixed or ticketed with a severity; no S0–S2 storefront finding is open.

---

## Phase 1b: Kitchen display and smart quotes

Builds v1 of `docs/KITCHEN-AND-DISPATCH.md`. It can start once Phase 1 ordering (P1-09, P1-13) is merged and runs in parallel with the end of Phase 1 and with Phase 2. Branches are named `p1b-<nn>-<slug>`.

| ID | Title | Area | Deps |
|---|---|---|---|
| P1B-01 | Kitchen model: stations, routing, tickets, kitchen events | kitchen | P1-09, P1-02, P1-13, P0-11 |
| P1B-02 | Kitchen device pairing and device-token auth | auth | P0-10, P1B-01 |
| P1B-03 | KDS prep station screen: bump, recall, colour by age, 86, offline queue | kitchen | P1B-01, P1B-02, P0-16, P1-35 |
| P1B-04 | Expo screen, all-day view, kitchen status | kitchen | P1B-03 |
| P1B-05 | Printer fallback and print adapters | kitchen | P1B-01, P0-13 |
| P1B-06 | Learned prep times | kitchen | P1B-03 |
| P1B-07 | Smart quote engine v1 | kitchen | P1B-06, P1-07, P1-31 |
| P1B-08 | Capacity, auto-throttle and pause | kitchen | P1B-07, P1-39, P0-20 |
| P1B-09 | Fire timing: scheduled fire and item staggering | kitchen | P1B-06, P1-39 |
| P1B-10 | Kitchen analytics v1 and Phase 1b hardening | kitchen | P1B-04, P1B-07, P1B-08, P1-26 |

**P1B-01 Kitchen model.**
- Tables `stations`, `station_routes`, `kitchen_tickets`, `kitchen_ticket_items`, `kitchen_events` (append-only); projection from `order.accepted`; routing by category, item, option and fulfilment with assembly-line steps and a default station; links to the order state machine (first fire → `preparing`, expo/last bump → `ready`). Doc §2–§3.4, §9–§10.
- *Accept:*
  - Every active seed item resolves to at least one station (census-style test).
  - A ticket is created exactly once per accepted order, even when the event is delivered twice.
  - Menu edits after acceptance do not change the ticket (snapshot test).
  - The kitchen module cannot write `orders.status` directly (test through the state machine; illegal transition refused).
  - `kitchen_events` cannot be updated or deleted; the isolation kit covers every new table.

**P1B-02 Kitchen device pairing.**
- One-time pairing code (8 chars, 10 min, single use) created by owner/manager; exchanged for a hashed, revocable device token scoped to business + station; new route auth kind "kitchen device". Doc K2.
- *Accept:* a used or expired code is refused; a revoked token is refused on the next request and SSE reconnect; a device token cannot call any non-kitchen route nor another business's kitchen (isolation kit, 404); pairing and revocation are audited; pairing is rate-limited. Two reviewers.

**P1B-03 KDS prep station screen.**
- Full-screen web route, tickets for the station, tap-item / bump-ticket, recall last 10, colour by relative age with icon + text, alert sound, 86 from the line, Wake Lock, IndexedDB offline queue with client event ids. Doc §3.1–§3.3, §3.5, §3.7.
- *Accept:*
  - New ticket visible ≤ 2 s p95 after acceptance on staging; bump feedback ≤ 100 ms (trace).
  - Bumps made offline replay once each on reconnect (duplicate client event id is a no-op).
  - The colour state changes at 80% and 100% of predicted prep (fixed clock), and each state has a non-colour cue.
  - 40 open tickets render at 60 fps on the low-end tablet profile; arriving tickets do not move the ticket being touched.
  - 86 from the line reaches the storefront within 5 s.

**P1B-04 Expo, all day, kitchen status.**
- Expo screen with per-item station state, "ready to pack", priority, fire now, print; all-day counts with modifier grouping and optional held items; manager kitchen status. Doc §3.1.
- *Accept:* expo bump moves the order to `ready` and notifies the customer; all-day counts equal the sum of unfinished fired items (property test); priority moves the ticket to the front at every station within 1 s; recall restores the ticket on the chosen devices only.

**P1B-05 Printer fallback.**
- `printing` module with one adapter per printer vendor's HTTPS pull protocol (vendor docs cited), browser-print last resort, per-station mode (always / when dark / never), heartbeat-based dark detection, idempotent print jobs. Doc §3.6.
- *Accept:* a station with no heartbeat for 20 s prints each newly fired ticket exactly once; a re-polling printer gets no duplicate job; the returning screen marks those tickets "printed while offline"; printer credentials, if any, live only in the vault.

**P1B-06 Learned prep times.**
- Nightly and on-demand job computing per item × station n, p50, p80 over 28 days with outlier drop; versioned `prep_stats`; cold-start chain (item → category → business base). Doc §4.1.
- *Accept:* with fewer than 20 samples the business default is used; a forgotten bump (> 4× median) is excluded; stats versions are immutable and the quote references one; fixture data gives the expected p50/p80 exactly.

**P1B-07 Smart quote engine v1.**
- Deterministic model of doc §4.2 computed with the pricing quote; range shown on storefront and checkout; promise frozen on the order; inputs recorded in `quotes`; kitchen simulator for accuracy. Doc §4.
- *Accept:*
  - The simulator meets ≥ 85% ready-by-promise and median absolute error ≤ 4 min on the lunch-rush, quiet and one-cook-absent scenarios for the seed restaurants.
  - Quotes are clamped to the business min/max; scheduled orders are excluded from the backlog until fire time.
  - The storefront ETA, checkout ETA and confirmation promise are the same values (e2e).
  - The quote API meets the 150 ms p95 storefront read budget.

**P1B-08 Capacity, auto-throttle and pause.**
- Capacity per 15-minute slot (items or kitchen-minutes); states normal / busy / very busy / paused with business limits; manual extend and pause; honest customer messaging; `throttle_events` append-only plus audit. Doc §5.1–§5.2, K7–K8.
- *Accept:*
  - A time-travel test walks normal → busy → very busy → paused → normal with the right storefront message at each step.
  - Auto-pause never happens when the business disallows it, and never lasts beyond the max pause length.
  - Full slots vanish from the scheduled picker; accepted orders continue during a pause.
  - Every state change notifies the business and writes an audit row.

**P1B-09 Fire timing.**
- Scheduled orders fire at promise − predicted prep − pack buffer (not earlier than 60 min before); optional item staggering; throttled ASAP fire-at-once (hold as a setting); expo "fire now". Doc §5.3.
- *Accept:* a scheduled order fires at the computed instant across a DST change (fixed clock); staggered items in the fixture finish within 1 min of each other in the simulator; items without stats fire at once.

**P1B-10 Kitchen analytics v1 and hardening.**
- Ticket time, station time, late orders, quote accuracy, item performance, throttle time, station speed (no per-person metrics), on the dashboard and API with one shared definition per metric; Phase 1b e2e, load and security review. Doc §7.
- *Accept:* every figure is backed by an API test against seeded kitchen events; no metric exposes a staff member individually; a k6 test at 10× peak shows KDS fan-out within budget; device-token routes pass a two-reviewer security review; no S0/S1 open.

---

## Phase 2: Booking

| ID | Title | Area | Deps |
|---|---|---|---|
| P2-01 | Services model (duration, price, buffers, deposit) | booking | P1-02 |
| P2-02 | Staff, schedules, time off | booking | P2-01, P0-06 |
| P2-03 | Availability engine | booking | P2-02 |
| P2-04 | Booking page (web slot picker) | booking | P2-03, P1-08 |
| P2-05 | Booking creation with slot hold; no double booking | booking | P2-03, P1-09 |
| P2-06 | Deposits through payment plugs | payments | P2-05, P1-17 |
| P2-07 | Reminders, reschedule and cancel links | notify | P2-05, P1-24 |
| P2-08 | No-show and cancellation policy | booking | P2-06 |
| P2-09 | Business calendar (dashboard) | dashboard | P2-05 |
| P2-10 | Booking fee accrual into billing | billing | P2-05, P1-19 |
| P2-11 | Booking: service menu and staff pick | booking | P2-04 |
| P2-12 | Booking: slot picker quality, hold countdown, policy and deposit display | booking | P2-04, P2-05, P2-06 |
| P2-13 | Booking: confirmation and manage page | booking | P2-07, P2-12 |

Acceptance criteria:
- **P2-03 Availability engine.**
  - Slots are generated in the business's time zone from staff schedules minus bookings, buffers and minimum notice.
  - Every case in the DST suite passes: the Nairobi, Kuwait City and Kathmandu seeds, and Lisbon across a transition.
- **P2-05 Booking creation.**
  - A Postgres exclusion constraint on `(staff_id, tstzrange)` refuses overlapping bookings.
  - A slot hold expires after a set time.
  - A race test with two customers on one slot produces exactly one booking.
- **P2-06 Deposits.**
  - The booking is confirmed only on the payment's server confirmation.
  - A hold that expires during payment refunds or voids the payment automatically.
  - Two reviewers.
- **P2-07 Reminders.** They are sent at configurable offsets in the recipient's locale. Reschedule and cancel links are tokenised and follow the policy.
- **P2-08 No-show policy.** Deposit forfeit or refund follows the business's policy, and the fee accrues per PRODUCT §3.
- **P2-09 Business calendar.** Day and week views per staff member, drag to move a booking with conflict refusal, and blocking time. Each item meets the dashboard budget.
- **P2-10 Booking fee accrual.**
  - Completion or a kept no-show accrues the fee exactly once.
  - A cancellation does not accrue.
- **P2-11 Service menu and staff pick** (`STOREFRONT-STANDARD.md` §6).
  - Services with duration, price or "from" price, deposit badge and add-ons with extra time; "Anyone available" first and default; only staff who offer the service are listed.
  - Booking and tracking pages meet the storefront budgets; axe passes; `en-XA` has no overflow.
- **P2-12 Slot picker quality.**
  - A 14-day date strip with button alternatives to swiping, disabled days with a reason, "Next available" jump, grouped times, business time zone with a device-zone note.
  - The hold countdown is visible and announced; expiry returns to the same day.
  - Price, service fee line, deposit, balance and the cancellation policy in plain words appear before contact details.
  - Changing day causes no layout shift (CLS ≤ 0.02); the Kathmandu and Lisbon seeds show correct times.
- **P2-13 Confirmation and manage page.**
  - Confirmation only after server-confirmed deposit; `.ics` download; reschedule and cancel follow the policy and show the deposit outcome before the customer confirms.
  - A guessed manage token returns 404; actions are idempotent.

---

## Phase 3: The app (Expo): customer mode + business mode

One app serves customers and businesses (PRODUCT.md, "Decision — one app"). It ships with the public launch: this phase runs in parallel with Phases 1 and 2, each item starting as soon as its dependencies land.

| ID | Title | Area | Deps |
|---|---|---|---|
| P3-01 | App skeleton: auth, i18n, brand config, native design system | mobile | P0-10, P0-07, P0-16 |
| P3-02 | Orders inbox with push and sound | mobile | P3-01, P1-13 |
| P3-03 | Catalogue editing and camera AI import | mobile | P3-01, P1-04 |
| P3-04 | Bookings calendar | mobile | P3-01, P2-09 |
| P3-05 | Business settings, payments status, billing view | mobile | P3-01, P1-21 |
| P3-06 | Performance and feel gates | mobile | P3-02 |
| P3-07 | Store listings and release pipeline | mobile | P3-06 |
| P3-08 | KDS screens in the business app | mobile | P3-01, P1B-04 |
| P3-09 | Driver role, duty status and shifts | dispatch | P0-10, P3-01, P1-10 |
| P3-10 | Dispatch board with batch suggestions | dispatch | P3-09, P1B-07 |
| P3-11 | Driver mode: runs, statuses, proof of delivery | dispatch | P3-10 |
| P3-12 | Cash collected and shift cash summary | dispatch | P3-11, P1-18 |
| P3-13 | Live customer tracking map | dispatch | P3-11, P1-40 |
| P3-14 | Customer mode: home, marketplace discovery, search, nearby | mobile | P3-01, MKT-01 |
| P3-15 | Customer mode: store page, item sheet, cart, checkout via the business's provider | mobile | P3-01, P1-31 |
| P3-16 | Customer mode: order and booking tracking, history, receipts, one-tap reorder | mobile | P3-15, P1-40 |
| P3-17 | Customer accounts: passkeys, saved addresses, favourites, notification settings | mobile | P3-01, P0-10 |
| P3-18 | Mode switch: one account as customer and business member, role-based business mode | mobile | P3-01, P0-10 |
| P3-19 | Push notifications for customers (order status, booking reminders) with per-locale templates | mobile | P3-16 |
| P3-14 | Delivery zone editor (map polygons, per-zone minimum, minutes, hours) | dispatch | P1-10, P1B-07 |
| P3-15 | Delivery analytics and opt-in per-person speed | dispatch | P3-13, P1B-10 |

Acceptance criteria:
- **P3-01 App skeleton.**
  - Bundle ids and the app name come from the brand config.
  - Native modules are guarded so that an older binary never crashes on a newer JS bundle.
  - The app has a version gate.
- **P3-02 Orders inbox.** Push notifications for new orders repeat until acknowledged. The app works on a tablet layout.
- **P3-05 Settings and billing.** Billing management follows the current app-store rules, checked against the stores' guidelines and cited in the PR.
- **P3-06 Performance and feel.**
  - The budgets in QUALITY §6 are measured on a mid-range Android release build.
  - Press feedback uses one shared implementation, and animations run on the UI thread.
- **P3-07 Release.** A store release happens only on the product lead's go. Store answers are truthful.

Kitchen and dispatch v2 (`docs/KITCHEN-AND-DISPATCH.md` §6–§7). The platform employs no drivers: these items give a business's own staff the tools.

- **P3-08 KDS in the app.** The prep, expo and all-day screens run in the business app with the same device pairing and offline queue as the web KDS. *Accept:* the P1B-03 and P1B-04 acceptance tests pass against the app build on a tablet; animations run on the UI thread.
- **P3-09 Driver role and shifts.**
  - `driver` role in the permission map; on/off duty; `driver_shifts`. A driver sees only their assigned deliveries, only while assigned.
  - *Accept:* a driver cannot read unassigned orders, other drivers' runs, payments, billing or catalogue routes (one refusal test each); an off-duty driver cannot be assigned. Two reviewers (auth).
- **P3-10 Dispatch board.**
  - Ready soon / Assigned / On the road / Done; assign by button or drag; batch suggestions (ready within 10 min, drop-offs within 2 km, max 3, nearest-neighbour + 2-opt via the `routing` adapter with straight-line fallback), each showing predicted lateness per stop; never auto-assigns in v2.
  - *Accept:* the batch fixture returns the expected groups and stop order; a batch that would break a promise is flagged; reassigning updates the customer ETA within 2 s; every assignment is a `delivery_events` row.
- **P3-11 Driver mode.**
  - Run list, hand-off to the device's maps app, Picked up (order → `out for delivery`), Arriving, Delivered with proof (photo or 4-digit PIN per business setting), Couldn't deliver with a reason (back to the board).
  - *Accept:* a wrong PIN is refused and rate-limited; PINs are stored hashed; photos are deleted after 30 days by the retention job; statuses queued offline replay once; order statuses change only through the state machine.
- **P3-12 Cash collected.**
  - The driver enters the cash received for an unpaid cash order; this is the audited mark-paid (GUARDRAILS §1.4); shift-end summary of expected vs entered, confirmed by a manager; differences recorded, never edited.
  - *Accept:* marking twice is idempotent; a customer or a non-assigned driver cannot mark paid; `cash_collections` is append-only; no platform ledger or payout is touched (test asserts no payment-provider call). Two reviewers (money).
- **P3-13 Live customer tracking map.**
  - Map on the tracking page only while that order is out for delivery; position ≤ every 10 s, rounded to ~50 m until within 500 m; stops-ahead count; first name only; contact routes to the business.
  - *Accept:* the token for order A never returns the position for a run after A is delivered or reassigned (test); collection stops when the driver goes off duty; raw positions older than 72 h are deleted by the retention job; positions never appear in logs (logged-data census).
- **P3-14 Delivery zone editor.**
  - Map polygon and radius zones, per-zone fee, minimum, extra minutes for the quote and hours; overlapping zones charge the lowest fee.
  - *Accept:* point-in-zone tests cover polygons crossing the antimeridian and holes; the storefront shows the right fee and minimum per test address; the quote adds the zone minutes.
- **P3-15 Delivery analytics and per-person speed.**
  - Delivery time, on-time %, runs, failures by reason, cash variance; per-person speed only behind an owner setting, an in-app staff notice and the country allow-list cleared by counsel (PRODUCT Q9).
  - *Accept:* with the setting off, no API returns per-person figures (test); with it on in a non-cleared country, it stays off; every figure is backed by an API test.

---

## Phase 4: Marketplace

| ID | Title | Area | Deps |
|---|---|---|---|
| P4-01 | Public listings projection and publish controls | marketplace | P1-08 |
| P4-02 | Search (full text + trigram) and geo (PostGIS) | marketplace | P4-01 |
| P4-03 | City and category landing pages with SEO | marketplace | P4-02 |
| P4-04 | Optional customer accounts (history, favourites) | marketplace | P1-09, P0-10 |
| P4-05 | Verified-order reviews and business replies | marketplace | P4-04 |
| P4-06 | Ranking, moderation, reporting | marketplace | P4-02, P1-29 |
| P4-07 | Ratings and reviews on the storefront | storefront | P4-05, P1-31 |

Acceptance criteria:
- **P4-01 Public listings.**
  - The marketplace role can read only `public_listings`, never tenant tables (tested).
  - Unpublishing removes the business from the marketplace within one minute.
- **P4-03 Landing pages.**
  - Pages meet the storefront budgets.
  - Pages work in every launch locale, with `hreflang` tags.
- **P4-05 Reviews.**
  - Only a customer with a completed order can review.
  - Ratings are never fabricated.
  - A business with too few reviews shows "no rating yet", not a low score.
- **P4-07 Storefront ratings** (`STOREFRONT-STANDARD.md` §8).
  - The info strip shows no rating before reviews exist, "No rating yet" below the threshold (setting, default 5), then the average to one decimal with the count; a reviews sheet shows business replies.
  - No review structured data for the business on its own page (test); the figure equals the API's verified-review aggregate.

---

## Phase 5: More payment plugs and regions

| ID | Title | Area | Deps |
|---|---|---|---|
| P5-01 | PayPal (OAuth) | payments | P1-15 |
| P5-02 | Square (OAuth) | payments | P1-15 |
| P5-03 | Mercado Pago (OAuth) | payments | P1-15 |
| P5-04 | Paystack (keys via vault) | payments | P1-15, P0-13 |
| P5-05 | Razorpay (keys via vault) | payments | P1-15, P0-13 |
| P5-06 | PowerTranz (keys via vault, hosted page) | payments | P1-15, P0-13 |
| P5-07 | M-Pesa and local mobile money (keys via vault) | payments | P1-15, P0-13 |
| P5-08 | Local billing rails for the platform invoice | billing | P1-21 |
| P5-09 | More launch locales, then RTL | i18n | P0-07 |
| P5-10 | Multi-location businesses | tenancy | P1-30 |
| P5-11 | Business-entered content translations (items, categories, services) | i18n | P5-09, P1-44 |

**Acceptance criteria for every adapter:**
- It passes the shared provider contract suite:
  - create, then confirm by server lookup;
  - a verified webhook;
  - mismatch refusal;
  - replay no-op;
  - refunds;
  - reconciliation of pending attempts;
  - capabilities.
- The provider's own docs are cited.
- No raw card data. Keys only through the vault.
- Two reviewers.

**P5-08 Local billing rails** add bank transfer, recorded by a person with a reference and **a second person's approval**, plus mobile-money rails. The same no-double-charge tests apply.

**P5-11 Content translations.** Businesses may add translations of item, option, category and service names and descriptions per locale; the storefront shows the viewer's locale when a translation exists, else the original with its own `lang`. *Accept:* a missing translation falls back per field without mixing languages inside one string; AI-drafted translations stay unpublished until the business approves them; JSON-LD and share previews use the page's locale.

---

## Phase 6: Kitchen and dispatch v3

Optional, data-driven additions from `docs/KITCHEN-AND-DISPATCH.md` §8 and §11. Each ships behind a flag, off by default.

| ID | Title | Area | Deps |
|---|---|---|---|
| P6-01 | Pass photo at expo bump | kitchen | P1B-04, P3-08 |
| P6-02 | AI quality check against the ticket | kitchen | P6-01, P1-04 |
| P6-03 | ML quote model with deterministic fallback | kitchen | P1B-07, P1B-10 |
| P6-04 | Multi-location dispatch and driver sharing between a business's own locations | dispatch | P5-10, P3-10 |
| P6-05 | Staffing forecasts for kitchen and drivers | kitchen | P1B-10, P3-15 |
| P6-06 | Automatic dispatch and pickup arrival detection (opt-in) | dispatch | P3-10, P3-13 |

Acceptance criteria:
- **P6-01 Pass photo.** Cropped to the pass area, faces blurred on the device before upload, 30-day retention, optional sharing on the tracking page; off until counsel clears the country (PRODUCT Q9). A test asserts no upload happens with the flag off.
- **P6-02 AI quality check.** Warns only after reaching precision ≥ 95% on a labelled set; never blocks a bump; sends no customer data to the model; model id is configuration.
- **P6-03 ML quote model.** Ships only if it beats the P1B-07 model on held-out data for both ready-by-promise and median absolute error; the deterministic model remains the fallback when features are missing or the model errors.
- **P6-04 Multi-location dispatch.** A driver can be shared only between locations of the same business; tenant isolation tests prove no cross-business assignment.
- **P6-05 Staffing forecasts.** Hourly forecasts of cooks and drivers needed, from the business's own history; back-tests on seed data within ±1 person for 80% of hours.
- **P6-06 Automatic dispatch and arrival detection.** Auto-assign only when the business enables it and only to on-duty drivers; arrival detection uses the customer's location only after an explicit opt-in on the tracking page and only until pickup.

---

## Documents track (DOC)

Builds `docs/RECEIPTS-AND-DOCUMENTS.md`. Items run alongside the phases named in the **Phase** column; their Deps decide when each can start. Branches are named `doc-<nn>-<slug>`. Items marked **counsel** stay switched off until counsel rules (GUARDRAILS §6.3).

| ID | Title | Area | Phase | Deps |
|---|---|---|---|---|
| DOC-01 | Document core: series, gap-free numbers, verify ids, canonical core + hash, party blocks, templates | documents | 1 | P0-04, P0-05, P0-06, P0-11 |
| DOC-02 | Customer order receipt: web page, PDF, print CSS | documents | 1 | DOC-01, P1-07, P1-09, P1-17, P1-18 |
| DOC-03 | Receipt delivery: email, WhatsApp, SMS link | documents | 1 | DOC-02, P0-14, P1-24, P1-25 |
| DOC-04 | Refund and partial-refund receipts | documents | 1 | DOC-02, P1-27 |
| DOC-05 | Public verify page | documents | 1 | DOC-01 |
| DOC-06 | Thermal printing: kitchen tickets and customer receipts (Star CloudPRNT, Epson ePOS-Print) | documents | 1b | P1B-05, DOC-02 |
| DOC-07 | Booking documents: confirmation, change/cancellation, deposit and balance receipts | documents | 2 | DOC-02, P2-05, P2-06, P2-07, P2-08 |
| DOC-08 | Platform invoice document and fee statement annex | billing | 1 | DOC-01, P1-19, P1-20 |
| DOC-09 | Platform credit notes | billing | 1 | DOC-08 |
| DOC-10 | Tax treatment of platform invoices per country (**counsel**) | billing | 1 | DOC-08 |
| DOC-11 | Business statements: daily close and monthly | dashboard | 1 | P1-18, P1-19, P1-26, P1-27 |
| DOC-12 | CSV exports | dashboard | 1 | DOC-11, DOC-01 |
| DOC-13 | Accounting exports: QuickBooks Online and Xero journal files with account mapping | dashboard | 1 | DOC-12 |
| DOC-14 | Document retention, erasure and legal hold | privacy | 1 | DOC-01, P0-12 |
| DOC-15 | Fiscal regimes table, honest non-fiscal labelling, business fiscal instructions | documents | 1 | DOC-02 |
| DOC-16 | Fiscal provider interface and contract suite | documents | 5 | DOC-15, P0-13 |
| DOC-17 | Mexico CFDI 4.0 via a PAC, incl. global CFDI (**counsel**) | documents | 5 | DOC-16 |
| DOC-18 | Brazil NFC-e / NF-e via an authorised emitter (**counsel**) | documents | 5 | DOC-16 |
| DOC-19 | India GST e-invoice (IRP) and B2C dynamic QR (**counsel**) | documents | 5 | DOC-16 |
| DOC-20 | Kenya eTIMS (VSCU/OSCU integration) (**counsel**) | documents | 5 | DOC-16 |
| DOC-21 | Ghana E-VAT, Nigeria national e-invoicing, Dominican Republic e-CF, Colombia POS electronic document: research, then one adapter per country (**counsel**) | documents | 5 | DOC-16 |
| DOC-22 | EU/UK structured B2B e-invoices (EN 16931) for business buyers (**counsel**) | documents | 5 | DOC-16 |
| DOC-23 | Direct accounting sync (QuickBooks Online, Xero APIs) | dashboard | 5 | DOC-13, P0-13 |

**DOC-01 Document core.**
- Tables `document_series`, `documents`, `document_parties`, `document_deliveries`, `document_templates` (global), `fiscal_regimes` (global); gap-free allocation in the issuing transaction; 128-bit verify ids; canonical core without personal data hashed with SHA-256; party block separate; immutable template versions. Spec §4, §11.
- *Accept:*
  - Concurrent issuing in one series yields consecutive numbers with no gaps or duplicates; a rolled-back transaction consumes no number.
  - `documents` and `document_parties` reject UPDATE and DELETE (trigger + grant tests); the isolation kit covers every tenant table.
  - The core never contains customer personal data (census over the core schema).
  - Re-rendering a document from its core and template version gives byte-identical output.
  - Two reviewers (evidence and tenancy).

**DOC-02 Customer order receipt.**
- Content of spec §3 on web, PDF and A4/Letter print; issued at the paid or completion trigger; seller statement and honest title (R1, R2).
- *Accept:*
  - Totals equal the frozen order snapshot to the minor unit for the EUR, JPY and KWD seeds (property test).
  - Card orders show brand + last 4 from the provider and nothing more; a card order unconfirmed by the server has no receipt yet.
  - The service fee renders correctly in both display modes; tax-inclusive and exclusive cases match P1-06.
  - `en`, `en-XA` and a non-Latin locale render with no overflow on screen and in the PDF.
  - The footer names the business as seller and reads the brand name from config (brand-literal census).

**DOC-03 Receipt delivery.**
- Email (link + summary, optional PDF attachment), WhatsApp utility template with the link, SMS short link; consent and channel order per ARCHITECTURE §10.
- *Accept:* without WhatsApp opt-in nothing goes to WhatsApp and the next channel is used; SMS carries only the link and respects cost caps; `document_deliveries` holds hashed recipients only; the receipt is always reachable from the tracking page.

**DOC-04 Refund receipts.**
- One `RFD` per refund, linked to the receipt, with refunded lines, tax per rate, proportional fee and the remaining paid amount.
- *Accept:* two partial refunds then a final one sum exactly to the original (allocation test); a cash refund's receipt says cash and no provider is called; the original receipt is never changed and its verify page shows the chain.

**DOC-05 Public verify page.**
- `/{locale}/d/{verifyId}`, `noindex`, rate-limited, summary without personal data, state and chain, embedded-hash check.
- *Accept:* a guessed id and a missing id return the same 404; no name, address, line or payment detail appears (test over every document type); an altered PDF fails the hash check; the page meets the storefront budgets.

**DOC-06 Thermal printing.**
- Star CloudPRNT and Epson ePOS-Print adapters in the P1B-05 `printing` module (vendor docs cited), 58/80 mm layouts, raster mode for non-Latin scripts, kitchen ticket with order QR, customer receipt with verify QR, auto-print rules, idempotent jobs.
- *Accept:* golden-file tests for both widths and both vendors; a Japanese and an Arabic-script receipt print through raster mode; a re-poll never duplicates a job; the kitchen QR opens only for a signed-in staff member of that business.

**DOC-07 Booking documents.**
- `BKC`, `BKX`, `DEP` and balance `RCT` with the snapshotted policy, business time zone and device-zone note, `.ics`, tokenised manage links.
- *Accept:* a reschedule issues a `BKX` and keeps the original `BKC` unchanged; the deposit receipt appears only after the server-confirmed deposit; Kathmandu and Lisbon seeds show correct local times; a forfeited deposit is stated with the policy text in force at booking.

**DOC-08 Platform invoice and fee statement.**
- Invoice content of spec §9 on top of P1-20; `STM` annex per order/booking with base, rate, fee, cap and reversals; PDF + CSV; issuer details from legal config.
- *Accept:* the annex sums to each invoice fee line to the minor unit; capped orders show the amount the cap removed; reversals reference their source; "fee so far" equals the annex at period close; two reviewers (money).

**DOC-09 Platform credit notes.**
- Own gap-free series; reference to the invoice; lines and reason codes; paired with any refund of a platform charge.
- *Accept:* an issued invoice cannot be edited (test); a credit note cannot exceed the invoice's remaining amount; numbering is gap-free under concurrency; two reviewers.

**DOC-10 Tax on platform invoices (counsel).**
- Per-country treatment as data (none / reverse-charge wording with the customer's tax ID / charged rate with registration number), business tax-ID capture at billing setup, EU VAT-number check through VIES (official docs cited), "unconfirmed" state by default.
- *Accept:* an unconfirmed country produces invoices with no tax line and shows "unconfirmed" in billing settings; a reverse-charge country prints the required wording only when a validated tax ID is present; no rate exists in code (settings census); enabling any country's treatment requires a recorded counsel approval reference.

**DOC-11 Business statements.**
- Daily close and monthly statement of spec §8.1 on screen and in PDF.
- *Accept:* every figure is backed by an API test against seed data; the day boundary follows the business time zone across DST; screen and PDF totals match exactly; card/cash/transfer splits sum to the total.

**DOC-12 CSV exports.**
- Exports of spec §8.2; money as decimal strings at the currency exponent plus currency; audited; customer name only with permission.
- *Accept:* a KWD export shows three decimals and a JPY export none; a `staff` role cannot export (test); an export never contains phone numbers or emails (census); every export writes an audit row.

**DOC-13 Accounting exports.**
- Daily journal summary files in the QuickBooks Online and Xero import formats (official docs cited) with a mapping screen to the business's accounts; service-fee mapping defaults to a clearing account (PRODUCT Q6).
- *Accept:* golden files import cleanly into both products' sandbox companies (evidence attached); each day's journal balances (debits = credits) for the seed businesses; changing a mapping affects only future files.

**DOC-14 Retention, erasure and legal hold.**
- Per-class retention table (spec §10), audited retention job, party-block tombstone or restriction on erasure, legal-hold export, `deletion_receipts` rows.
- *Accept:* an erasure tombstones the party block and leaves the core hash and verify page intact; a country marked "named buyer required" restricts instead of tombstoning and hides the party from search and exports; the retention job deletes only expired rows and writes a deletion receipt; two reviewers (privacy).

**DOC-15 Fiscal labelling and instructions.**
- `fiscal_regimes` data (spec §7 table), onboarding and settings notice, receipt note "not a fiscal document" where a regime applies, business fiscal instructions (200 chars) on every receipt, reserved fiscal columns left null.
- *Accept:* a Mexico, Brazil, India or Kenya seed business sees the notice and its receipts carry the note; a business in a country without a listed regime sees neither; no document title ever uses a fiscal term (test over templates); each `fiscal_regimes` row carries its source URL and research date.

**DOC-16 Fiscal provider interface.** `FiscalProvider` (issue, cancel/credit, status, capabilities), outbox-driven idempotent submission, linked fiscal records (never edits to the issued core), alerts on rejection, a shared contract suite. *Accept:* a fake provider passes the suite: duplicate submit is a no-op, rejection retries then alerts, a pending submission is reconciled until final, a sale is never blocked by a fiscal failure.

**DOC-17 … DOC-22 Country adapters (counsel).** Each adapter: re-verifies the regime from the authority's current publications and cites them; uses a certified partner; keeps the business's certificates and keys only in the vault; passes the DOC-16 contract suite in the partner's sandbox; ships off and is enabled per country only with a recorded counsel approval and the product lead's go.

**DOC-23 Direct accounting sync.** OAuth connections to QuickBooks Online and Xero (tokens in the vault, official API docs cited), pushing the DOC-13 journals daily. *Accept:* a retried push never duplicates a journal (idempotency key per business-day); a revoked connection stops sync and tells the business; two reviewers (credentials).

---

## Security track (SEC)

Closes the gaps in `docs/SECURITY.md`: each control that file marks **Planned** without another item is one of these. Items run alongside the phases named in the **Phase** column; their Deps decide when each can start. Branches are named `sec-<nn>-<slug>`. Every SEC item is a security change and needs two independent reviews. Items marked **counsel** cannot be finished until counsel rules.

| ID | Title | Area | Phase | Deps |
|---|---|---|---|---|
| SEC-01 | OWASP ASVS Level 2 verification matrix | security | 1 | P0-10, P0-13 |
| SEC-02 | Edge TLS policy, HSTS and security headers | security | 1 | P0-09, P0-15, P0-19 |
| SEC-03 | Encryption at rest, encrypted backups and restore drills | infra | 1 | P0-19, P0-22 |
| SEC-04 | Personal-data classification and field-level encryption | security | 1 | P0-13, P0-17 |
| SEC-05 | MFA for business owners and platform staff; step-up re-authentication | auth | 1 | P0-10 |
| SEC-06 | Account lockout and bot checks | auth | 1 | P0-10 |
| SEC-07 | Inbound webhook verification kit and census | security | 1 | P0-09, P0-17 |
| SEC-08 | Supply chain: SBOM, provenance, image pinning and scanning, update bot | infra | 1 | P0-02, P0-19 |
| SEC-09 | WAF and DDoS protection at the CDN; origin locked to the CDN | infra | 1 | P0-19 |
| SEC-10 | Least-privilege infrastructure and just-in-time production access | infra | 1 | P0-19 |
| SEC-11 | Incident response runbook, secret-rotation playbooks, security alerts | security | 1 | P0-18, P0-19, P0-22 |
| SEC-12 | Breach-notification plan per region (**counsel**) | security | 1 | SEC-11 |
| SEC-13 | External penetration test before the public launch | security | 1 | P1-30, SEC-01, SEC-02, SEC-05, SEC-09 |
| SEC-14 | Vulnerability disclosure at launch, bug bounty after it | security | 1 | SEC-13 |

**SEC-01 ASVS Level 2 verification matrix.**
- `docs/security/asvs-l2.md`: every Level 2 requirement of the current ASVS version, each with its status (`met`, `gap`, `not applicable`) and the test, census or control that meets it, or the roadmap item that will.
- *Accept:* a CI check fails when a `met` row names no test file that exists, a `gap` row names no roadmap item, or a `not applicable` row has no reason. No requirement is missing from the matrix (checked against the standard's published requirement list, pinned by version).

**SEC-02 Edge TLS policy, HSTS and security headers.**
- TLS 1.2 minimum (1.3 preferred) at the edge, with a modern cipher list; HTTP redirects to HTTPS. HSTS with a two-year `max-age`, `includeSubDomains` and `preload` on the platform's own domains. A strict CSP with nonces, `frame-ancestors`, `nosniff`, `Referrer-Policy` and a minimal `Permissions-Policy` on the web apps and the API.
- *Accept:* a header test on the API and on every web app's page types; a TLS scan of staging that refuses a TLS 1.1 handshake (in CI against staging); a planted inline script without the nonce is blocked in a browser test.

**SEC-03 Encryption at rest, encrypted backups and restore drills.**
- KMS-backed encryption at rest for the database, replicas, snapshots, object storage and backups (infrastructure as code). Backups under a separate key and account, copied to a second region. A monthly automated restore drill into an isolated environment.
- The recovery point and recovery time objectives are a product-lead decision, recorded in ARCHITECTURE §13 before this item merges.
- *Accept:* an infrastructure policy test refuses an unencrypted store; the restore drill on staging restores the latest backup, matches row counts and verifies every audit chain against its last published head; a failed drill raises an alert (tested by a planted corrupt backup).

**SEC-04 Personal-data classification and field-level encryption.**
- A registry classifying every column that holds personal data (class, purpose, retention), and a census that fails on an unclassified one.
- Field-level encryption for the sensitive classes in SECURITY §3.3, through vault data keys bound to the business and the field (AAD), with a keyed-hash blind index for equality lookups.
- *Accept:* a planted personal column fails the census with file and line; a ciphertext copied to another business's row or another field fails to decrypt; a database dump of a seeded sensitive field holds no plaintext; erasure leaves no plaintext and no usable blind index.

**SEC-05 MFA for business owners and platform staff; step-up re-authentication.**
- Owners and platform staff must have a passkey or an authenticator-app second factor, with single-use recovery codes. Enrolment is enforced at the next sign-in. Sensitive actions (payment-provider connection, vault, billing, roles and staff, data export) need a re-authentication within a recent window.
- Whether managers must use MFA too is an open product question; build it as a setting that defaults to required.
- *Accept:* an owner without MFA cannot reach any sensitive route (one test per route group); a platform-staff session without MFA is refused on every platform route; a step-up older than the window is refused; a recovery code works once; MFA enrolment, removal and recovery are audited in the platform chain.

**SEC-06 Account lockout and bot checks.**
- Per-account progressive delays, then a time-boxed lockout, on sign-in and code checks, with the same response whether or not the account exists. A privacy-preserving bot check on signup, magic-link requests and checkout.
- *Accept:* the N-th failed attempt is delayed and the lockout lifts after its period (time-travel test); responses for a known and an unknown account are identical in body and status; a request without a valid bot token is refused on each protected route; lockouts are audited.

**SEC-07 Inbound webhook verification kit and census.**
- One helper for every inbound webhook: signature on the raw bytes with a constant-time comparison, a timestamp tolerance, an event-id uniqueness table, idempotent processing, and two secrets accepted during a rotation overlap.
- *Accept:* a bad signature, a stale timestamp and a replayed event id are each refused or ignored (tests); a census fails on a route under `/webhooks` that does not use the kit.

**SEC-08 Supply chain: SBOM, provenance, image pinning and scanning, update bot.**
- An SBOM and signed build provenance for every release artifact; container base images pinned by digest and scanned for known vulnerabilities; a dependency-update bot whose PRs pass the same gates and reviews.
- *Accept:* a release without an SBOM or provenance fails the pipeline; a planted image with a known critical vulnerability fails the scan; an image referenced by tag only fails a check.

**SEC-09 WAF and DDoS protection at the CDN; origin locked to the CDN.**
- Managed web-application-firewall rules and network- and application-layer DDoS protection at the CDN, rate rules for auth, checkout and webhook paths, and an origin that accepts CDN traffic only.
- *Accept:* on staging, a request straight to the origin is refused, and a planted injection probe through the CDN is blocked and logged; the rules are infrastructure as code.

**SEC-10 Least-privilege infrastructure and just-in-time production access.**
- One identity per service with only the permissions it needs; CI deploys with short-lived federated credentials; staging and production in separate accounts; KMS key policies that separate encrypt from decrypt; just-in-time, time-boxed and audited human access to production, with a documented break-glass path; encrypted service-to-service traffic.
- *Accept:* a policy check in CI refuses a wildcard action or resource; no long-lived cloud key exists in CI (checked); a break-glass use raises an alert (rehearsed on staging).

**SEC-11 Incident response runbook, secret-rotation playbooks, security alerts.**
- The runbook in SECURITY §9.1, a rotation playbook per secret, and alerts on security events (failed sign-in spikes, lockouts, MFA removal, vault decrypt anomalies, support-access grants, audit-chain mismatches).
- *Accept:* each rotation playbook is rehearsed on staging with no downtime (evidence linked); each alert fires on a planted event in staging; a tabletop drill is recorded before the public launch.

**SEC-12 Breach-notification plan per region (counsel).**
- A register per launch country: the regulator, the deadline, the threshold and the content of a notice, plus the processor-to-controller notice to businesses. GDPR: 72 hours to the supervisory authority where feasible (Article 33), people told without undue delay when the risk is high (Article 34). Until counsel records a country, the 72-hour clock applies there.
- *Accept:* every launch country has a counsel-approved row before launch there; notice templates exist and are marked drafts until counsel approves them; the runbook links the register.

**SEC-13 External penetration test before the public launch.**
- An independent firm tests the web apps, the API, the mobile app, the infrastructure and tenant isolation, on staging with production configuration.
- *Accept:* every S0 and S1 is fixed and retested before launch; every S2 has an owner and a date; the public launch (the product lead's go) waits for this item.

**SEC-14 Vulnerability disclosure at launch, bug bounty after it.**
- `security.txt` (RFC 9116) and a disclosure policy with safe harbour at launch; a paid bug bounty once triage can meet its stated response times.
- *Accept:* `security.txt` is served, valid and unexpired (tested); a report reaches triage within the stated time (rehearsed).

---

## Ecosystem phases: marketplace, apps and API, integrations

These phases come from `docs/MARKETPLACE.md`, `docs/APPS-AND-API.md` and `docs/INTEGRATIONS.md`. Read the matching section of those documents before you claim an item.

Rules for these IDs:
- `MKT-xx`, `API-xx` and `INT-xx` are stable. They are never renumbered. New items get the next free number.
- Where an item extends an existing Phase 4 or Phase 5 item, it says so. It never replaces that item; it adds acceptance criteria on top.
- An item marked **Blocked: owner decision** cannot be claimed until the decision is recorded in `docs/PRODUCT.md` §6. Build its switch as a setting with the safe default, and nothing more.
- Every integration item cites the partner's own documentation in its PR (CLAUDE.md, rule 11).

### Phase E1: Marketplace (v1 web directory, v2 app, v3 ads)

| ID | Title | Area | Deps |
|---|---|---|---|
| MKT-01 | Markets: per-country marketplace config and sanctions gate | marketplace | P0-08, P0-20 |
| MKT-02 | Order source attribution (channel on every order and booking) | checkout | P1-09, P4-01 |
| MKT-03 | Consumer accounts: passwordless sign-in (extends P4-04) | auth | P0-10, P4-04 |
| MKT-04 | Guest-order claim and order history across businesses | marketplace | MKT-03, P1-12, P1-40 |
| MKT-05 | Saved addresses and favourites | marketplace | MKT-03 |
| MKT-06 | Discovery filters: open now, fulfilment to my location, price level, rating, dietary | marketplace | P4-02, P1-05, P1-10 |
| MKT-07 | Multilingual search quality and typo tolerance | marketplace | P4-02, P0-07 |
| MKT-08 | Ranking v1: signals, fairness rules, cold start, transparency page (extends P4-06) | marketplace | P4-06, MKT-06 |
| MKT-09 | Reviews: policy, moderation queue and disclosures (extends P4-05) | marketplace | P4-05, MKT-13 |
| MKT-10 | Business verification tiers and badges, EU trader traceability | trust | P1-29, P1-16, MKT-01 |
| MKT-11 | Fake-business and scam detection: risk score and holds | trust | MKT-10 |
| MKT-12 | Prohibited and restricted goods per country, age-gate scaffold (off) | trust | P1-29, MKT-01 |
| MKT-13 | Reports, takedowns, statements of reasons and appeals | trust | P4-06, P0-11 |
| MKT-14 | Customer support cases and platform escalation | marketplace | P1-13, MKT-03 |
| MKT-15 | Consumer privacy: rights portal, per-business marketing consent, GPC | privacy | MKT-03, P0-14, P1-28 |
| MKT-16 | SEO: structured data, canonical rules, sitemaps, noindex rules (extends P4-03) | marketplace | P4-03 |
| MKT-17 | Deals shown in the marketplace (business-funded only) | marketplace | P1-07, P4-01 |
| MKT-18 | Per-business loyalty, no cash value (v2) | marketplace | P1-19, MKT-04 |
| MKT-19 | Consumer app (v2, Expo) | mobile | MKT-03, MKT-04, MKT-08, P3-01 |
| MKT-20 | Promoted placements (v3 ads): labelled, audited, billed on the platform invoice | marketplace | MKT-08, MKT-02, P1-20 |
| MKT-21 | Marketplace acquisition fee switch. **Blocked: owner decision OD-1** | billing | MKT-02, P1-19 |

**MKT-01 Markets.**
- A `markets` table (global, listed in `GLOBAL_TABLES` with its reason): country code, enabled flag, default locales, legal flags (EU platform rules, all-in price display, review-verification disclosure text key), and the minimum consumer age.
- A business is listed only in the market of its own country. A request from a sanctioned country or region is refused by the gate in `docs/INTEGRATIONS.md` §5.1.
- *Accept:* a business in a disabled market never appears in any listing (test). Every legal flag is read by code (dead-settings census). A request geolocated to a blocked region gets the blocked page, not data.

**MKT-02 Order source attribution.**
- Every order and booking stores `source` (`direct_link`, `qr`, `table_qr`, `marketplace`, `marketplace_promoted`, `app:<id>`, `integration:<id>`) and the entry token it came from.
- The source comes only from a signed, expiring entry token minted by the server when the customer enters from that surface. It is never read from the request body.
- A per-source fee rule exists as price-book data. Its default for every source is "same as the plan rate", so it changes nothing until OD-1 is decided.
- *Accept:* a client that posts `source=direct_link` on a marketplace session is ignored (test). A forged or expired token falls back to `direct_link`, never to a costlier source. Reports split orders by source. The fee for every source equals the plan rate by default (test).

**MKT-03 Consumer accounts.**
- Sign-in by email magic link, passkey, Google or Apple. No passwords. Consumer sessions are a separate realm from business-user sessions: a consumer token can never call a dashboard route.
- Phone sign-in by WhatsApp or SMS code is a per-market setting, **off** by default, and when on it uses the guarded OTP path (`docs/INTEGRATIONS.md`, INT-18).
- *Accept:* no password field or route exists (census on routes). A consumer session calling a business route gets 404. Magic-link and OTP routes are rate-limited. Account deletion works end to end (MKT-15).

**MKT-04 Guest-order claim and cross-business history.**
- A global `customer_order_index` projection `(customer_id, business_id, order_id, summary snapshot)` is written through the outbox. It is read under a customer RLS context (`app.customer_id`), never through tenant tables.
- A guest order is linked to an account only after the customer proves control of the contact on that order (a code to that email or phone) and confirms.
- *Accept:* customer A can never list customer B's orders (isolation test with 404). A business cannot read the index. Claiming needs proof of the contact (test with a wrong code). A business's data stays readable only by that business.

**MKT-05 Saved addresses and favourites.**
- Addresses use the free-form address type. A saved address is copied onto an order only when the customer picks it for that order. Favourites are private to the customer.
- *Accept:* a business never sees a saved address that was not used on its order (test). Deleting an address does not change past orders (snapshot test).

**MKT-06 Discovery filters.**
- Open now (in each business's time zone, including hours that cross midnight and holiday exceptions), pickup or delivery to the customer's point (inside the business's radius or zones), price level, minimum rating, and dietary or service tags from a controlled taxonomy.
- *Accept:* "open now" is right for Lisbon, Osaka and Kathmandu seeds at fixed clocks, including across a DST change and across midnight. A point outside every zone hides delivery-only businesses. Filters combine with search. p95 for a filtered query ≤ 150 ms on the seeded load set.

**MKT-07 Multilingual search.**
- Accent folding, a per-locale synonym table (data), trigram typo tolerance for alphabetic scripts, and a character n-gram strategy for scripts without word spaces (Japanese, Chinese, Thai).
- A golden query set per launch locale (misspellings included) is checked in CI.
- *Accept:* every golden query returns its expected business in the top 3. A single-letter typo in a Latin-script name still matches. A Japanese query matches a Japanese item name with no spaces. If the Postgres approach misses the golden-set bar, the PR records the evidence and proposes the search-engine change to ARCHITECTURE (two reviews); it does not ship a lower bar.

**MKT-08 Ranking v1.**
- Organic score = relevance × distance or delivery fit × quality (Bayesian rating, completion rate, acceptance rate, cancellations, complaint rate) × availability.
- The plan a business pays for, and any ad spend, never enter the organic score. Paid placements are separate slots (MKT-20).
- Cold start: a new, verified business gets a time-limited exploration boost and a "New" label instead of a rating.
- One chain or owner can hold at most N of the top 10 results (setting).
- A public page explains the main ranking parameters in plain words, and a "sort by distance" option needs no personal data.
- *Accept:* changing a business's plan does not change its organic position (test). A new business appears in the first page for a matching query within its exploration window (test). The chain cap holds. The transparency page lists every signal the code uses (census between the scorer and the page's list).

**MKT-09 Reviews.**
- Extends P4-05: one review per completed order or booking, inside a window (setting); edits allowed for a window; a business's own members cannot review it; rewards for reviews are never tied to the rating.
- Moderation: an automated first pass plus a human queue for reports. A review is removed only for a published policy reason, with a statement to the author. A negative review is never hidden because it is negative.
- A disclosure text per market says how reviews are verified.
- Business replies: one public reply per review, editable, and reportable.
- *Accept:* a member of the business cannot review it (test). A report on a review reaches the queue and produces a statement of reasons. The rating average only counts published reviews. The disclosure appears on every review list.

**MKT-10 Verification tiers.**
- Tiers V0-V3 as in `docs/MARKETPLACE.md` §6.1. Badges show only when the check ran against current evidence; a lapsed check removes the badge.
- In EU markets, trader-traceability details are collected and checked before listing, and stored through the vault where they are identifiers.
- *Accept:* a V0 business never appears in the marketplace (test). A badge disappears when its evidence expires (time-travel test). An EU business without traceability details is not listed (test).

**MKT-11 Scam detection.**
- A risk score from the signals in `docs/MARKETPLACE.md` §6.2. Thresholds are data. A high score holds orders (P1-29 hold state) and opens a review case; it never deletes anything.
- *Accept:* each seeded scam pattern (copied photos, impersonated brand name, transfer-only with a new account, phone reused across many businesses) raises the score past the threshold in a test. A held business keeps its dashboard. Every hold is audited with its reasons.

**MKT-12 Restricted goods.**
- A `(country, category)` rule table with states `allowed`, `restricted` and `prohibited` (data, never literals). Restricted categories stay off until counsel enables them per country, and then require the age gate and the business's licence check.
- *Accept:* a prohibited item blocks publish in that country and not in a country where it is allowed (two tests). The age gate exists but is unreachable while every restricted category is off (test).

**MKT-13 Reports and appeals.**
- A report form for anyone, signed in or not, with categories (scam, illegal item, IP infringement, fake review, safety, other).
- Every action (remove an item, delist, hold, suspend) produces a statement of reasons to the business. An appeal can be filed for 6 months and is decided by a person who did not take the first decision.
- A transparency report counts reports, actions and appeals per period.
- *Accept:* an action without a statement of reasons cannot be saved (test). The appeal reviewer must differ from the first decider (test). All actions are in the audit log.

**MKT-14 Support cases.**
- "Problem with my order" opens a case visible to the business in its inbox, with a response clock. Refunds go only through the business (P1-27).
- An unanswered case escalates to the platform after a time limit (setting). Platform actions are warnings, ranking demotion, delisting or a hold. The platform never refunds order money.
- *Accept:* an unanswered case escalates at the limit (time-travel test). No platform role has a refund action (route census). Case messages hold no card data (census).

**MKT-15 Consumer privacy.**
- A rights portal: export, correct and delete. Account deletion unlinks orders and forwards an erasure request to each business the customer ordered from.
- Marketing consent is per business and recorded in `consent_records`. A Global Privacy Control signal is honoured as an opt-out where the law gives it that effect.
- *Accept:* an export includes every consumer-owned table (census against the schema). Deletion leaves no consumer personal field readable (test). A GPC request turns off marketing sharing (test).

**MKT-16 SEO.**
- Extends P4-03 and builds on P1-41 (which owns the business page's own JSON-LD, canonical and `noindex` rules). Adds: a sitemap index per market, `hreflang` across market locales, `Service` and `Offer` markup for booking businesses, the most specific `LocalBusiness` subtype from the category taxonomy, and `noindex` on thin pages, businesses closed for good, and search-result and filtered views.
- *Accept:* marketplace JSON-LD validates against schema.org types in a test. A held business drops out of the market sitemap within one regeneration. The business page still emits no `aggregateRating` or `review` (P1-41's test stays green). Marketplace cards link to the business's canonical URL, never to a second page for the same business (test).

**MKT-17 Deals.**
- A business's own discounts (P1-07) can be flagged for the marketplace and appear with their terms and end date. The platform funds no customer discount.
- *Accept:* an expired deal disappears at its end in the business's time zone (test). A deal's price is the one the pricing engine charges (test).

**MKT-18 Loyalty (v2).**
- Per-business stamps or points, redeemable only for that business's rewards, with no cash value, no transfer and no cross-business pooling. Needs counsel's go per market before launch.
- *Accept:* points cannot be converted to money or used at another business (tests). A refund reverses the points it earned.

**MKT-19 Consumer app (v2).**
- Expo app for discovery, accounts, ordering, booking, tracking and push. Checkout still uses the business's provider through hosted pages.
- *Accept:* the QUALITY §6 mobile budgets on a mid-range Android release build. Store answers are truthful. Release only on the product lead's go.

**MKT-20 Promoted placements (v3).**
- Separate slots marked as ads, with "why am I seeing this" and the advertiser's name. No ads targeted by profiling to known minors. Spend is billed on the business's platform invoice.
- *Accept:* a promoted result always renders the ad label (visual and DOM test). Promoted slots never change organic positions (test). Spend reconciles to the invoice line exactly.

**MKT-21 Acquisition fee switch. Blocked: owner decision OD-1.**
- *Accept (once decided):* the decided rule applies only to orders whose server-side source qualifies, never shows the customer a different price for the same item, and is reversed with refunds like the plan fee.

### Phase E2: Public API, webhooks and apps

| ID | Title | Area | Deps |
|---|---|---|---|
| API-01 | Public API foundations: versions, errors, pagination, idempotency, rate limits | api | P0-09 |
| API-02 | Business API keys (single-business custom access) | auth | API-01, P0-10, P0-11 |
| API-03 | Outbound webhooks: signed, at least once, retries, auto-disable, replay | api | API-01, P0-12, P0-13 |
| API-04 | Resource coverage v1: catalogue, orders, bookings, inventory, locations | api | API-01, P1-09, P2-05 |
| API-05 | Sandbox businesses for developers | api | API-02, P0-21 |
| API-06 | OAuth apps: registration, PKCE, consent, install, uninstall, privacy webhooks | auth | API-02, API-03 |
| API-07 | Protected customer data levels | privacy | API-06 |
| API-08 | Extensions: dashboard pages (sandboxed, session tokens) | web | API-06 |
| API-09 | Extensions: checkout fields and storefront blocks (declarative only) | checkout | API-06, P1-08, P1-09 |
| API-10 | Kitchen tickets and print jobs in the public API | api | API-04, P1B-01, P1B-05 |
| API-11 | Shipping-rate and delivery-provider extension interfaces | checkout | API-06, P1-10 |
| API-12 | App kill switch, per-app audit, anomaly alerts | security | API-06, P0-11 |
| API-13 | Developer portal and docs | web | API-01 |
| API-14 | App Store: listings, review, security checklist, ratings | api | API-06, API-12, API-13 |
| API-15 | App billing through the platform. **Blocked: owner decision OD-3** | billing | API-14, P1-20 |
| API-16 | Partner programme and developer verification | trust | API-14 |

**API-01 Foundations.**
- Dated versions (`YYYY-MM`) chosen per request by a header, with a pinned default per app. Each version is supported for at least 12 months after its successor ships.
- The error model from P0-09. Cursor pagination. `updated_since` filters for sync.
- `Idempotency-Key` required on every create. Keys are stored with a hash of the request for 24 hours; the same key with a different body is refused.
- Rate limits per installation as a token bucket (counters in Redis, never a source of truth), with `429`, `Retry-After` and rate-limit headers.
- *Accept:* a replayed create returns the first response (test). The same key with a different body is refused (test). Exceeding the bucket returns 429 with `Retry-After` (test). An unpinned call gets the app's pinned version (test). The OpenAPI snapshot covers the public surface.

**API-02 Business API keys.**
- A business owner creates a key with chosen scopes. Only a hash is stored; the key is shown once. Keys can be rotated and revoked, and show when they were last used. Which plans may create keys is a setting (see OD-4).
- *Accept:* a key never appears in a response after creation (test). A revoked key fails at once (test). A staff user cannot create a key (test). Every key action is audited. Two reviewers.

**API-03 Outbound webhooks.**
- Subscriptions per topic. Deliveries are enqueued through the outbox, signed with the Standard Webhooks scheme (id, timestamp and HMAC over both plus the body), and retried with back-off for a bounded window. An endpoint that keeps failing is disabled and its owner is told.
- Delivery logs keep status and timing, not payloads. Payloads kept for replay are encrypted and expire on a retention timer.
- *Accept:* a committed order always produces its webhook; a rolled-back one never does (test). A receiver that verifies with the published algorithm accepts our signature, and a tampered body fails (test). Retries stop at the window and disable the endpoint (time-travel test). Two reviewers.

**API-04 Resource coverage v1.**
- Read and write for catalogue, inventory, locations; read and status changes for orders and bookings; read for fulfilment. No endpoint creates, captures or refunds money in this item.
- Adds the `app` (or key) actor type to both audit logs (a reviewed migration of the enum and the verifiers' expected catalog facts).
- *Accept:* every route is in the isolation matrix (A's token cannot touch B; 404). Every write is audited with the app or key as the actor.

**API-05 Sandbox businesses.**
- Free developer businesses that cannot publish to the marketplace, cannot connect live providers, and show a test banner. They come with seed data and a "create test order" action.
- *Accept:* a sandbox business cannot connect a live-mode provider (test) and never appears in listings (test).

**API-06 OAuth apps.**
- App registration, authorization code with PKCE and exact redirect-URI matching, a consent screen listing scopes in plain words, installation per business by an owner or manager, short-lived access tokens with rotating refresh tokens, and token revocation.
- Uninstall revokes tokens at once and sends `app/uninstalled`. The privacy webhooks `customers/data_request`, `customers/redact` and `business/redact` are mandatory for every app.
- *Accept:* a redirect URI that differs by one character is refused (test). A code reused twice is refused and revokes the tokens from the first use (test). An uninstalled app's token fails at once (test). `business/redact` is sent at the scheduled delay after uninstall (time-travel test). Two reviewers.

**API-07 Protected customer data.**
- Customer name, contact and address fields are redacted unless the app holds an approved protected-data level, granted at review against a stated purpose.
- *Accept:* an app without the level receives redacted fields in API responses and webhooks (test). Granting and removing the level are audited.

**API-08 Dashboard pages.**
- An app page renders in a sandboxed iframe inside the dashboard with a short-lived session token bound to the app, the business and the user. The bridge exposes only navigation, toasts and modals.
- *Accept:* a session token for business A is refused for B (test). The iframe cannot read the parent's storage (CSP and sandbox test).

**API-09 Checkout fields and storefront blocks.**
- Declarative only: an app declares fields (type, i18n label, validation) or blocks (from our component set, filled with app data fetched server-side and cached). No third-party script runs on the storefront or checkout.
- *Accept:* storefront budgets still pass with three app blocks installed (CI). A field value is stored on the order and visible only to the business and that app (test).

**API-10 Kitchen tickets and print jobs in the public API.**
- Exposes the Phase 1b kitchen model (`docs/KITCHEN-AND-DISPATCH.md`) to apps: a ticket stream per location and station, kitchen events posted by an app as its own actor, and print jobs idempotent per `(ticket, printer, revision)`. No second ticket model.
- *Accept:* a retried print job created through the API prints once (test). An app's ticket stream for business A never includes B's tickets (isolation test). An app token cannot act as a kitchen device token, and the reverse (test). Order status changes from app events go only through the K5 points of the state machine (census).

**API-11 Shipping-rate and delivery providers.**
- A rate callback with a hard timeout and a fallback to the business's flat rate. A delivery-provider interface: quote, create, cancel, status webhooks, proof of delivery.
- *Accept:* a slow rate provider falls back within the timeout (test). Delivery status updates the order through the state machine only (census).

**API-12 Kill switch and monitoring.**
- Platform roles can suspend an app globally or for one business. Suspension revokes tokens, stops webhooks and hides its extensions at once. Per-app read volumes are tracked and unusual bulk reads alert.
- *Accept:* suspension takes effect on the next request (test). A bulk export pattern alerts (test). Every suspension is audited and reversible. Two reviewers.

**API-13 Developer portal.**
- Reference generated from the OpenAPI spec, guides, a changelog per version, sunset notices and a status page.
- *Accept:* the reference matches the snapshot (CI). Every deprecated field shows its sunset date.

**API-14 App Store.**
- Listings, the review checklist from `docs/APPS-AND-API.md` §7, re-review when scopes grow, and ratings only from businesses that kept the app installed for a minimum period.
- *Accept:* an app cannot add scopes without review (test). A rating from a business that never installed the app is refused (test).

**API-15 App billing. Blocked: owner decision OD-3.**

**API-16 Partner programme.**
- Developer identity checks and sanctions screening before protected scopes or paid listings. Tiers and their requirements as in `docs/APPS-AND-API.md` §9.
- *Accept:* an unverified developer cannot request protected scopes (test). A sanctions hit suspends the developer's listings pending review (test).

### Phase E3: First-party integrations

Order by tier (`docs/INTEGRATIONS.md` §2). Tier 1 items may start once their deps merge, in parallel with Phases 2-4.

Payment plugs are ranked first by impact in `docs/INTEGRATIONS.md` §2, but they stay P5 items (P5-01 to P5-07). Stripe and Square do not serve the Caribbean, so card checkout there depends on P5-06 and P5-01; the product lead may pull P5-06 and P5-04 earlier to match the launch regions. Paystack (P5-04) must use the business's own keys and **never** split payments, for the same reason as INT-15.

| ID | Title | Tier | Area | Deps |
|---|---|---|---|---|
| INT-01 | Integration framework: connections, vault tokens, health, circuit breakers | 1 | integrations | P0-12, P0-13, P0-11 |
| INT-02 | Google Business Profile: order and booking links | 1 | integrations | INT-01, P1-14 |
| INT-03 | WhatsApp: catalogue sync and order messages | 1 | notify | INT-01, P1-24 |
| INT-04 | On-demand delivery: Uber Direct | 1 | delivery | INT-01, API-11 |
| INT-05 | On-demand delivery: DoorDash Drive | 1 | delivery | INT-04 |
| INT-06 | Printer tested-models matrix (Star, Epson) | 1 | kitchen | P1B-05, DOC-06 |
| INT-07 | Google Merchant Center product feed | 2 | integrations | INT-01, P1-02 |
| INT-08 | Meta catalogue sync for Facebook and Instagram | 2 | integrations | INT-03 |
| INT-09 | Google Actions Center: appointments redirect (partner feeds) | 2 | booking | INT-02, P2-03, P4-01 |
| INT-10 | Regional delivery providers (LatAm, Africa) | 2 | delivery | INT-04 |
| INT-11 | Accounting: Zoho Books sync, plus Xero certification and QuickBooks listing for DOC-23 | 2 | integrations | INT-01, DOC-23 |
| INT-12 | Marketing: Mailchimp and Klaviyo (consent-gated) | 2 | integrations | INT-01, MKT-15 |
| INT-13 | Automation: Zapier and Make apps | 2 | integrations | API-06, API-03 |
| INT-14 | Card terminals through providers (Stripe Terminal, Square Terminal) | 3 | payments | P1-17, P5-02 |
| INT-15 | Flutterwave payment plug | 2 | payments | P1-15, P0-13 |
| INT-16 | Maps and geocoding provider interface | 1 | intl | P0-08 |
| INT-17 | Sanctions and business screening provider | 1 | trust | MKT-01 |
| INT-18 | Phone verification: WhatsApp authentication templates with SMS fallback | 2 | notify | P1-24, P1-25 |
| INT-19 | Tax calculation provider (optional per business) | 3 | pricing | P1-06 |
| INT-20 | Click-to-WhatsApp ads attribution | 3 | integrations | INT-03, MKT-02 |
| INT-21 | Google Actions Center: ordering redirect (partner feeds) | 2 | integrations | INT-02, P4-01 |

**Acceptance criteria for every integration:**
- Its tokens and keys live only in the vault. Disconnect revokes them at the partner where the partner allows it, and deletes our copy.
- It has a health check, a circuit breaker and a documented fallback, proven by a test that simulates the partner being down.
- Inbound webhooks are verified on the raw bytes and deduplicated by event id.
- No customer personal data goes to a partner unless the flow needs it and the business enabled the integration; the data sent is listed in the PR.
- The partner's own docs are cited in the PR.

Item notes:
- **INT-01:** `integration_connections` (tenant table, RLS), a connector interface, health states (`active`, `needs_attention`, `disconnected`) shown in the dashboard, and per-partner circuit breakers. *Accept:* a partner returning errors trips the breaker and the dashboard shows "needs attention" (test).
- **INT-15:** Flutterwave adapter on the business's own keys (vault). Subaccount split payments are never used, because they route money through the platform's account (`docs/INTEGRATIONS.md` §3.8). *Accept:* the shared provider contract suite (Phase 5) passes; a census forbids the split-payment endpoints in the adapter.
- **INT-02:** sets the business's order and booking links on its Google Business Profile through the Business Profile APIs, after the business connects its Google account. *Accept:* links point to the canonical storefront with a source token (MKT-02). Disconnect removes the links we set and only those.
- **INT-03:** syncs the catalogue to the business's WhatsApp catalogue and turns WhatsApp cart or order messages into draft orders that the customer confirms and pays on the storefront. *Accept:* a WhatsApp order never becomes "paid" without the provider confirmation (test). Item prices in WhatsApp match the pricing engine at sync time; a stale price is corrected at checkout, never charged.
- **INT-04 / INT-05:** quote at checkout, create on acceptance, cancel, status webhooks, proof of delivery. The account model follows owner decision OD-2; build with the business's own account first. *Accept:* the quote shown is the quote booked, or the customer re-confirms (test). A courier cancellation moves the order to a state the business must resolve (test). A partner outage falls back to pickup or own delivery (test).
- **INT-06:** the adapters are P1B-05 and DOC-06; this item buys test printers of each supported family and runs those items' tests on real hardware. *Accept:* the published supported-models list names only models with a passing hardware run attached; a model that fails is removed from the list.
- **INT-09 / INT-21:** Actions Center lists only redirect integrations for appointments and food ordering (`docs/INTEGRATIONS.md` §3.1). Merchant and service feeds come from `public_listings`; links go to each business's canonical page with a source token. Apply once the marketplace v1 has real volume. *Accept:* every business in the feed matches its Maps listing or is excluded with a reason; businesses with no future availability are excluded (INT-09); a held or paused business leaves the feed at the next run (test).
- **INT-11:** QuickBooks Online and Xero sync are DOC-13 and DOC-23. INT-11 adds Zoho Books on the same journal model (OAuth per data centre, using the `api_domain` returned at sign-in), Xero app certification before the connection count needs it, and the QuickBooks App Store listing. *Accept:* the DOC-13 golden journals post to a Zoho Books sandbox organisation in two data centres; a retried push never duplicates a journal; a revoked connection stops sync and tells the business.
- **INT-12:** syncs only customers with marketing consent for that business; an unsubscribe at the partner writes a withdrawal row. *Accept:* a customer without consent is never sent (test). A partner unsubscribe webhook stops our sends at the next send (test).
- **INT-17:** screens business owners, and developers with protected scopes, at signup and on every list update. *Accept:* a hit holds the account for review and never auto-deletes it (test).
- **INT-18:** used only where MKT-03 phone sign-in is switched on. *Accept:* per-phone, per-IP and per-country limits and a daily spend ceiling hold (test).
