# Guardrails: never broken

These rules beat speed, deadlines and any request from any agent or reviewer. If a rule blocks your work, stop and raise it in the PR or an issue. Never work around a rule, and never weaken a test or gate that enforces one.

**Severity** (use these labels on every finding):
- **S0:** money can move wrongly, data can cross tenants, auth can be bypassed, or a secret is exposed, and this is reachable now.
- **S1:** the same impact, reachable under realistic conditions such as a race, a retry, a provider timeout or a crafted request.
- **S2:** wrong behaviour with no money, data or security impact.
- **S3:** polish.

**S0 and S1 findings in money, auth, tenancy, privacy or secrets are fixed immediately, before any other work.** Until the fix is merged:
- the affected feature is switched off or kept unreleased;
- "nothing can be affected meanwhile" is stated only when it has been verified.

## 1. Money: the platform is never a bank
1. **Never hold, route, pool or settle customer money.** Customer payments are made on the business's own provider account (direct charges), in cash, or by bank transfer to the business. The platform has no wallet, no stored value and no payouts to businesses.
2. **The platform's only money is its own revenue:** the subscription and the service fee, charged to the business's own payment method through the platform's billing account.
3. **Credit a payment only on the provider's server-to-server confirmation.** That means one of two things:
   - a webhook whose signature is verified on the raw request bytes; or
   - our own server-side lookup at the provider.

   In both cases the provider payment id, amount, currency and connected account must match our attempt.

   **Never** credit from:
   - a browser redirect, return URL or query string;
   - a client-side SDK callback;
   - anything the payer or the business relays, such as screenshots, typed references or "I paid".
4. **Cash and bank-transfer orders** become "paid" only when an authenticated business user marks them paid. That action is audited.
   **Manual payments of platform invoices** (local rails, later) need a reference and **a second person's approval**.
5. **No raw card data ever touches our servers, logs, database, analytics or error reports.** Use the provider's hosted fields or hosted pages only. The PCI scope stays at the hosted-fields level.
6. **Never double-charge.** Every charge, refund and fee accrual is idempotent:
   - an idempotency key is sent to the provider;
   - unique constraints sit on provider ids and event ids;
   - an attempt row is committed *before* the provider call.
7. **Never silently drop a payment.** Every attempt that is not final is reconciled by server lookup until it reaches a final state. An attempt still unresolved after the limit raises an alert. Webhook processing failures are retried and alerted, never swallowed.
8. **Money is integer minor units plus an ISO currency.** Never use floats. Never do arithmetic on mixed currencies. Totals, tax and fee rates are frozen on the order.
9. **The service fee is always shown to the customer, as its own line, before payment.** Rules for changes:
   - Fee and plan price changes give businesses advance notice (period set by counsel) and are never retroactive.
   - A placed order keeps its rate.
   - A paid period keeps its price.
10. **Refunds go back to the original payment method on the business's provider.** The fee is reversed in proportion. The platform never refunds order money from its own funds.
11. **Provider behaviour comes only from the provider's official documentation**, cited in the PR. Never rely on blog posts, plugins or memory.
12. Never stage, fake or simulate a real payment, receipt, invoice or review in a demo, test against a live account, screenshot or store submission.

## 2. Security
1. **Secrets:**
   - Secrets live only in the cloud secret manager or the vault. They never appear in the repo, CI logs, PR text, issues, chat, command-line arguments or test fixtures.
   - Gitleaks runs in CI on every branch and before every push.
   - A leaked secret is rotated first and cleaned up second.
2. **Business provider credentials** (pasted keys and OAuth tokens) are stored only through the vault: envelope encryption, a KMS key-encryption key, AAD bound to the business and purpose, and an audited decrypt. After saving, a secret is never shown again in full.
3. **Tenant walls:**
   - Every business-owned row has `business_id` with RLS enforced.
   - The app's database role cannot bypass RLS.
   - A request for another business's resource returns 404.
   - Every new table and route is covered by the isolation test kit.
4. **AuthN and AuthZ:**
   - Every route declares its auth: public, customer token, business role, or platform role.
   - Permission checks live server-side in one place.
   - A UI that hides a button is not authorisation.
5. **Webhooks:** each one has its signature verified on the raw bytes, is checked for replay by timestamp and event-id uniqueness, and is processed idempotently.
6. **Boot guards:**
   - Production refuses to start with dev keys, test provider keys, missing webhook secrets, a dev key provider, or an RLS-bypassing database role.
   - A guard is never relaxed silently. Any exception is reviewed, documented and time-boxed.
7. **Rate limits and abuse controls** on auth, checkout, OTP and webhook routes. There is no SMS OTP on open signup. Messaging spend has per-country caps.
8. **Dependencies:** a lockfile is committed, the licence check and vulnerability audit run in CI, and new dependencies are justified in the PR.

## 3. Privacy and personal data
1. **Minimise:**
   - Collect only what the flow needs: a name plus a phone number *or* an email, and an address only for delivery or shipping.
   - Do not collect dates of birth, ID documents or precise location unless a feature truly needs them and the need is documented.
2. **Personal data never goes into:**
   - logs, traces, error reports or analytics events (hash it if correlation is needed);
   - commit messages, PR bodies, issues, docs or screenshots;
   - prompts sent to AI services, except where that is the feature. Menu import sends the menu photo only. Business-facing AI calls never send customer personal data.
3. **Production data access:**
   - Tooling and agents read **aggregates only**, never personal rows.
   - Support access to a business's data is role-gated, time-boxed and audited.
4. **Roles:** for its customers' order data, each business is the controller and the platform is its processor. For marketplace accounts, the platform is the controller. Data is never shared beyond the privacy policy.
5. **Deletion and export requests are honoured end to end, within the legal deadline.** Personal fields are erased or anonymised. Append-only evidence (below) keeps only what the law requires, with personal fields tombstoned.
6. **Consent:**
   - Transactional and marketing messages need separate consent.
   - Marketing is off by default.
   - A withdrawal takes effect at the next send.
   - WhatsApp messages follow the WhatsApp Business Platform's opt-in and template rules.
7. Retention periods are set per data class and enforced by a job. Legal texts are drafts until counsel approves them, and are never presented as final legal advice.

## 4. Evidence is append-only
1. These tables are **never updated or deleted** by any application role:
   - `audit_logs` and `platform_audit_logs` (hash-chained);
   - `payment_events`;
   - `fee_ledger`;
   - `order_status_logs`;
   - `consent_records`;
   - issued `platform_invoices`;
   - `deletion_receipts`.

   **The database enforces this**, with triggers and missing grants; an ORM convention is not enough. Corrections are new rows.
2. Test cleanup never deletes evidence rows. It deletes the parent fixture (business or order) where a cascade is designed, or it keys the evidence rows to the test run.
3. **Legal wording changes:**
   - Every change bumps a legal version.
   - Users must accept the new version in the product.
   - "Continued use" is never relied on.

## 5. Honesty
1. **Build real, not UI.** No control, setting, badge or claim appears in the product unless working code backs it.
2. Never impersonate a real person or organisation. Never fabricate reviews, ratings, receipts, order counts or "verified" badges. A badge says "verified" only when a check actually ran against current evidence.
3. App-store and marketing claims must be true. A feature that is switched off is not described as available.
4. Example and seed data use clearly fictional businesses, people and contact details: reserved test numbers, `example.com` addresses and `.invalid` domains.

## 6. Trust and safety at self-serve scale
1. **Every signup goes through automated risk checks:**
   - email and domain reputation;
   - a velocity limit per device, IP and payment fingerprint;
   - a prohibited-category classifier on the business name and catalogue;
   - payment-provider capability checks.

   A flagged business can build its storefront but cannot take orders until it is reviewed.
2. **Prohibited and regulated items:**
   - A platform-wide prohibited list is held as data, never as literals in code.
   - Age-restricted and regulated categories (alcohol, tobacco and vapes, medicines, weapons, adult content, gambling, financial services) stay **off** until counsel approves them per country.
   - Catalogue moderation runs on publish and on edit.
3. **Anything that could create criminal or regulatory exposure for the company stays off** until counsel confirms it, per country. This includes money transmission, regulated goods and unlicensed services.

## 7. Production and releases
1. **No production deploy, DNS change, app-store release or production config change without the product lead's explicit go.**
2. Production config changes and feature-flag flips are audited and reversible. Every dangerous admin action has a documented rollback.
3. Migrations are backward-compatible with the running version (expand, migrate, contract), and are tested on a copy of the schema before release.

## 8. Process
1. Tests are written first and proven red. A guard is proven by a mutation check that **actually landed and was traversed**. Mutations are restored byte for byte. No mutation residue (`if (false)`, `&& false`, `true ||`) may reach main; a CI scan checks for it.
2. Money, auth, tenancy, vault and security PRs get **two independent reviews**. All other PRs get one review by someone other than the author.
3. Never merge red CI. Never merge into a red main. Watch main after each merge.
4. Verify every finding (review, audit or scanner) against the code or a test run before acting on it. Record each rejection with its evidence.
