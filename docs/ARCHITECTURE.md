# Architecture

These are decisions, not options. To change one, open a PR that edits this file and states the reason. That PR needs two reviews.

## 1. Stack

| Concern | Decision | Why |
|---|---|---|
| Language | **TypeScript (strict)** everywhere, Node 22 LTS | One language and one type system from the database row to the screen. Shared money, time and i18n packages. |
| Monorepo | **pnpm workspaces + Turborepo** | Fast installs, strict dependency boundaries and cached task graphs. |
| Database | **PostgreSQL 16+** (with PostGIS later, for marketplace geo) | Transactions, row-level security, exclusion constraints (bookings), full-text and trigram search, JSONB. |
| DB access | **Drizzle ORM + drizzle-kit SQL migrations** | Explained below. |
| API | **Fastify 5** + `fastify-type-provider-zod`; OpenAPI generated from the zod schemas | Fast and mature. The schemas are the contract, shared with clients from `packages/contracts`. |
| Web | **Next.js (App Router)**: storefront, marketplace and business dashboard | SSR and streaming with CDN caching for storefronts under 1 s. React Server Components keep client JS small. |
| App (customer + business) | **Expo (React Native)** with Reanimated, Gesture Handler and FlashList | One app, one codebase for iOS and Android with native-thread animation: customer mode and business mode. Ships with the public launch. |
| Styling | Web: Tailwind CSS with our own design tokens and Radix primitives. Native: our own components on the same tokens. | Full control of the look (no template look). Primitives are accessible by default. |
| Auth | **Better Auth** (self-hosted, Postgres sessions) mounted in the API, behind `packages/auth` | Email magic link, passkeys, Google and Apple, and organisations/members, which map to business/staff. No per-user vendor fee, and the data stays in our database. If it blocks us, we swap it behind the package boundary. |
| Jobs | **pg-boss** (Postgres-backed queue) | Jobs are enqueued **in the same transaction** as the business write (a transactional outbox for free). No second datastore is needed for correctness. |
| Cache / rate limits | Redis (managed), **never a source of truth** | Rate-limit counters and short-lived caches only. |
| Files | S3-compatible object storage, behind an image CDN with resizing | Menu photos, logos and invoice PDFs. |
| AI import | Vision LLM behind `packages/ai-import`. The model id is configuration. | Turns a photo into a draft catalogue as structured JSON, validated by zod. A human always reviews the draft. |
| Errors / tracing | OpenTelemetry + Sentry (scrubbed) + pino logs | See §12. |

**Why Drizzle over Prisma.** We need four things from the data layer:
- RLS context set per transaction (`SET LOCAL app.business_id`);
- hand-written SQL for policies, triggers and exclusion constraints;
- `bigint` money columns;
- tests that run on a database built from the **real migrations**.

Drizzle fits these needs:
- It is SQL-first.
- Its migrations are plain SQL files that we review and may edit, so policies and triggers live next to the tables.
- It has no generated client binary to drift between branches.
- Its transactions are ordinary, so setting the RLS context per transaction is trivial.

Prisma's schema-push workflow and generated client made it easy to test against a database that lacked the policies and triggers the migrations create. Avoid that trap (LESSONS #9).

## 2. Repository layout
```
apps/
  api/            Fastify HTTP API (also serves webhooks)
  worker/         pg-boss job runners (same image as api, different entrypoint)
  web/            Next.js: storefront (/[slug]), marketplace (/), dashboard (/dashboard)
  mobile/         Expo app: customer mode + business mode
packages/
  db/             Drizzle schema, SQL migrations, RLS helpers, test DB harness
  contracts/      zod request/response schemas + generated OpenAPI + typed client
  money/          Money type, currency table, arithmetic, allocation, formatting
  time/           Clock, zoned date-times, opening hours, slot math (Temporal)
  i18n/           ICU message catalogs, locale negotiation, formatters
  intl-data/      countries, phone (libphonenumber-js), address model, tax modes
  auth/           auth wrapper, roles, permission checks
  payments/       PaymentProvider interface, registry, adapters (stripe/, cash/, bank/)
  billing/        plans, price book, fee ledger, invoices, billing rails, dunning
  jobs/           pg-boss: queue registry, transactional enqueue, worker runtime, scheduler heartbeat
  vault/          envelope encryption + KeyProvider (KMS)
  notify/         channels (whatsapp, email, sms, push), templates, consent, logs
  ui/             web design system (tokens, components, motion)
  ui-native/      native design system (Phase 3)
  brand/          brand config (name, colours, logos, domains), loaded from env/config
  censuses/       source-scanning tests (see QUALITY §4)
  config/         eslint, tsconfig, prettier presets
tools/
  ci/             CI gate scripts that are not censuses: licence check, mutation-residue scan of the diff
```
Package rules:
- An app may import packages. A package never imports an app.
- `money`, `time`, `i18n` and `intl-data` have no I/O.
- `payments` adapters are the only code that may import provider SDKs.

## 3. Multi-tenancy
- **The tenant is the business** (table `businesses`). Every business-owned table has `business_id uuid not null`, with an index whose first column is `business_id`.
- **Postgres RLS on every business-owned table** (`ENABLE` + `FORCE`). The policy (`tenantPolicy()` in `packages/db/src/schema/tenancy.ts`) is one permissive policy for all commands and all roles, with the same `USING` and `WITH CHECK`:
  ```sql
  business_id = nullif(current_setting('app.business_id', true), '')::uuid
  ```
  - Without a context the setting reads as NULL (never set) or `''` (reset at the end of a transaction), so a query without context matches **zero rows**. It neither fails nor matches everything.
  - `businesses` is the tenant root: its policy is keyed on `id`. A new business is created inside its own new context.
  - Every table in `public` is registered in `packages/db/src/tenancy/registry.ts`: in `TENANT_TABLES` (with its tenant column) or in `GLOBAL_TABLES` (with a reason).
  - `app_user` never gets `TRUNCATE` on a tenant table: `TRUNCATE` ignores RLS.
  - **Lookups before a business context exists** (a user's memberships at sign-in, a business from its public slug) never weaken the tenant policy. A `SECURITY DEFINER` function does not help: RLS is forced on the owner too. Each such lookup gets its own narrow `SELECT` policy, keyed on its own transaction-local setting (for example `app.user_id`) and returning only the columns it needs through a repository function, or reads a global projection. Each one is added to the tenant-coverage check as a named exception with a reason, and needs two reviews. The first is the job relay's outbox scan (§11): `app.outbox_scan`, set only by `scanPendingOutbox()` and `outboxTotals()`, which return business ids, counts and ages.
  - Accepted, inherent to Postgres RLS: row counts are visible through planner statistics and `EXPLAIN`, a primary-key clash reveals that a known UUID exists, and a role with write grants can `LOCK` a table. Ids are random UUIDs and are never taken from clients on insert. The one exception is the local development seed (`pnpm seed`, P0-21), which writes its fictional businesses under fixed ids so that it is idempotent; it runs on this machine's database only.
- Users and connections:
  - The API connects as `app_user`, a role with **no BYPASSRLS** that does not own the tables.
  - The application roles (`app_user`, `app_platform`, `app_marketplace`) have their own `search_path = public` (`packages/db/sql/roles.sql`), which wins over the database's setting: the database's owner cannot point their unqualified names at a schema of its own.
  - Migrations run as `app_owner`.
  - Platform-wide jobs, such as billing close, use a separate `app_platform` role with explicit, audited policies. Even these jobs read one business at a time where possible.
- **`withBusiness(db, businessId, fn)`** validates the id, opens a transaction and sets `app.business_id` for that transaction only (`set_config(..., true)`, the parameterised form of `SET LOCAL`). All tenant reads and writes go through it: repository functions take the `TenantContext` it hands to `fn`, never a database or a pool. A request handler never gets a raw pool connection.
  - It takes its own pool connection and runs the transaction over a guard that refuses every query once the transaction has ended, so a kept context, a `tx` taken out of it, or a query run late can never reach the connection's next user.
  - It refuses to nest, to run over a single client, or to start on a connection that already carries a setting. If `fn` leaves the setting changed, it rolls back and fails.
  - Only the tenancy module may name the setting or call `set_config`; a source scan enforces this, because the after-check sees only the end state.
- **Customer-facing reads** (storefront, tracking page) resolve the business from the slug or token first, then call `withBusiness`.
- **The marketplace** reads only from `public_listings`, a projection table or view with published, public columns only, through role `app_marketplace`. It never reads tenant tables directly.
- **Customers are not tenants.** A guest order stores the minimum contact details on the order row, under the business. Optional customer accounts (Phase 4) live in a global `customers` table and are linked to orders by id. They do not give a business access to the customer's other orders.
- **Tests:**
  - An isolation test kit creates businesses A and B. For every route and every repository function, it asserts that A cannot read, list, update or delete B's rows, with 404 and not 403 so that existence does not leak.
  - A census fails when a table has `business_id` and no policy, or has neither and is missing from the `GLOBAL_TABLES` allow-list (each entry with a reason).

## 4. Money
- The type is `Money = { amountMinor: number; currency: CurrencyCode }`.
  - `amountMinor` is an **integer** in the currency's minor unit (USD cents, JPY yen, KWD fils).
  - It is asserted with `Number.isSafeInteger`, and stored as `bigint` with a `char(3)` currency column next to it.
- **Never floats.** No `parseFloat`, `toFixed`, `* 0.08` or `Math.round(x * 100)` on money. A census enforces this.
- Every percentage is integer **basis points** (8% = `800`), except tax rates, which are parts per million (below). A fee rate is `0 ≤ bps ≤ 10000`. A fee is computed as:
  ```
  roundHalfUp(baseMinor * bps / 10000)
  ```
  using bigint math inside `packages/money`.
- **Tax rates** are integer **parts per million** (ppm), because real rates need more precision than basis points: 8.875% = `88750` (product-lead ruling, 2026-12-03, on the unit). The points below are the v1 design on that unit; those marked Q13 are defaults that wait for the product lead (PRODUCT §6).
  - **Range (Q13 default):** each rate is `0 ≤ ppm ≤ 1000000` (0% to 100%), enforced by a database `CHECK`, the API schema and P1-06's tax helper (`multiplyRatio()` does not check it). A rate outside it is refused, never clamped. The sum of a line's rates is not limited.
  - **A line** is its unit price times quantity, options included, after its share of business discounts. The delivery or shipping charge counts as a line for tax and for the fee base.
  - **Exclusive** tax on a line: `multiplyRatio(net, ppm, 1000000, mode)`.
  - **Inclusive** tax in a gross line price: `multiplyRatio(gross, ppm, 1000000 + ppm, mode)`. With several inclusive rates on one line, each applied to the same net amount, rate *i* is `multiplyRatio(gross, ppm_i, 1000000 + Σppm, mode)`: the denominator holds the sum of all the line's rates, never only rate *i*'s. The net is `gross − Σ rounded taxes` and is never rounded on its own, so net plus taxes is always exactly the gross.
  - A line's rates are all inclusive or all exclusive, and compound tax (tax on tax) is not supported (Q13).
  - **Rounding:** each rate on each line is rounded with the business's rounding mode (half up by default); the order's tax is the sum of the rounded amounts. A receipt shows each amount as computed; it is never recomputed from the net, which can differ (JPY 1000 at 8.875% inclusive: tax 82, net 918, but 918 × 8.875% rounds to 81).
  - **Units in names:** columns and fields carry their unit (`rate_ppm`/`ratePpm`, `fee_bps`/`feeBps`), and P1-06 adds branded types and named helpers so that a basis-point value cannot be passed where ppm is expected.
  - **Input and display without floats:** the API takes and stores the integer ppm. A form takes a percent and parses it with the viewer's locale: digits and the locale's decimal separator only, so any group separator is refused ("8,875" in `en-US` is refused, never read as 8875). At most 4 decimals (1 ppm = 0.0001%); more are refused, never rounded. A rate is displayed from the integer (`88750` → `8.875%`) with the viewer's separators.
  - **Refunds:** tax on partial refunds is reversed cumulatively per line and rate, in the form of the `multiplyRatio()` docs: `multiplyRatio(lineTax, refundedSoFar, lineTotal) − alreadyReversed`, where `refundedSoFar` and `lineTotal` are both what the customer paid for the line, tax included, so the reversals always end at exactly the line's tax.
- Splitting an amount, such as a refund across lines, uses `allocate()`, which distributes the remainders deterministically so that the parts always sum to the whole. The method is largest remainder: each part gets the floor of its exact share, and the leftover units go to the largest fractional remainders, ties to the earlier position.
- **Rounding** is always explicit: `halfUp` (a tie goes away from zero; the default for fees and tax), `halfDown`, `halfEven`, `up`, `down`, `ceil` and `floor`. Proportional amounts (a fee reversed in proportion to a refund, tax included in a gross price) use `multiplyRatio()`.
- **Currency table:** ISO 4217 code → minor-unit exponent (0, 2 or 3), kept in `packages/money/src/currencies.ts` with tests. It lists the active currencies of ISO 4217 List One; fund codes, metals and testing codes are excluded.
  - Provider quirks are translated **only inside the adapter**. For example, a provider may want a zero-decimal currency in a different unit, or require some amounts to be multiples of 100.
- **One currency per business** in v1 (`businesses.currency`). Every order, line, fee and invoice line repeats its currency. Arithmetic on mixed currencies throws.
- **Totals are frozen at order time.** Prices, options, tax rates, fee bps and rounding are snapshotted on the order. Later edits never change a placed order.
- **Display:** `Intl.NumberFormat(locale, { style: 'currency', currency })`. The locale comes from the viewer and the currency from the business.
- **Input:** a locale-aware parser converts the typed text to minor units and refuses more decimals than the currency allows. It also refuses grouping that the locale would not write ("1,5" in `en-US` is refused, never read as 15), mixed digit sets, and look-alike separators that could be misread (an ASCII comma is never taken as the Arabic group separator). Some locales write currency amounts with different separators from plain numbers (`en-DE`: `1.234,5` but `KWD 1,234.500`); the parser reads both, and refuses text that the two would read as different amounts. Too many decimals in the convention the viewer sees is always refused, never read the other way as thousands. It never reads an amount that `format()` displays as a different amount. An invalid viewer locale is a typed error, never a crash.

## 5. Time
- Instants are `timestamptz` (UTC) in the database and `Temporal.Instant` in code, through `@js-temporal/polyfill` wrapped in `packages/time`. Only `packages/time/src/temporal.ts` imports the polyfill (lint enforces this); everything else imports `Temporal` from `@platform/time`.
- **Server-side only, for now.** The polyfill costs about 48 KB gzipped, more than half the storefront's 80 KB budget (QUALITY §6). So the storefront computes open/closed status and slots on the server and sends labels, and `@platform/time` does not enter a client bundle until browsers ship native Temporal. For the Expo app (Hermes), P3-01 decides.
- Every business has `timezone`: a geographic IANA name (e.g. `Europe/London`). Offsets, `UTC`, `Etc/*` and legacy names (`EST`, `US/Eastern`) are refused, so seed data (P0-21) uses geographic zones, and platform-level code that needs UTC (e.g. billing) uses `Temporal.Instant` or a separate UTC type, never the business-zone type. Opening hours, staff schedules and recurring rules are stored as **local wall-clock rules plus the time zone**, never as UTC offsets. The rules do not carry a zone of their own: the business record is the only source, bound when the rules are parsed.
- Wall-clock times are converted to instants with `disambiguation: 'compatible'`: a time in a spring-forward gap moves forward by the length of the gap, and a time in a fall-back overlap takes the earlier instant. This rule applies to single points in time (`toInstant`, `addLocalDays`). There are two named exceptions:
  - **Exception 1: opening and closing boundaries.** A boundary in a gap moves to the gap's end, the first instant that exists. So "open from 02:30" on a night that jumps from 02:00 to 03:00 opens at 03:00, because at 03:00 the clock is already past 02:30; `compatible` (and RFC 5545) would give 03:30. A boundary in an overlap takes the earlier instant, as `compatible` does.
  - **Exception 2: slots.** A slot whose wall time is in a gap is not offered: it is dropped, never moved onto another time. A slot whose wall time is in an overlap is offered once, at the earlier instant, so duplicates never appear. As a result, slots are offered only in the first occurrence of the repeated hour, and the second hour of real time gets none. *This is a build-time default, still open for the product lead.*
- **Slot grid:** slots sit on the wall-clock grid of multiples of the step, counted from local midnight in the business's zone. So 15-minute slots start at :00, :15, :30 and :45, and opening at 09:10 gives 09:15, 09:30, and so on (ruled, below). The duration is separate from the step: 25-minute slots on the 15-minute grid start on the quarter hours, and each is offered only if it ends, in exact time, by closing.
  - **Other steps: a build-time default, still open for the product lead.** The same rule applies to every step: multiples from local midnight, and the step must divide the day (1440 minutes: 5, 10, 15, 20, 30, 45, 60, 90, 120…). So the grid is the same every day and continues unchanged past midnight in an overnight interval. The cost: for a step that does not divide the hour, the first slot can come after opening. Opening at 10:00 with a 45- or 90-minute step gives a first slot at 10:30; opening at 08:00 with a 90-minute step gives 09:00; opening at 09:00 with a 120-minute step gives 10:00. A 1440-minute step with a shorter duration (say 30 minutes) gives an interval from 09:00 to 02:00 a single slot, at the next day's 00:00, listed under the opening date; with the default duration (equal to the step) it gives none. And 25-, 50- or 100-minute grids are refused. The alternatives are to align steps above 60 minutes to the opening time, or to allow any step aligned to the opening time.
- **Product-lead rulings (2026-12-03):**
  - A time inside a DST gap moves to the gap's end. As built, this applies to opening and closing boundaries (Exception 1 above). Single points in time (`toInstant`, `addLocalDays`) keep `compatible`, which moves 02:30 to 03:30 on a 02:00→03:00 night. *That scope still needs the product lead's confirmation.*
  - An overnight interval from the previous day continues into a date marked closed: a closed date blocks only the intervals that start on it. Open Friday 20:00 to Saturday 02:00 with Saturday closed still serves until 02:00. This extends INTEGRATIONS.md §5.10 ("hours across midnight belong to the day they start on").
  - 15-minute slots are aligned to :00/:15/:30/:45 in the business's zone (the slot grid above). Other steps follow the default above, which is not yet ruled.
- **Opening hours** (`packages/time`): weekly rules (ISO weekday, `opens`/`closes` as `HH:MM`; a closing time at or before the opening time runs past midnight; `24:00` closes at the end of the day) plus date exceptions (closed, or replacement intervals). An exception replaces the intervals that *start* on its date; an overnight interval from the day before follows the day it started on. No two intervals may overlap, across midnight and between weekly rules and exceptions. Opening is inclusive, closing exclusive.
- **Clock injection:** code asks an injected `Clock` for "now"; there is no bare `Date.now()` in domain code (the P0-17 bare-clock census enforces this). The package root exports only the `Clock` type. The implementations are subpath exports:
  - `@platform/time/system`: the real clock. Only an app entrypoint imports it and injects it. Lint refuses the import in packages (static and dynamic); the bare-clock census (QUALITY §4) extends this to app code outside the entrypoints.
  - `@platform/time/testing`: fixed and manual clocks for tests.
- Within one transaction, comparisons use either the database's time or the app's time, never both together.
- **Required DST tests:**
  - `America/New_York` and `Europe/London` (both transitions);
  - `Australia/Lord_Howe` (30-minute DST);
  - `Asia/Kathmandu` (+05:45);
  - `Pacific/Chatham` (+12:45/+13:45);
  - a zone with no DST.
- Billing periods and "today" counters are computed in the **business's** time zone.

## 6. i18n and international data
- **Catalogues:** ICU MessageFormat JSON, one file per locale and namespace, in `packages/i18n/messages/<locale>/<namespace>.json`.
  - `en` is the source locale. Another locale falls back to `en` key by key for a message it has not translated.
  - Catalogues load per locale (dynamic imports), so a client bundle holds only the locale it renders.
  - A missing key, a formatting error, a message called without the values it needs, or an undefined or null value throws (`STRICT_ERROR_HANDLING`; next-intl is configured with the same handlers in P0-15). This throw policy is decided (product-lead ruling, 2026-12-03). Keys are type-checked against `en`; ICU arguments are checked at run time, not at compile time. The key census (QUALITY §4) keeps every used key in `en`, every `en` key used, and no locale with a key `en` lacks. A translator is a local `const` called directly; any other use of one is a census finding.
  - Web uses `next-intl`. The API (notifications, emails, PDFs) and the Expo app use `use-intl`'s `createTranslator`, which is the same message format.
- **Literal user-facing strings in JSX fail lint** (`platform/no-literal-ui-strings`, on for every `.tsx`). Templates (notifications, emails) are messages in the catalogues; the check that they hold no literal text arrives with P0-14. JSX is written only in `.tsx`; a `.jsx` file fails the typescript-only census. Brand text comes from `packages/brand`.
- The pseudo-locale `en-XA` (accented, bracketed and lengthened text) is generated from `en` by `pnpm --filter @platform/i18n pseudo` and committed; a test fails when it drifts. The generator (the ICU printer and the pseudo walker) is a separate export (`@platform/i18n/pseudo`), so runtime bundles never ship it; they do ship an ICU parser, inside use-intl's formatter. `en-XA` is used in CI screenshots to catch missing keys and overflow, and is served only on an explicit user choice: never from `Accept-Language`, a business default or a fallback.
- Layout uses CSS logical properties (`margin-inline-start`) from day one, so that right-to-left languages are a later translation job, not a rewrite.
- **Locale** (decided, product-lead ruling 2026-12-03: this order, cross-region matching, the final `en`, and `en-XA` only by explicit choice): for the customer, the user's explicit choice (language switcher or saved preference); otherwise the best `Accept-Language` entry; otherwise the business default; otherwise `en`. Each step uses the same matcher: exact, then a truncated tag in the same script, then the same language and script (`fr-CA` → `fr`, `pt-PT` → `pt-BR`, `zh-TW` → `zh-Hant` and never `zh`, `no` → `nb`). For the business user, from their own setting.
- **Direction:** `dir` follows the locale's script (`isRtl()`), so right-to-left locales need no code change.
- Business content (item names) is stored in the business's language. Optional translations come later.
- **Phones:** E.164 in storage, parsed and validated with `libphonenumber-js`, with the business's country as the default region. No country allow-list in the core.
  - The server validates with the full ("max") metadata, which checks each country's number ranges, not only lengths, through `@platform/intl-data/phone`. Only that check decides what is stored. Web and app bundles use `@platform/intl-data/phone-client` (the small "min" metadata, lengths only) for feedback while typing; it never refuses a number the server accepts. (Product-lead ruling, 2026-12-03.)
  - Shared request schemas check only the E.164 shape. API handlers and workers validate with `/phone` before anything is stored or sent, and never import `/phone-client`.
  - The input must be the number: leading text, letters and extensions are refused. Trailing punctuation after the number (`.`, `)`) is ignored, and the stored E.164 is unaffected.
- **Addresses** are stored as:
  ```
  { lines: string[1..4], locality?, region?, postalCode?, countryCode (ISO 3166-1 alpha-2), geo? }
  ```
  - Strict validation applies only to `countryCode`.
  - Display follows a per-country format table; addresses are never re-ordered on save.
  - A country with a Latin-script format uses it when the address has no letters from another script.
  - A filled field that the country's format has no place for is still shown, after the rest.
- **Country defaults** (`packages/intl-data`) cover all 249 ISO 3166-1 codes: currency, locale and first day of the week from Unicode CLDR, plus a tax mode. They are starting values in onboarding, never a restriction. The data's sources and licences are in `packages/intl-data/NOTICE`.
  - The default locale is CLDR's likely language for the country (likely subtags). (Product-lead ruling, 2026-12-03.)
  - The tax mode is the default inclusive or exclusive setting for a new business's tax rates (**Tax**, below). It is exclusive in the US and Canada and inclusive everywhere else, and the business can override it. (Product-lead ruling, 2026-12-03.)
- **Tax:**
  - Each business defines tax rates (name, rate in ppm as in §4, inclusive or exclusive) and assigns them per item or category, with a business default.
  - Tax is computed per line with the formulas and rounding of §4, with the rounding mode set per business.
  - The rates are snapshotted on the order.
  - The platform does not file taxes for businesses.

## 7. Payments: the provider plug
Every provider is an adapter in `packages/payments/<provider>`, behind the interface below. Checkout code never imports a provider SDK.

```ts
interface PaymentProvider {
  id: ProviderId;                              // 'stripe' | 'cash' | 'bank_transfer' | ...
  connectMode: 'oauth' | 'keys' | 'none';
  // Connection
  startConnect?(businessId, returnUrl): Promise<{ redirectUrl: string; state: string }>;
  completeConnect?(businessId, params): Promise<ConnectedAccount>;       // OAuth callback
  saveKeys?(businessId, sealed: VaultRef): Promise<ConnectedAccount>;    // pasted keys
  getCapabilities(account): Promise<{ canCharge: boolean; currencies: CurrencyCode[] }>;
  disconnect(account): Promise<void>;
  // Money
  createPayment(account, req: {
    attemptId: string; idempotencyKey: string; amount: Money;
    description: string; returnUrl: string; metadata: { orderId?: string; bookingId?: string };
  }): Promise<{ providerPaymentId: string; clientAction: HostedAction }>; // hosted page/fields only
  confirm(account, providerPaymentId): Promise<ProviderPaymentState>;    // SERVER-SIDE lookup
  parseWebhook(rawBody: Buffer, headers, account?): Promise<VerifiedEvent>; // signature verified on raw bytes
  refund(account, providerPaymentId, amount: Money, idempotencyKey): Promise<ProviderRefundState>;
}
```

**Payment attempt states:**
```
created → requires_action → processing → succeeded | failed | canceled
```
- `succeeded` is final. Refunds are separate `refunds` rows, with their own states.
- A transition happens only through `applyProviderState()`. It does so only when **all** of these hold:
  1. The signature on the event is verified, or the state came from our own server-side `confirm()` call.
  2. The provider payment id matches the attempt's.
  3. The amount and currency equal the attempt's.
  4. The connected account is the business's.
  5. The transition is forward.
- The browser return URL only triggers a `confirm()` lookup; it never changes state itself.

**Idempotency:**
- Unique `(business_id, idempotency_key)` on attempts.
- Unique `(provider, provider_payment_id)`.
- Unique `(provider, provider_event_id)` on `payment_events`, which is append-only.
- The client sends one `Idempotency-Key` per checkout attempt. Retries reuse it.
- The provider call happens **after** the attempt row is committed. The attempt id goes to the provider as its idempotency key and metadata.

**Reconciliation:**
- A job looks up every attempt that is not final and is older than N minutes, then on a back-off schedule.
- After a limit, an attempt that is still unresolved raises an alert. It is never dropped silently.

**Stripe (first adapter):**
- Connect **Standard**: existing accounts connect by OAuth; new ones are onboarded through Stripe's hosted onboarding. Check Stripe's current docs for the recommended flow before building.
- We store only the `acct_…` id.
- Charges are **direct charges** on the connected account, made with the Payment Element or Checkout, which are hosted fields.
- **No application fee in v1**: the fee is billed monthly. This is a possible later change and needs a product decision.
- Webhooks arrive at a Connect endpoint with the platform's signing secret.

**Cash and bank transfer** are adapters with `connectMode: 'none'`. They are confirmed by a business user's action ("mark paid"), which is audited with the user and the time. They never create an attempt in `succeeded` without that action.

## 8. Credentials vault
- **Envelope encryption:**
  - Each secret gets a fresh 256-bit data key (AES-256-GCM, random 96-bit nonce, AAD = `business_id|provider|purpose|version`).
  - The data key is wrapped by a key-encryption key in a **cloud KMS** (AWS KMS), through a `KeyProvider` interface. The wrapped key is bound to the same four fields (the KMS encryption context), and the key is named by its full ARN.
  - **The KEKs are pinned by configuration, never read from a row.** The KMS provider is given the current key ARN and the retired ones (same account and region) that rows may still be wrapped under, and refuses any other `kek_id` before KMS is asked. A row re-sealed under a key someone else controls therefore never opens, and rotation never re-wraps it into ours. The deploy's IAM policy grants `kms:Encrypt`, `kms:Decrypt` and `kms:ReEncrypt*` on those ARNs only (defence in depth, P0-19). Production wiring builds the provider with `createAwsKmsKeyProvider` inside the vault, so nothing else imports the KMS client.
  - In local and test environments, a `DevKeyProvider` is used. It refuses to start, and refuses every operation, unless `NODE_ENV` is `development` or `test`: production, an unset `NODE_ENV` and any other value are refused. It always checks the process environment; an `env` option is checked as well, so it can only narrow where the provider runs.
- Table `vault_secrets`: `(id, business_id, provider, purpose, ciphertext, nonce, wrapped_key, kek_id, version, last4, created_at, rotated_at)`, one row per business, provider and purpose. The provider is part of the AAD, so the row carries it. Storing a new secret for the same provider and purpose replaces the row in place with the next `version`; `app_user` cannot delete a row, move it to another business, provider or purpose, or write its id or times.
  - **A row only moves forward** (a trigger, whoever writes): a new row starts at version 1, a new ciphertext or nonce takes exactly the next version, and a re-wrap keeps the version and the last 4. The AAD binds the version, so an old secret (one replaced because it leaked) cannot be put back, even by a writer holding a copy of its old row. The database sets `created_at` and `rotated_at`.
- **Decrypt** happens only inside `packages/vault` (`Vault.use`), only within one adapter call, and never into logs or responses:
  - the decrypt is audited in its own transaction, which commits before anything is decrypted; if the audit entry cannot be written, nothing is decrypted;
  - the secret's bytes and every data key are zeroed when the call settles (Node and OpenSSL keep internal copies that cannot be reached);
  - an adapter result or error found to contain the secret is withheld. The check looks for the secret's bytes, hex (either case), base64 and base64url (at any alignment, so `Basic` credentials too) and URL-encoded form, in strings, binary data, every own property of an object or a function (non-enumerable and symbol-keyed too), Map and Set entries, URLs and the URL and headers of a Request or Response. It fails closed on a value nested too deep, a property that cannot be read and a Request with a body (a Response's body is the provider's reply, so an honest provider error that carries one passes through). It is a net for an adapter's honest mistakes, not a guarantee: a closure's variables, a private field, a Proxy, a WeakMap, a getter on a class, part of the secret or another encoding can hide it, and for a secret under 12 bytes some base64 alignments are too short to search; that stays review's duty. Adapters should not attach whole request objects to their errors;
  - the check's own Buffers are zeroed with the secret; the strings it makes on the way (hex, base64, URL-encoded) cannot be, like any JavaScript string, and stay in memory until it is reused;
  - the vault-boundary census (`packages/censuses`) refuses, anywhere else: imports of the package's internals, the KMS client or any subpath of it (also named in a string, for a loader), a module loaded by a name that is not a literal, decrypt primitives (`createDecipheriv`, `Decipheriv`, WebCrypto `decrypt` and `unwrapKey`, by name or index), and a key provider's `unwrap` or `rewrap`. Destructuring `decrypt` or `unwrapKey` from `subtle`, `Reflect.get` on crypto, and a variable set to `require('node:crypto')` or `await import('node:crypto')` count too; a call to `unwrap()` with no arguments (another library's, such as zod's) does not. It catches mistakes; aliasing it cannot follow, module names built at run time and third-party cipher libraries stay review's duty (new dependencies are reviewed, GUARDRAILS §2.8).
- The dashboard shows the last 4 characters, stored separately (`last4`), for secrets of 12 characters or more.
- **Rotation:** `Vault.rotate(db, businessId)` re-wraps every data key of one business that is not under the current key-encryption key (KMS `ReEncrypt`, so the data key never leaves KMS) to the current one, in batches of one transaction each, without touching a ciphertext. Each re-wrap is audited. A row the key provider cannot re-wrap (a KEK it was not given, a damaged wrapped key) is left as it is, audited as `vault.rewrap_failed` with the reason, and counted in the result's `failed`, and the run goes on, so one bad row cannot hold the old KEK in service for the whole business. The background job calls it once per business and alerts on `failed` (P0-12 wires the queue). One run's numbers do not prove a business finished: a row added during the run by a process still configured with the old KEK as current can sort behind the run's position, so the job runs again until a run re-wraps nothing and fails nothing.
- **Owed by the item that first wires the vault into an app:** that app's boot guard refuses a `DevKeyProvider` (and a missing KMS key ARN) in production (§13).
- **Access** is gated by an allow-list of `(caller, provider, purpose)` triples, for storing and for decrypting. Every decrypt writes an audit row.

## 9. Platform billing (subscription + fee)
- **Tables:**
  - `plans` and `price_book`: price per plan per currency, versioned and effective-dated.
  - `subscriptions`: business, plan, status (`trialing`, `active`, `past_due`, `paused`, `canceled`), period anchor, and time zone.
  - `fee_ledger` (append-only): entries `accrue` and `reverse`, each with `business_id`, the order or booking id, the base, the bps, the fee, the currency and the timestamp.
  - `platform_invoices`, `platform_invoice_lines` and `platform_charges`.
- **Accrual** writes a ledger entry in the same transaction as the order state change that triggers it (see PRODUCT §3). A unique key `(source_id, kind)` stops double accrual.
- **Period close** runs as a job per business at its anchor, in its time zone. It:
  1. sums the ledger for the period, by currency;
  2. adds the subscription line;
  3. issues an immutable invoice with a number from a sequence that has no gaps.
- **Billing rail interface:**
  ```
  setupPaymentMethod, chargeInvoice(idempotencyKey = invoice id), confirm, refund
  ```
  - The first rail is Stripe on the platform's own account: a SetupIntent to save the card, then an off-session PaymentIntent.
  - Local rails come later (P5), such as bank transfer recorded by a person with a reference and a second person's approval.
- **Dunning** is a state machine on the subscription:
  ```
  active → past_due (reminder) → retries → paused (storefront stops new orders) → active on payment
  ```
  - Pausing is a single flag checked at checkout and at booking creation.
  - Orders already accepted still finish.
- The invoice currency is the business's currency where the rail supports it. Otherwise it is USD at a recorded rate (source and timestamp stored).

## 10. Notifications
- `packages/notify` has a single entry point, `send(event, recipient, locale)`. Event templates are i18n messages.
- **Channels:** WhatsApp (the official WhatsApp Business Platform / Cloud API with pre-approved templates per locale), email (a transactional provider over HTTPS), SMS (a global provider) and push (Expo, Phase 3).
- **Channel choice:**
  - The default order is: WhatsApp if the recipient opted in and a template exists, else email, else SMS.
  - Businesses can change the order. SMS has per-country cost caps.
- **Consent** is recorded in `consent_records` (append-only; a withdrawal is a new row). Marketing messages are separate from transactional ones and are off by default.
- **OTP and fraud:**
  - No SMS OTP on open signup.
  - Where a code to a phone is unavoidable, it has rate limits per phone, IP, device and country, a daily spend ceiling, and provider fraud protection.
- Every send is enqueued through the outbox and logged to `notification_log` (recipient hashed, template, channel and status). Failures retry with back-off, then fall back to the next channel.
- **As built (P0-14):**
  - `send(ctx, hashKey, { event, recipient, locale, values, key, channelOrder? })` runs in the caller's `withBusiness()` transaction. It checks the event's values (declared names only, strings within their rules, no control characters), plans the channels (the order, keeping each channel the recipient has an address for, the event has a template for and consent allows), and either refuses (logged as `refused`, hashed recipient and codes only) or writes a `notifications` row and enqueues `notify.deliver` with the row's id through the outbox. A repeated `key` returns the first notification.
  - **Recipient hashes** are HMAC-SHA256 under a secret key over the business, the kind of address and the normalised address, so they cannot be reversed by guessing addresses or joined across businesses. Consent records and the log hold only hashes. The key must never change without re-keying the stored hashes: a changed key would lose every recorded withdrawal.
  - **Templates** are i18n messages in the `notify` namespace, named per event and channel by the event registry (`packages/notify/src/events.ts`). Only the renderer makes a `RenderedMessage`, the only thing an adapter accepts (checked at run time too); the notify-templates census keeps literal text out of it.
  - **Consent** (a build-time default, listed for the product lead): marketing needs a current grant on every channel; transactional needs none, except on WhatsApp (opt-in for every message), but a transactional withdrawal is honoured. The latest record decides. `send()` checks it, and the worker checks it again before each delivery, so a withdrawal takes effect at the next send.
  - **Delivery** (`notify.deliver`, run by the worker as `app_platform` inside the business): each channel gets 3 attempts with the queue's back-off (a permanent failure or a channel with no adapter moves on at once), then the next channel is tried in the same run; on the job's last run a failure moves on instead of retrying, so a notification always ends `sent` or `failed`. A final notification has its plaintext addresses and values cleared (a CHECK) and stays final (a trigger). Each attempt goes to the provider with an idempotency key per notification and channel. Every attempt, refusal and skip is a `notification_log` row; `app_user` may log refusals only.
  - **Email** goes through `EmailProvider`; the first adapter is Resend over HTTPS (status codes only, never an error body). **The worker reads `NOTIFY_EMAIL_API_KEY` and `NOTIFY_EMAIL_FROM` at boot and fails closed (product-lead ruling):** only when `NODE_ENV` is exactly `development` or `test` and neither is set does it use a local stub that sends nothing; anywhere else it refuses to boot without both. The worker also requires `NODE_ENV`.
  - `notification_log` and `consent_records` are append-only (statement triggers refuse UPDATE, DELETE and TRUNCATE for every role) and keep their business (no cascade). `app_user` cannot read a stored address or value back from `notifications`.
- New-order alerts to businesses are persistent: they repeat until acknowledged and escalate to another channel.

## 11. Jobs and queues
- pg-boss queues. **Enqueue inside the business transaction** (outbox), so that a committed order always has its notification and fee-accrual jobs.
- Every job:
  - is idempotent (keyed);
  - has a timeout, retries with back-off, and a dead-letter queue;
  - has a handler registered at boot. A census fails if a queue name is enqueued with no handler.
- Scheduled jobs (billing close, reminders, reconciliation, trial reminders) run under singleton keys, so that two workers never run the same period.
- Health: the worker reports a heartbeat. Readiness fails if the scheduler has stalled or has never started.

As built (P0-12, `packages/jobs`, `apps/worker`):
- **Schema and roles.** Migration 0005 creates pg-boss's schema from pg-boss's own construction SQL (generated, checked by a test against the installed version); pg-boss never migrates itself (`migrate: false`), and refuses to start on another schema version. Only `app_platform` reaches the pgboss schema: it reads and writes pg-boss's tables, executes its functions, owns nothing and runs no DDL; a CHECK keeps every queue on the shared, unpartitioned job table, so no queue row can carry a table name pg-boss would splice into SQL. pg-boss runs the command text of its background-migration table (`pgboss.bam`) as whichever role processes it, so `app_platform` cannot add or remove a command there, only move one through its states; pg-boss never runs as `app_owner`, and a pg-boss upgrade is a reviewed migration. `app_user`, `app_marketplace` and PUBLIC hold nothing in pgboss. The worker refuses to boot unless it logged in as `app_platform` itself (not through SET ROLE), with no elevated attribute, no ownership in the database, no CREATE on the database or on any schema, no predefined data, server, maintenance, signalling or monitoring role, and no tenancy setting on its connection (the tenant setting or the outbox scan's).
- **Registry.** Every queue is a `defineQueue()` entry in `QUEUES`: a dotted name, a scope (`business` or `platform`; a platform queue, and only one, is named `platform.*`), a payload parser, and a retry policy (limit, first delay doubled per retry up to a maximum, timeout). Each queue gets a `<name>.dead` dead-letter queue whose jobs are kept 365 days (pg-boss's maximum), unless it opts out (the heartbeat, which the next beat replaces). The worker's handler map is typed against the registry and checked again at start; the queue-handler census (QUALITY §4) checks producers and handlers in the source, fails closed on anything it cannot resolve, and keeps pg-boss, the pgboss schema and the outbox table inside `packages/jobs` (only it may depend on pg-boss).
- **Enqueue: the outbox.** `enqueueJob(ctx, QUEUES.x, payload, { key })` inserts a row into `job_outbox`, a tenant table, inside the caller's `withBusiness()` transaction: RLS binds the row to that business, so the job exists exactly when the business write commits, and no business can enqueue for another. `app_user` may insert only the business, queue, key and payload; the database refuses `platform.*` and `*.dead` queue names, keys outside `[A-Za-z0-9_.:-]{1,200}`, and payloads that are not a JSON object of at most 4 KiB (`enqueueJob()` refuses such a payload with a `TypeError` and leaves the caller's transaction usable: the insert runs in a savepoint). `(business, queue, key)` is unique, so a repeated key adds nothing for as long as the row is kept, and returns the first job's id. Payloads hold ids and codes only: pg-boss's job rows are not under RLS and are kept after they run. **A queue's payload shape never changes in place: a new shape gets a new queue name** (for example `orders.accepted_v2`). In a rolling deploy or a rollback an older worker would refuse a newer payload, and a worker fails a job whose payload it refuses like any other error (retries, then the dead-letter queue); under a new name, an older release neither relays nor runs it. Retention of relayed outbox rows and of pg-boss's job rows (and their place in a business's erasure) is not built yet: it is a follow-up item, and until then the dedupe window is the row's lifetime.
- **Relay.** The worker, as `app_platform`, finds the businesses with rows due of the queues it knows, the one whose row has been due longest first (`scanPendingOutbox()`, a §3 lookup keyed on its own transaction-local setting, returning business ids, counts and ages only), so businesses that keep enqueueing cannot starve the rest. It then relays each business's rows inside that business's own context: it locks them (`FOR UPDATE SKIP LOCKED`, so workers never share a row; locking also passes the tenant policy), sends each to pg-boss in the same transaction with the row's id as the job id (a duplicate id is skipped), and marks it relayed. The job carries the payload as stored; the parser only validates it, so an older parser that drops fields it does not know never relays a newer row without them. A row this release cannot send (a queue it does not know, or a payload its parser refuses: in a rolling deploy or a rollback, a row from another release) is never refused or dropped: it stays pending, and a worker on a release that can sends it. A row of an unknown queue is not scanned at all. A refused payload is held: the relay sets its `next_attempt_at` (it waits as long again as it has waited so far, 1 s to 5 minutes), and until then it is neither scanned nor read, so held rows never keep their business at the front of the relay or that business's newer rows behind them. Each row is sent in a savepoint, with pg-boss's deferred foreign keys checked inside it: if pg-boss refuses a send, that row alone rolls back and backs off like a held row, the business's other rows are relayed, and the failure is reported with the business id and the error's name and code (never its message, which a driver may fill with a value); the business write is long committed and unaffected. The scan's policy matches nothing inside a business context, `withBusiness()` refuses a connection that carries the scan's setting, no stored default may set it, and a census keeps every other file from naming it. A handler receives its business id from the relayed job, which came from the RLS-bound row.
- **Signals.** Every minute the worker reports, as counts and ages only: the outbox totals (`outboxTotals()`, the same §3 lookup: every pending row, the rows backed off at least once (a payload it could not parse, or a send pg-boss refused), and the oldest one's age: a row that waits is one no running worker can send, or a failing relay) and the dead letters waiting per queue. The worker logs them as one JSON line; alerts read them.
- **Running jobs.** A handler gets the job's id, business (business queues), parsed payload, retry count and an abort signal (a timeout or shutdown aborts it; pg-boss cannot stop a handler, so a handler stops itself or a retry may run beside it). A failure is reported to the worker's log and stored on the job row as its name and code only, never the message or stack, which may quote data.
- **Policy changes across deploys.** Each worker applies the registry's policies at start (create, then update), and the last worker to start wins in a rolling deploy. pg-boss copies the policy onto each job when it is inserted, so a change reaches jobs sent after it, not jobs already queued or retrying.
- **Schedules.** `SCHEDULES` (UTC cron) are registered by every worker under pg-boss's default key. A worker removes only the schedules listed in `RETIRED_SCHEDULES`, never one it merely does not list: in a rolling deploy that may be a newer release's, on a queue the older release knows or not. A schedule leaves `SCHEDULES` first, and is added to `RETIRED_SCHEDULES` once no running release lists it. pg-boss sends each occurrence once across workers.
- **Heartbeat.** A schedule sends `platform.heartbeat` every minute; its handler writes the database's time to `worker_heartbeats`. `schedulerReadiness()` fails when there is no beat, or the last one is more than 180 s old (three missed beats).

## 12. Observability
- **Logs:** pino JSON with a request id and business id.
  - Redaction is by **allow-list**: only known-safe fields are logged.
  - Names, phone numbers, emails, addresses, tokens and keys are never logged; phone numbers and emails appear hashed if they are needed for correlation.
- **Traces:** OpenTelemetry across web, API, worker and database.
- **Errors:** Sentry on web, API, worker and app, with a `beforeSend` scrubber and no request bodies.
- **Metrics:**
  - requests and latency per route;
  - payment attempts by state;
  - unreconciled attempts older than N minutes (alerted);
  - webhook failures;
  - job lag;
  - notification failures by channel;
  - dunning counts.
- **Real-user monitoring (RUM):** Core Web Vitals reported from the storefront and dashboard, by country and connection type.
- **The audit log** (`audit_logs`) is append-only and DB-enforced: triggers reject UPDATE and DELETE, and `app_user` gets no UPDATE or DELETE grant. Each row is hash-chained to the previous one. It records who did what, to what, and when, for every money, auth, settings, payments-connection and vault action.
  - **Writing:** `audit(ctx, { actor, action, subject, meta })` (`packages/db/src/audit`) adds an entry under the context's business, in the caller's transaction, so the entry commits or rolls back with the change it records.
  - **What an entry may hold.** An entry can never be changed or erased, so nothing personal may enter it. The database (check constraints, `audit_meta_ok()`) and `audit()` bound which keys exist and the shape of their values; they cannot judge what a value means, so that stays the caller's duty and review's:
    - the subject id is an opaque id (letters, digits, `_`, `-`), never free text; `audit()` also requires a registered subject type (`SUBJECT_TYPES`) and that type's id format (a UUID for businesses, memberships, users and sessions);
    - `meta` takes **registered keys only** (`META_KEYS` in `packages/db/src/audit`, each with its value format: a lower-case code, an opaque reference, an integer or a boolean). The database holds the same keys with the same formats and checks each value against its key's format (a test keeps the two lists equal). A registry, not a deny-list: personal data has no key to arrive under, whatever it is called. Adding a key is a reviewed change to both lists, and no key is ever registered for personal data or a secret;
    - the action is at most 128 characters;
    - a `system` actor has no id, and every other actor has one.
  - **One chain per business.** A tenant table under the usual RLS policy. A `BEFORE INSERT` trigger sets `seq` (1, 2, 3, …), `at` (database time, `clock_timestamp()`: a deliberate exception to the injected clock, because evidence takes the time the database recorded it) and `prev_hash`. It then computes `hash` with `audit_log_digest()`: SHA-256 over the previous hash and a canonical JSON of every recorded column (`id` excluded: refer to an entry by `(business_id, seq)`). Values supplied by the insert are overwritten, `id` included, so an `INSERT … ON CONFLICT DO NOTHING` can never skip a row after the head has moved.
  - **Concurrency.** The trigger reads and advances the business's head row in `audit_chain_heads` under a row lock. It runs as the table owner, and `app_user` has no grant on that table. The lock is held until the writing transaction ends, so:
    - writers for one business take turns;
    - **call `audit()` as the last statement before commit**, to keep the lock short and out of deadlock cycles with other row locks;
    - under `REPEATABLE READ` or `SERIALIZABLE`, a writer whose snapshot missed a newer head fails with `40001` (retry the transaction), never with a fork;
    - **A transaction that writes both kinds of chain writes the business entry first and the platform entry last** (`platformAudit()` after `audit()`), so two such transactions take the head locks in the same order and cannot deadlock. The platform head is one row for the whole platform: keep transactions that call `platformAudit()` short.

  - **Append-only:** statement-level triggers reject `UPDATE`, `DELETE` and `TRUNCATE`, whoever runs them. `app_user` holds only `SELECT` and `INSERT`. The `business_id` foreign key has no cascade, so a business with entries cannot be deleted.
  - **What the chain proves.** `app_user` cannot change or remove an entry at all. The table owner (`app_owner`, the migration role) and a superuser can disable the triggers and then rewrite the chain consistently or cut its tail. The chain alone does not show that. Recording heads outside the database closes the gap:
    - `verifyAuditChain(ctx, knownHead?)` checks numbering, links and hashes. It **recomputes every hash in the application** (`packages/db/src/audit/chain.ts`) from the raw columns, rendered by Postgres built-ins only, and never calls `audit_log_digest()`: the table owner could replace that function so that it vouches for edited rows. No application role may execute the digest functions at all; only the insert triggers do. The owner also controls what a `SELECT` on its table returns (a view or rule in its place, a cast on the enum it owns, a policy that shows the verifier other rows, a child table, a changed column or unique key), so before reading, the verifier locks the table against DDL until its transaction ends, pins `search_path` to `pg_catalog`, reads `actor_type` without a cast, and compares the catalog with the shape the migrations built: the table, its columns, keys, policies, rules, child tables and CHECK constraints, the enum and its casts, and the triggers with a fingerprint of every function they and the checks call (so a chain trigger the owner replaced to forge new entries, a disabled trigger or a dropped meta check is caught too). Any difference is reported as `schema`, without reading a row. It runs inside a savepoint that it rolls back, so the caller's transaction is left as it was. Only a superuser can forge the catalog;
    - with a head recorded earlier (`{ seq, hash }`), it also reports a cut tail (`missing`) or a rewrite (`anchor`);
    - **Anchoring (P0-22, product-lead ruling):** at least hourly, every chain head is published outside the database, to write-once storage (object lock) that P0-22 provisions, together with the entries since the last export, and a verifier job checks each chain against its last published head (and the exported entries against the live ones) and alerts on a mismatch. The exported copy is what holds against a superuser. It must land before the first production deploy: P0-19's production step depends on it; staging deploys do not wait for it. Until then the chain proves nothing against the table owner or a superuser.
  - **The platform chain (product-lead ruling).** Events with no business (sign-ins, platform staff actions that concern no business, billing-system actions; a staff action on one business goes in that business's chain with the `platform` actor) go in one separate platform-level chain, with the same rules: append-only, hash-chained, nothing personal, anchored with the business chains. Business-scoped events stay in their business's chain. An auth event never waits for a business context. It is built: table `platform_audit_logs` (global, one chain, head in `platform_audit_chain_head`), written with `platformAudit()` in the caller's transaction and checked with `verifyPlatformAuditChain()`. `app_user` may only add entries (no `SELECT`, so a business request never reads platform events); `app_platform` reads and adds; no role updates, deletes or truncates, and none has a grant on the head. Row-level security is on and forced for it too, with one policy per role and command: besides the grants, it keeps Postgres from echoing a refused row, which the trigger has already numbered and chained, in an error to `app_user`. A platform row hashes different keys from a business row (a `chain` key, no `business_id`), so no row verifies in both kinds of chain, and `verifyPlatformAuditChain()` recomputes hashes and checks the catalog in the application too. P0-10 (sign-ins) is its first writer.

## 13. Environments
| Env | Purpose | Data |
|---|---|---|
| local | Docker Compose: Postgres + Redis; provider sandboxes; DevKeyProvider | Synthetic only |
| test (CI) | Fresh Postgres built **from migrations**; tests run as `app_user` with RLS on | Synthetic only |
| preview | A per-PR web preview against staging's API (web-only changes) | Synthetic |
| staging | Full stack, provider **test modes**, real KMS (separate key) | Synthetic |
| production | Full stack, live providers | Real; access audited; personal rows are never read in tooling |

- Configuration is read from env through one validated schema (zod) at boot. **Boot guards:** production refuses to start with:
  - a dev key provider;
  - test provider keys;
  - missing webhook secrets;
  - a missing brand config;
  - RLS bypass.

  The API (`apps/api/src/config.ts`, `server.ts`) requires `NODE_ENV` (an unset one never means "not production"). In production it also refuses a `DATABASE_URL` that does not verify the server certificate, a local database (judged as the driver reads the URL: a `host=` parameter, a Unix socket, loopback in any form), a URL that repeats a setting or sets `ssl` directly, a URL parameter other than `host`, `sslmode`, `sslrootcert`, `sslcert`, `sslkey` and `application_name` (pg applies URL parameters over the pool's options, so `statement_timeout=0` would lift a bounded wait and `options=-c role=...` would switch the role), `NODE_TLS_REJECT_UNAUTHORIZED` set to anything but `1` (it turns certificate checks off for the whole process), `PGOPTIONS`, `PORT` 0, `debug`, `trace`, `fatal` or `silent` logging, and the placeholder brand in any letter case. In every environment it refuses a database role that could bypass RLS: a superuser, `BYPASSRLS`, the owner of the database, any non-system schema, relation or function, a member of `pg_execute_server_program`, `pg_read_server_files` or `pg_write_server_files`, a role with `REPLICATION`, the owner of a non-system type, or a member of `pg_read_all_data` or `pg_write_all_data`, directly or through role membership. It also refuses a connection whose role differs from its login role (`SET ROLE`, an `options=-c role=...` parameter, a role default), since the login role can switch back. `TRUST_PROXY` lists the proxies (addresses, CIDR ranges no wider than /8 for IPv4 or /16 for IPv6, IPv4 written as IPv4 and never in the IPv4-mapped IPv6 form, or `loopback` / `linklocal` / `uniquelocal`) whose `X-Forwarded-For` sets the client address, or `none` to trust no proxy (the client address is the socket address). Production refuses to start when `TRUST_PROXY` is unset or empty, and every environment refuses an empty entry (`,`, as a template with unset variables gives): behind a load balancer a missing list would put every client in one rate-limit bucket, so running with no proxy takes an explicit `none` (product-lead ruling). Development and test default to no proxy. A hop count, `true`, or `none` mixed with proxies is refused. Each item that adds a dev key provider, provider keys or a webhook secret adds its guard there.

  A boot guard is never relaxed silently.
- **API conventions** (`apps/api`): every error response is `{ code, message, details? }`, where `message` is the i18n key `error.<code>` and `details` never echoes request values. Every response carries `x-request-id`, always generated by the server (an incoming one is ignored, so a caller cannot forge or collide log ids). Every wait is bounded: a request must arrive within 30 s (Node checks every 30 s, so a slow request is ended 30 to 60 s after it starts), a database connect within 5 s, a statement within 30 s, an open idle transaction is ended after 60 s (the server ends the session; the API logs the error and stays up), and shutdown exits after 10 s even if a close hangs. A 4xx status is taken only from Fastify's own errors, the rate limiter (recognised by a private marker, not by its code) and `ApiError`; any other error, or a thrown value that is not an object, is logged and answered as `internal` (500). Validation `details` name the field path with client-chosen keys masked as `*`. Routes opt in to rate limits. Webhook routes live under `/webhooks`, where the body is the raw bytes, for signature checks, and are rate-limited per client address by default (`webhookRateLimit`; a webhook route that sets its own `config.rateLimit` is refused at boot, since the scope's limiter would make it a no-op). A webhook request with no body reaches its handler as empty bytes. A rate limit counts an IPv6 client by its /64.
- **Migrations:**
  - forward-only and backward-compatible (expand, migrate, contract);
  - run by the deploy pipeline before the new code goes live.
- Infrastructure as code. Secrets live in the cloud secret manager. Production deploys happen only on the product lead's go (GUARDRAILS §7).

## 14. Brand
`packages/brand` loads `{ name, legalName, domains, colours, logo assets, support contacts }` (the name from env `BRAND_NAME`) from config at build time and at runtime. No default brand name ships in code: a missing `BRAND_NAME` fails the production boot guard, and dev uses the placeholder `Platform`. Code, templates, emails and app config read from it. A census forbids brand-like literals outside the config.
