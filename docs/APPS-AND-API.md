# Apps and API

This document specifies the public API, webhooks, OAuth apps, extension points, the App Store, app billing and the developer programme. Roadmap items are `API-xx` in `docs/ROADMAP.md` (Phase E2).

Research date: **3 Dec 2026**. Every external fact cites its source. "Could not verify" means that the official page could not be read; "third-party" means that only a secondary source was found.

The rules in `docs/GUARDRAILS.md` win over anything here. The ones that matter most for apps:
- the platform never holds order money, and no app may change that (§1.1);
- a payment is credited only on the provider's server confirmation (§1.3);
- tenant walls and RLS (§2.3);
- provider credentials live only in the vault (§2.2);
- personal data stays minimal (§3).

---

## 1. Principles

1. **The API is the product's own contract.** Public endpoints come from the same zod schemas as the internal ones (ARCHITECTURE §1, `packages/contracts`). We do not maintain a second model.
2. **Least privilege by default.** Every token carries explicit scopes. Customer personal data needs an extra, reviewed level (§4.3).
3. **No third-party code on the storefront or in checkout.** Extensions there are declarative and rendered by us. This protects the storefront budgets (QUALITY §6: 80 KB first-load JS) and keeps card data out of reach (GUARDRAILS §1.5).
4. **Money stays first-party.** Payment plugs are first-party adapters (ARCHITECTURE §7). No third-party app can create, capture or credit a payment (§5.5).
5. **Every app can be switched off in one action** (the kill switch, §10.5), and every app action is in the audit log.
6. **Build in three steps:** API and webhooks first, then first-party integrations built on the same API, then a third-party App Store (§11).

## 2. Benchmarks

| Benchmark | What we take from it | Source |
|---|---|---|
| **Shopify: auth** | Authorization code grant for apps outside the admin, token exchange for embedded apps. Offline tokens for background work. Expiring offline tokens (1 hour) with 90-day rotating refresh tokens are required for public apps; non-expiring tokens are being phased out (delisting from 1 Jan 2027). `optional_scopes` can be requested and revoked at runtime. | https://shopify.dev/docs/apps/build/authentication-authorization ; https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/offline-access-tokens ; https://shopify.dev/docs/apps/build/authentication-authorization/app-installation/manage-access-scopes |
| **Shopify: protected customer data** | Level 1 is customer data without name, address, phone or email; it requires minimisation, transparency, retention limits and encryption. Level 2 adds those fields and requires encrypted backups, separate test and production data, an access log, an incident response policy and data protection reviews. | https://shopify.dev/docs/apps/launch/protected-customer-data |
| **Shopify: privacy webhooks** | `customers/data_request`, `customers/redact` and `shop/redact` are mandatory. `customers/redact` arrives 5 days after the deletion request; `shop/redact` 48 hours after uninstall. The app must answer 2xx and complete the action within 30 days. | https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance |
| **Shopify: webhooks** | HMAC-SHA256 header. 1 s to connect, 5 s for the request. 8 retries over 4 hours; after 8 consecutive failures, API-created subscriptions are deleted. | https://shopify.dev/docs/apps/build/webhooks/subscribe/https |
| **Shopify: versions** | Quarterly `YYYY-MM` versions, each supported for at least 12 months. A call to an unsupported version falls forward to the oldest supported one. | https://shopify.dev/docs/api/usage/versioning |
| **Shopify: rate limits** | GraphQL cost points per second by plan (100 to 2,000). Legacy REST: a leaky bucket of 40 requests draining at 2/s (400 at 20/s on Plus). | https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits ; https://shopify.dev/docs/api/admin-rest/usage/rate-limits |
| **Shopify: extensions** | Admin UI, checkout UI, theme app extensions and POS UI extensions; Functions for discounts, payment and delivery options, validation, order routing and pickup. | https://shopify.dev/docs/apps/build/app-extensions/list-of-app-extensions ; https://shopify.dev/docs/apps/build/functions |
| **Shopify: billing and revenue share** | App Store apps must use Shopify's billing (recurring, usage-based, one-time). 0% on the first US$1M of lifetime gross app revenue (counted from 1 Jan 2025), then 15%; a one-time $19 registration fee; a 2.9% processing fee; 15% on everything for the largest developers. | https://shopify.dev/docs/apps/launch/billing ; https://shopify.dev/docs/apps/launch/distribution/revenue-share |
| **Shopify: review** | No third-party cookies, OAuth at once on install, no off-platform billing, a factual listing, minimum scopes, no non-expiring offline tokens. "Built for Shopify" adds: an app must not lower the storefront Lighthouse score by more than 10 points, plus admin LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms at p75. | https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements ; https://shopify.dev/docs/apps/launch/built-for-shopify/requirements |
| **Shopify: dev stores** | Free development stores: password-protected, never convertible to live, test payments only. | https://shopify.dev/docs/apps/build/dev-dashboard/development-stores |
| **Shopify: payments apps** | Only approved partners can build payments extensions; each payments app needs Shopify's approval, and partner requirements include a revenue-share agreement. | https://shopify.dev/docs/apps/build/payments |
| **Square** | Named OAuth permissions (for example `ORDERS_READ`); PKCE for public clients; access tokens expire after 30 days; an `oauth.authorization.revoked` webhook. Webhooks: HMAC-SHA256 over the URL and body, retried for up to 24 hours, no ordering guarantee, dedupe on `event_id`. Date versions in a `Square-Version` header; at least 12 months' notice before retirement. Partner programme is application-based; the developer agreement has the developer pay Square 20% of revenue from merchants Square referred. Marketplace requirement pages could not be verified (404). | https://developer.squareup.com/docs/oauth-api/overview ; https://developer.squareup.com/docs/webhooks/overview ; https://developer.squareup.com/docs/webhooks/step3validate ; https://developer.squareup.com/docs/build-basics/versioning-overview ; https://developer.squareup.com/docs/build-basics/api-lifecycle ; https://squareup.com/us/en/partnerships/app-partner ; https://squareup.com/us/en/legal/general/global-developer-integration-marketing-agreement |
| **Toast** | APIs for orders, menus, labour, stock, kitchen, restaurants and more. Partners apply and are screened; legal, security and compliance approval and a signed agreement come before development. Production access follows a certification call, an alpha at one restaurant and a beta at 3-5 locations. No self-service sandbox. Partner fees could not be verified. | https://doc.toasttab.com/doc/devguide/apiOverview.html ; https://doc.toasttab.com/doc/devguide/integrationDevProcess.html ; https://doc.toasttab.com/doc/devguide/apiEnvironments.html |
| **Stripe** | Webhook signature over `"{timestamp}.{raw body}"` with a default 5-minute tolerance; live retries for up to 3 days; secret rolls overlap for up to 7 days. `Idempotency-Key` up to 255 characters, pruned after at least 24 hours, different parameters with the same key is an error. Dated versions pinned per account, overridable per request. Live rate limit 100 requests/s per account. | https://docs.stripe.com/webhooks ; https://docs.stripe.com/api/idempotent_requests ; https://docs.stripe.com/api/versioning ; https://docs.stripe.com/rate-limits |
| **Standard Webhooks** | `webhook-id`, `webhook-timestamp` and `webhook-signature` headers; `v1` = base64 HMAC-SHA256 over `id.timestamp.payload`; a 410 response disables the endpoint; an example retry schedule over about 3 days. | https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md |
| **IETF** | OAuth security BCP (RFC 9700, Jan 2025): PKCE, exact redirect-URI matching, no implicit or password grants, rotated or sender-constrained refresh tokens, audience-restricted access tokens. Resource indicators (RFC 8707). Token revocation (RFC 7009). Idempotency-Key header draft (`-09`, 21 Nov 2026, not yet an RFC): missing key → 400, same key with a different payload → 422, still in flight → 409. RateLimit header fields draft (`-12`, 20 Nov 2026, not yet an RFC). Problem Details (RFC 9457). | https://datatracker.ietf.org/doc/rfc9700/ ; https://www.rfc-editor.org/rfc/rfc8707.html ; https://www.rfc-editor.org/rfc/rfc7009.html ; https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ ; https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/ ; https://www.rfc-editor.org/rfc/rfc9457.html |

---

## 3. Public API (API-01 to API-05)

### 3.1 Style
- **REST over HTTPS with JSON.** Resources: businesses (read), locations, catalogue (categories, items, variants, options), inventory, orders, bookings, services, staff (read), fulfilments, customers (protected, §4.3), webhooks subscriptions, and later kitchen tickets and print jobs (§5.4).
- **Generated from the zod schemas** into a public OpenAPI document. The OpenAPI snapshot gate (QUALITY §2, gate 6) covers it, so no breaking change ships unannounced.
- **No GraphQL in v1.** REST is simpler to rate-limit, cache and review. Revisit only with evidence that partners need it.
- **Money** is always `{ amountMinor, currency }` (ARCHITECTURE §4). **Times** are RFC 3339 instants in UTC, plus the business's IANA zone where wall-clock meaning matters (opening hours, bookings). **Phones** are E.164. **Addresses** use the free-form type.
- **Errors** use the platform error model `{ code, message, details }` with stable codes (P0-09). RFC 9457 Problem Details is noted as a possible later media type; adopting it would be an ARCHITECTURE change.
- **Pagination** is cursor-based. **Sync** uses `updated_since` filters plus webhooks.
- **What the API never does in v1:** create, capture or credit a payment; issue a refund (see §4.2 for the later restricted scope); read card data (there is none); read another business's data.

### 3.2 Versioning
- **Dated versions** named `YYYY-MM`, chosen per request by an `Api-Version` header. Each app and each business API key has a pinned default.
- **Cadence:** a new version when there are breaking changes, at most quarterly. Additive changes (new fields, new endpoints, new webhook topics) ship in the current version.
- **Support:** each version for **at least 12 months** after its successor ships, matching Shopify and Square (sources in §2).
- **Sunset:** deprecation and `Sunset` headers on calls to old versions, emails to the developers who use them, and a changelog entry. A call to a retired version is refused with a clear error code rather than silently upgraded. (Shopify falls forward to the oldest supported version; we choose an explicit error so that no app gets a different behaviour without noticing.)

### 3.3 Who can call the API
| Credential | Who gets it | How it is stored | Phase |
|---|---|---|---|
| **Business API key** (API-02) | A business owner, for its own scripts and custom integrations. One business only. | We store **only a hash**. The key is shown once. Last-used time and scopes are visible. | 1 |
| **OAuth app installation** (API-06) | An app a business installs. | Access and refresh tokens are stored **hashed**; the app holds them. | 2-3 |
| **First-party integrations** | Our own connectors (INT items). | They call partners with partner tokens kept in the **vault** (GUARDRAILS §2.2). Internally they use the same public API with their own app identity. | 2 |

Rule of thumb: a secret **we issue** and only need to verify is stored as a hash. A secret **we must use** (a partner's token, a webhook signing secret) is stored in the vault.

Which plans may use business API keys, and whether App Store apps are on every plan, is owner decision **OD-4** (§12).

### 3.4 Rate limits
- **Per installation or key**, as a token bucket with counters in Redis (never a source of truth, ARCHITECTURE §1).
- **Defaults** are settings set in API-01. A reasonable start, by benchmark, is a bucket of 40 requests refilling at 2 per second (Shopify's legacy REST default, §2), with heavier endpoints (bulk exports) costing more than one token.
- **Responses:** `429` with `Retry-After`, plus rate-limit headers on every response. We follow the IETF RateLimit header draft's names once it becomes an RFC; until then the headers are documented as ours.
- **Separate limits** on OAuth token endpoints and install flows (abuse controls, §9.4), and a global ceiling per app across all businesses.

### 3.5 Idempotency
- `Idempotency-Key` is **required** on every create (POST) and accepted on PATCH.
- Keys are stored with a hash of the request for at least 24 hours (Stripe's minimum, §2). A replay returns the stored first response. The same key with a different body is refused. A key still in flight returns a conflict. This follows the IETF draft's status codes (400 missing, 422 different payload, 409 in flight).
- Keys are scoped per installation or API key and per business, like `(business_id, idempotency_key)` on payment attempts (ARCHITECTURE §7).

### 3.6 Sandbox (API-05)
- **Developer businesses:** free, created from the developer portal, seeded with fictional data (the seed set in `docs/ROADMAP.md`), with a "create test order" and "create test booking" action.
- They can connect providers only in **test mode**, cannot publish to the marketplace, show a test banner on every page, and never send messages to real phone numbers (reserved test numbers only).
- Webhooks from a sandbox business carry a `test: true` flag.
- This matches Shopify's development stores (test payments only, never convertible to live, §2). Toast has no self-service sandbox, which is a barrier we do not copy.

### 3.7 Webhooks (API-03)
- **Topics** follow resources and events: `order/created`, `order/status_changed`, `booking/created`, `booking/rescheduled`, `booking/canceled`, `catalog/item_updated`, `inventory/level_changed`, `app/uninstalled`, the privacy topics (§4.4), and more as resources ship.
- **Delivery:** at least once, enqueued through the outbox in the same transaction as the change (ARCHITECTURE §11), so a committed change always produces its webhook and a rolled-back one never does.
- **Signing:** the Standard Webhooks scheme (`webhook-id`, `webhook-timestamp`, `webhook-signature` = HMAC-SHA256 over `id.timestamp.body`). Each endpoint has its own secret, held in the vault, with an overlap window when it is rolled (Stripe allows up to 7 days, §2).
- **Order and duplicates:** no ordering guarantee and possible duplicates, as at Square and Stripe. Every payload has `webhook-id` for dedupe, `occurred_at`, and the resource's version number, so that a receiver can drop stale updates.
- **Payload:** the resource snapshot in the subscription's API version. Protected fields are redacted unless the app holds the level (§4.3).
- **Timeouts and retries:** a short timeout (a few seconds), then retries with exponential back-off and jitter for about 3 days (the Standard Webhooks example schedule). A `410` from the receiver disables the endpoint at once.
- **Auto-disable:** an endpoint failing for the whole retry window is disabled, and the app developer and the business are told. Re-enabling offers a replay of missed events within the retention window.
- **Logs** keep delivery status, timing and response codes, not payloads. Payloads kept for replay are encrypted and expire on a retention timer.
- **Storms:** per-endpoint concurrency caps, and coalescing for high-frequency topics (for example, many `inventory/level_changed` for one item within a second become one). A bulk catalogue import emits one `catalog/bulk_updated` with a link to the changes, not one event per row. See `docs/INTEGRATIONS.md` §5.4.

---

## 4. OAuth apps and data access (API-06, API-07)

### 4.1 Flow
1. A developer registers an app in the portal: name, redirect URIs, requested scopes with a reason for each, privacy policy URL, support contact, and webhook endpoints for the mandatory topics.
2. An owner or manager of a business starts the install from the App Store or the app's site.
3. **Authorization code with PKCE**, for every client, confidential or public. **Exact redirect-URI matching.** No implicit or password grants (RFC 9700).
4. The consent screen lists every scope in plain words, through i18n, grouped by "read" and "change", and flags customer data access in its own block.
5. On approval, the app receives:
   - a **short-lived access token** (on the order of an hour), restricted to our API as its audience (RFC 8707);
   - a **rotating refresh token**. Reusing a refresh token that was already rotated revokes the whole grant, because it signals theft (RFC 9700).
   Shopify moved to the same model: 1-hour offline tokens with 90-day rotating refresh tokens (§2).
6. **Installation record** per `(app, business)`: scopes granted, the user who approved, the time, and the API version. Audited.

### 4.2 Scopes
Scopes are `read_*` and `write_*` per resource. A `write_*` scope includes its `read_*`.

| Scope family | Covers | Notes |
|---|---|---|
| `catalog` | Categories, items, variants, options, images | |
| `inventory` | Stock levels | |
| `locations` | Locations, hours, zones | Read only in v1 |
| `orders` | Orders and their status changes, without customer fields | Customer fields need §4.3 |
| `bookings` | Bookings, services, staff availability | Customer fields need §4.3 |
| `fulfillments` | Fulfilment status, delivery tracking | |
| `kitchen` | Kitchen tickets and bump events | §5.4 |
| `printing` | Print jobs | §5.4 |
| `checkout_fields` | Declare checkout fields and read their values | §5.1 |
| `storefront_blocks` | Declare storefront blocks | §5.2 |
| `shipping_rates` | Answer rate requests | §5.6 |
| `delivery` | Act as a delivery provider | §5.6 |
| `reports` | Aggregates only | Never personal rows |
| `customers` | Customer list and contact details | Protected, §4.3 |
| `payments_status` | Read whether an order is paid, and by which method | Never card data; never creates or credits a payment |
| `refunds` (**restricted, later**) | Ask the business's provider to refund an order | Not in v1. Only reviewed apps, only with the owner's explicit consent, every refund audited, per-refund and per-day caps. Credit and refund rules in GUARDRAILS §1 apply unchanged. |

- **Optional scopes** can be requested after install, and the business can revoke them; a scope change fires `app/scopes_updated` (Shopify has the same pattern, §2).
- **No scope** reaches billing, payments connections, the vault, team management or legal acceptance.
- **Staff users** cannot install apps or approve scopes (P0-10 roles).

### 4.3 Protected customer data (API-07)
Two levels, modelled on Shopify's (§2):

| Level | Access | Requirements before it is granted |
|---|---|---|
| **None** (default) | Orders and bookings with customer fields redacted: a stable pseudonymous customer id per app, and no name, phone, email or address. | None |
| **Level 1** | Customer-linked data without direct identifiers (for example order counts per pseudonymous customer) | A stated purpose, data minimisation, a retention limit, and encryption in transit and at rest |
| **Level 2** | Name, phone, email and address | Level 1, plus: a reviewed purpose that needs these fields, encrypted backups, separate test and production data, an access log, an incident response policy, a signed data processing agreement, and developer identity verification (§9.2) |

- Redaction is applied by the API layer for every response **and** every webhook payload. A test proves it per resource.
- Marketing use of customer contact data also needs that customer's marketing consent for that business (GUARDRAILS §3.6). The API exposes the consent state; an app that sends marketing without it breaks the developer terms.

### 4.4 Install, uninstall and data deletion
- **Uninstall** (by the business, by the platform, or by the developer):
  1. tokens are revoked at once;
  2. webhooks stop and extensions disappear;
  3. `app/uninstalled` is sent;
  4. `business/redact` is sent at a set delay after uninstall (setting; Shopify uses 48 hours, §2), after which the app must delete that business's data **within 30 days** and confirm.
- **Customer rights forwarding:** when a customer asks for their data or deletion (`docs/MARKETPLACE.md` §11.4), every app with access to that customer's data at that business gets `customers/data_request` or `customers/redact`. The app must act within 30 days (Shopify's rule, §2) or earlier if the law requires.
- **Mandatory topics:** an app that does not handle `app/uninstalled`, `business/redact`, `customers/data_request` and `customers/redact` fails review (§7).
- **Reinstall** starts a fresh grant. Old tokens never come back.

---

## 5. Extension points

### 5.1 Checkout fields (API-09)
- An app **declares** fields: type (text, number, choice, date, checkbox), an i18n label and help text, validation rules, required or optional, and where they appear (per fulfilment type).
- We render them in our checkout, validate them server-side, and store the value on the order under the app's namespace. The business and that app can read the value; nobody else.
- **No app script runs in checkout.** Card entry is the provider's hosted field and stays there (GUARDRAILS §1.5).
- A field cannot ask for card numbers, government ids or passwords; a census-style check on field definitions refuses names and patterns like those (QUALITY §4, raw card fields census).

### 5.2 Storefront blocks (API-09)
- An app **declares** a block made from our component set (text, image, list, badge, button-to-link) and fills it with data fetched **server-side** from the app, cached, and rendered by us.
- Blocks load below the fold or in set slots. The storefront budgets must still pass with blocks installed (QUALITY §6; API-09 acceptance). Built for Shopify allows an app to lower the storefront Lighthouse score by up to 10 points (§2); our budget allows **none**, because the storefront must stay under 1 s on a cheap phone.
- If the app's data is slow or failing, the block is skipped. It never blocks the page.
- No third-party JavaScript, iframes, cookies or trackers on the storefront in v1.

### 5.3 Dashboard pages (API-08)
- An app page renders inside the business dashboard in a **sandboxed iframe** with a strict content security policy.
- The app receives a **short-lived session token** (a signed JWT bound to the app, the business and the user) and exchanges it server-side for API access, like Shopify's token exchange (§2).
- A small bridge offers navigation, toasts, modals and a resource picker. It exposes no cookies, storage or DOM of the parent.
- App pages must meet the dashboard budget (QUALITY §6: LCP ≤ 2.0 s) to keep a "fast app" mark in the store; Built for Shopify uses admin LCP ≤ 2.5 s (§2).

### 5.4 Kitchen display and printers (API-10)
The kitchen system is specified in `docs/KITCHEN-AND-DISPATCH.md` (Phase 1b). Its model is the source of truth: `kitchen_tickets`, `kitchen_ticket_items`, `kitchen_events` (append-only), `printers` and `print_jobs` (P1B-01, P1B-05). This API only exposes that model to apps; it adds no second ticket model.
- **Ticket stream:** per location and station, new, updated and voided tickets (a projection of accepted orders, K3). Apps subscribe by webhook or a long-lived stream.
- **Events back:** an app may post the same kitchen events a paired screen can (fire, bump, recall), as an app actor. Kitchen and order statuses still connect only at the two points in K5, through the order state machine (QUALITY §4, single-source census).
- **Print jobs:** read and create through the API, idempotent per `(ticket, printer, revision)` as P1B-05 defines. A retried job prints once; a reprint is labelled.
- **Kitchen screens** keep their own auth kind (device pairing and device tokens, K2). An app token is never a device token, and a device token never calls the public API.
- First-party printer adapters (Star CloudPRNT, Epson ePOS-Print) live in the P1B-05 `printing` module and are built by DOC-06 (`docs/RECEIPTS-AND-DOCUMENTS.md`).

### 5.5 Payment plugs are first-party apps
- Payment providers appear in the dashboard and App Store as **first-party apps** so that businesses find and connect them in one place.
- Their code is an adapter in `packages/payments/<provider>` behind the `PaymentProvider` interface (ARCHITECTURE §7). They pass the shared provider contract suite and get two reviews (ROADMAP Phase 5).
- **No third-party payment apps.** Even Shopify allows payments extensions only from approved partners with a revenue-share agreement and per-app approval (§2). Our money rules (server-side confirmation, mismatch refusal, reconciliation, no raw card data) must be enforced in code we own. A "payments partner" path for third parties can be reconsidered later only by a GUARDRAILS-reviewed decision.

### 5.6 Shipping rates and delivery providers (API-11)
- **Shipping-rate callback:** at checkout we send the app the cart's weight and dimensions (if the business recorded them), the origin location and the destination country, region and postal code. **Not** the customer's name or contact.
  - The app answers with rates within a hard timeout (a few seconds). On timeout or error, checkout falls back to the business's flat rate (P1-10) and never blocks.
  - The rate chosen is frozen on the order like every other total (ARCHITECTURE §4).
- **Delivery provider interface** (used first by our own Uber Direct and DoorDash Drive connectors, `docs/INTEGRATIONS.md` §3.3):
  - `quote(pickup, dropoff, ready_at, order value)` → price, estimated times and an expiry;
  - `create(quote id, order id)` once the business accepts the order;
  - `cancel`, `status` webhooks, courier location (shown only to the customer and the business), and proof of delivery;
  - status changes go through the order state machine.
- The courier receives only what the job needs: the dropoff address, the customer's first name and a contact path. Masked phone numbers are used where the partner provides them.

### 5.7 Later extension points
Discount rules, tax calculation (`docs/INTEGRATIONS.md`, INT-19), accounting exports and loyalty providers. Each will be designed when a first-party integration needs it, then opened to third parties.

---

## 6. App Store: listings and ratings (API-14)

- **Listing:** name, short and long description (localised), screenshots, categories, pricing (free, or billed per §8), scopes requested with reasons, protected-data level, data-handling summary (what is stored, where, for how long), support contact, privacy policy, and the countries and languages supported.
- **Truthful claims:** a listing describes only what the app does now (GUARDRAILS §5.3). Shopify requires a factual listing (§2).
- **Badges:** "Built by the platform" for first-party apps. A "fast" or "reviewed for security" mark appears only while its checks pass (GUARDRAILS §5.2).
- **Ratings and reviews:** only from a business that kept the app installed for at least a minimum period (setting). One per business per app. The developer may reply publicly once per review. The fake-review rules in `docs/MARKETPLACE.md` §5.2 apply in full: no incentives tied to the rating, no suppression of negative reviews.
- **Search and ranking** in the App Store follow the same fairness rule as the marketplace: paid placement, if ever offered, is labelled and separate.

## 7. App review and security checklist

An app is reviewed before listing, and again whenever it asks for more scopes, a higher data level, or new extension points.

**Functional**
- [ ] Installs and uninstalls cleanly. OAuth runs at once on install and reinstall.
- [ ] Handles `app/uninstalled`, `business/redact`, `customers/data_request` and `customers/redact`, proven with test events.
- [ ] Works on a sandbox business in at least one non-English locale and one non-USD currency (a zero-decimal currency such as JPY, and KWD for three decimals, where money is shown).
- [ ] Uses dated API versions and no deprecated fields past their sunset.
- [ ] Charges only through the approved billing route (§8), if it charges.

**Security**
- [ ] Least privilege: each scope is used and justified. Unused scopes are refused.
- [ ] Authorization code with PKCE and exact redirect URIs. Tokens are stored encrypted, never in browser storage, never in logs.
- [ ] Webhook signatures are verified on the raw body, with a timestamp tolerance; replays are refused.
- [ ] HTTPS only, with modern TLS. No secrets in client code or URLs.
- [ ] Protected data level 2 apps: evidence of encrypted backups, separate test and production data, an access log, an incident response policy, and a recent independent security test.
- [ ] A security contact and an incident notification promise (§10.6).

**Privacy and content**
- [ ] The data-handling summary matches what the app actually requests and stores.
- [ ] No customer personal data used for anything but the stated purpose; no resale; marketing only with consent (§4.3).
- [ ] No impersonation of the platform or other brands; no fake reviews or fabricated metrics in the app.

**Performance**
- [ ] Storefront blocks keep the storefront budget (CI run attached).
- [ ] Dashboard pages meet the dashboard budget.
- [ ] Webhook endpoints answer within the timeout under a burst.

## 8. App billing (API-15, owner decision OD-3)

### 8.1 Models
| Model | How it works | Money handling | Benchmarks |
|---|---|---|---|
| **M1. Developer bills the business directly** | The developer charges the business on its own billing system. The platform takes no share. | None by the platform. | Allowed by Stripe Apps for upgrades on the developer's own site (https://docs.stripe.com/stripe-apps/publish-app). Not allowed on Shopify's App Store (§2). |
| **M2. The platform sells the app subscription** | App charges appear as lines on the business's monthly platform invoice, charged through the platform's billing rail in arrears (ARCHITECTURE §9). The platform pays the developer its share as a supplier. Uninstalling stops the charge automatically. | Platform revenue from businesses, paid out to developers. **Not** customer order money, so it does not breach GUARDRAILS §1.1, but it makes the platform a reseller of software, with payouts to developers worldwide. | Shopify Billing API (https://shopify.dev/docs/apps/launch/billing); Clover bills and pays out monthly (https://docs.clover.com/docs/monetizing-your-apps); Wix (https://dev.wix.com/docs/build-apps/launch-your-app/pricing-and-billing/about-monetizing-your-app) |

### 8.2 Revenue-share options (for M2)
| Option | Share taken by the platform | Benchmark |
|---|---|---|
| **R0** | 0% (the platform only passes on processing costs) | Shopify for a developer's first US$1M of lifetime revenue |
| **R1** | 0% up to a lifetime revenue threshold per developer, then a flat share | Shopify: 0% to US$1M, then 15% (https://shopify.dev/docs/apps/launch/distribution/revenue-share) |
| **R2** | 0% in a developer's first year, then a flat share | Wix: developer keeps 100% in year one, then 80% (link above) |
| **R3** | A flat share from the first sale | Square: 20% of revenue from merchants Square referred (https://squareup.com/us/en/legal/general/global-developer-integration-marketing-agreement); Clover: 30% (developer gets 70%, link above); Apple: 15% under the Small Business Program (https://developer.apple.com/app-store/small-business-program/), 30% standard (implied by the 70% share at https://developer.apple.com/app-store/subscriptions/); Google Play: 15% on the first US$1M a year (https://support.google.com/googleplay/android-developer/answer/112622) |
| **R4** | No revenue share; developers pay for API usage instead | Xero has removed its 15% App Store model and now charges developers tiered API fees by connections and data egress (https://developer.xero.com/faq/pricing-and-policy-updates). Intuit meters "CorePlus" read calls (https://static.developer.intuit.com/output_html/qbo/docs/get-started/partner-faq.html) |

### 8.3 Recommendation
1. **Third-party App Store launch: M1 only, R0.** Free apps and apps that bill on their own. No payouts, no reseller tax questions, and nothing that slows the ecosystem's start.
2. **Then M2** once counsel has confirmed the reseller model: sales tax or VAT on app sales, developer tax forms and reporting, sanctions screening of payees, and payout rails. M2's benefit to businesses is one bill and automatic cancellation on uninstall.
3. **For M2's share, R1 or R2** (free to start, a flat share later) is the developer-friendly market norm. The share and threshold are for the owner. **No amount is proposed here.**
4. **Never take a share of order money** through an app. Apps are paid for software, not a cut of the business's sales.

## 9. Developer portal, partner programme and abuse controls

### 9.1 Developer portal (API-13)
- API reference generated from the OpenAPI document, guides per use case (sync a catalogue, receive orders, build a printer integration, build a delivery provider), a webhook tester, a changelog per version with sunset dates, a status page, and generated TypeScript types from `packages/contracts`.
- Sandbox businesses (§3.6) created in one click.
- Docs are localised later; the API's error messages are i18n keys from day one.

### 9.2 Partner programme (API-16)
| Tier | Requirements | Benefits |
|---|---|---|
| **Registered** | Verified email, accepted developer terms, sanctions screening passed | Sandbox businesses, unlisted apps (installed by link), up to N installs |
| **Listed** | Registered, plus an app that passed review (§7) | App Store listing, ratings |
| **Verified** | Listed, plus developer identity or company verification, a security contact, and a signed data processing agreement | May request protected data level 2; "verified developer" mark |
| **Premier** (later) | Verified, plus installs and rating thresholds, and an independent security test | Co-marketing, early API access, a partner manager |

- Developer verification and sanctions screening use the same screening provider as businesses (`docs/INTEGRATIONS.md`, INT-17). A hit suspends listings pending review.

### 9.3 Developer terms (for counsel)
Data use limited to the stated purpose; no resale; deletion on uninstall; incident notification; acceptable use; the platform's right to suspend (§10.5); the payout and tax terms if M2 is adopted.

### 9.4 Abuse controls
- Limits on new app registrations and installs per developer, per IP and per payment fingerprint.
- **Scope-abuse detection:** an app that reads all customers or all orders right after install, or whose read volume jumps far above its peers', raises an alert (API-12).
- **Spam installs and fake reviews** in the App Store follow the marketplace review rules.
- **Phishing:** app names and icons that imitate the platform or well-known brands are refused at review. Consent screens always show the platform's own frame, which an app cannot restyle.
- **Webhook endpoint abuse:** an endpoint URL that resolves to a private or internal address is refused (server-side request forgery protection), at registration and again at every delivery.

## 10. Security model

1. **Least privilege:** scopes per resource (§4.2), protected data levels (§4.3), no app access to billing, payments connections, the vault or team management.
2. **Token storage:** tokens we issue are stored only as hashes. Partner tokens and webhook signing secrets that we must use are stored in the **vault** (ARCHITECTURE §8), with AAD bound to the business, the purpose and the app, and an audited decrypt.
3. **Per-business isolation:** every API call runs inside `withBusiness()` for the installation's business, under RLS (ARCHITECTURE §3). A token for business A requesting business B's resource gets **404** (GUARDRAILS §2.3). Every public route is in the isolation matrix (QUALITY §4, isolation kit enrolment).
4. **Webhook signing:** outbound with Standard Webhooks HMAC (§3.7); inbound from partners verified on the raw bytes with replay protection (GUARDRAILS §2.5).
5. **Kill switch (API-12):** platform roles can suspend an app **globally** or for **one business**. Suspension revokes all tokens, stops all webhooks and hides its extensions on the next request. It is audited and reversible, with a documented rollback (GUARDRAILS §7.2). The developer can also be suspended across all their apps.
6. **Incident response for an app leak:** see `docs/INTEGRATIONS.md` §5.5. The audit log of the app's API reads gives the scope of what it saw, so that affected businesses (the controllers) can meet their own notification duties.
7. **Audit log:** every install, uninstall, scope change, token issue and revoke, protected data grant, suspension, and every write made by an app, with the app (or the API key) as the actor: the first item that audits an app's or key's action (API-04) adds the actor type to the audit log. Reads by apps are counted per resource for anomaly detection; reads of protected data are logged per request without the data itself.
8. **Logs never contain** tokens, keys, webhook secrets or customer personal data (ARCHITECTURE §12).
9. **Two reviews** for every change in this document's auth, token, scope, isolation or kill-switch code (CLAUDE.md, step 4).

## 11. Phasing

| Step | Scope | Roadmap |
|---|---|---|
| **1. API and webhooks** | Public API foundations, business API keys, outbound webhooks, resource coverage, sandbox businesses, developer portal | API-01 to API-05, API-13 |
| **2. First-party integrations** | OAuth apps and the extension points, proven by our own connectors first (delivery, marketing, automation, and the printer and accounting work of P1B-05, DOC-06 and DOC-23), with the kill switch and monitoring | API-06 to API-12; INT items |
| **3. Third-party App Store** | Listings, review, ratings, partner programme; app billing after OD-3 | API-14 to API-16 |

**Gate before step 3:** at least three first-party integrations run on the public extension points without private shortcuts, the kill switch has been rehearsed on staging, and the App Store review checklist has been used on those first-party apps.

## 12. Owner decisions raised here

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| **OD-3** | App billing model and revenue share (§8): M1 or M2, and for M2 one of R0-R4 with its share and threshold. | Start with **M1 + R0**. Move to **M2** after counsel, with **R1 or R2**. No amount proposed. Never a share of order money. | API-15 |
| **OD-4** | API and App Store availability by plan. PRODUCT Q8 puts "API" in Pro. | **App Store apps and first-party integrations on every plan** (they make every plan better and grow the ecosystem). **Business API keys and custom webhooks on Pro** (the "API" in Q8). | API-02 plan gate |

Owner decisions OD-1, OD-6 and OD-7 are in `docs/MARKETPLACE.md` §14; OD-2 and OD-5 are in `docs/INTEGRATIONS.md` §6. All are listed in `docs/PRODUCT.md` §7.
