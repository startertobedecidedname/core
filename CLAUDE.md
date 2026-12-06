# CLAUDE.md: read this first, every session

This repository is the codename `platform`. The product's brand name is not decided and is configuration (`BRAND_NAME`). The documents in `docs/` are the only source of truth. You have no access to any other repository, machine or chat history, so do not assume any facts that are not written here. If the docs are silent on a **business rule** (a price, a fee base, a legal term), do not invent one. Build it as a setting with the safe default the docs name, and list the open question in your PR.

Order of authority when documents disagree: `docs/GUARDRAILS.md` > this file > `docs/ARCHITECTURE.md` > `docs/QUALITY.md` > `docs/PRODUCT.md` > `docs/ROADMAP.md`. Fix the contradiction in the same PR, or open an issue for it.

## Mission
1. Give any small business in any country a beautiful ordering, booking and online-selling page that customers use from a link or QR code, with no app needed.
2. Money goes straight from the customer to the business, through the business's own payment methods. The platform never holds customer money.
3. Revenue: a monthly subscription plus a service fee (8% by default) shown openly to the customer. The business keeps 100% of its price.

## Hard rules (summary; the full text is in `docs/GUARDRAILS.md` and wins)
- **Never hold, route or pool customer money.** Payments are made on the business's own provider account. The platform's only income is its own subscription and fee, charged to the business.
- **Credit a payment only on the provider's server-to-server confirmation.** That means a verified webhook plus a server-side lookup. Never credit from a browser redirect, a return URL, a client callback or anything the payer relays.
- **No raw card data ever touches our servers, logs or database.** Use hosted fields or hosted pages only.
- **Never double-charge and never silently drop a payment.** Every money write is idempotent. Every pending payment is reconciled until it reaches a final state.
- **S0/S1 money, auth, tenant-isolation and privacy findings are fixed immediately**, before any other work.
- **Tenant isolation:** every tenant-owned row carries `business_id`, and Postgres row-level security (RLS) is enforced. One business can never read or change another's data.
- **Privacy:** collect the minimum. No customer personal data in logs, errors, analytics, commit messages, PR bodies, issues or test fixtures that look real.
- **Append-only evidence:** audit logs, payment events, fee ledger entries, order status logs and consent records are never updated or deleted. Corrections are new rows.
- **No secrets in the repo.** Secrets live in the secret manager or the vault only. Gitleaks runs in CI and before every push.
- **The brand name is configuration.** Never hard-code a product name: read `BRAND_NAME` and the rest of the brand config from `packages/brand`. `platform` is the codename, used only in repo metadata and config defaults.
- **Production deploys, DNS changes and app-store releases happen only on the product lead's explicit go.**

## Quality bar
- At least Shopify-level smoothness: instant touch feedback and 60 fps.
- Storefront pages load in under 1 s on a cheap Android over weak data. The budgets are in `docs/QUALITY.md` and are CI gates.
- Edge-to-edge, clean layouts with no template look. Benchmark against the best products for *quality*, never copy their *look*.
- **Build real, not UI.** Never show a control unless a working backend path stands behind it. No dead taps, no settings that save and change nothing.
- Global from line one:
  - money as integer minor units with an ISO currency;
  - IANA time zones with DST;
  - every user-facing string through i18n;
  - E.164 phone numbers;
  - free-form international addresses;
  - per-business tax rates.

## Engineering process
1. **Pick one roadmap item** (`docs/ROADMAP.md`). Its dependencies must be merged first. Use one branch per item, named `p<phase>-<nn>-<slug>`.
2. **Tests first.** Write the failing test and run it to prove it is **red without the fix**. Then implement until it is green. For guards, run a mutation check too: break the guard, confirm that the named test turns red for that reason, then restore the guard byte for byte. Never weaken or skip a test to get green.
3. **Small PRs, one concern each.** A PR that mixes a refactor with behaviour is split.
4. **Reviews:**
   - Every PR gets a review by someone other than its author.
   - **Money, auth, tenant-isolation, vault and security changes need two independent reviews.** Reviewers get the diff, not the author's conclusion.
   - Verify each review finding against the code or a test run before acting on it. Record each rejection with its evidence.
5. **Local gate before every push, for each package you touched:** typecheck (`tsc --noEmit`), lint (the package's whole glob, tests included), the affected test suites and the census suite. A green test run alone is not enough.
6. **Never merge with red CI. Never merge into a red main.** Before merging, check that the latest main run is green.
   - Merge same-area PRs one at a time.
   - If another PR in the same area merged after your CI ran, merge main into your branch and re-run CI.
7. **After each merge, watch main's CI until it is green.** If main is red, the only allowed work is making it green.
8. **Commit identity:**
   - Author and committer: `Platform Engineering <engineering@platform.invalid>`.
     Set it with `git config user.name "Platform Engineering"` and `git config user.email engineering@platform.invalid`.
   - Every commit message ends with:
     ```
     Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
     ```
   - PR bodies end with:
     ```
     🤖 Generated with [Claude Code](https://claude.com/claude-code)
     ```
9. **The repo is private, but write as if it could leak.** Commits, PRs and issues never contain:
   - secrets, hostnames, IP addresses or keys;
   - personal data;
   - quotes from people, real prices or internal security details.
10. **No customer data in logs.** The logger redacts by allow-list (see `docs/ARCHITECTURE.md`, Observability).
11. **Provider facts come only from the provider's own official documentation.** This covers Stripe, PayPal, WhatsApp, every provider. Cite the doc page in the PR when you rely on a provider behaviour.
12. **Never call a failure "flaky" or "environmental" without proof.** Reproduce it under CI conditions or say "unexplained".

## Definition of done
An item is done only when all of these hold:
- [ ] Every acceptance criterion in its roadmap entry is met and demonstrated by a test.
- [ ] Red-first evidence is in the PR: the failing run before the fix and the passing run after it. Guards also have a mutation check.
- [ ] Typecheck, lint, tests, censuses, secret scan, licence check and the performance budgets all pass in CI.
- [ ] A new table is registered: it carries `business_id` plus an RLS policy, or it is listed as global with a reason. A new money column uses the money type. The census suites enforce both.
- [ ] Every user-facing string goes through i18n, with at least `en` and the pseudo-locale working.
- [ ] Every new setting or flag is read by the code. Every new UI control works end to end.
- [ ] Errors, empty states, loading states and offline/slow-network states are handled.
- [ ] Accessibility passes: labels, focus order, contrast, touch targets of 44 pt or more, and Reduce Motion.
- [ ] Docs are updated where the change alters a decision, an interface or a rule.
- [ ] The required reviews are approved. CI is green on the merge result. Main is green after the merge.

## Where things are
- `docs/PRODUCT.md`: what we build, the user journeys, v1 versus later scope, and open product questions.
- `docs/ARCHITECTURE.md`: the stack and every core design decision: tenancy, money, time, i18n, payments, vault, billing, jobs, observability and environments.
- `docs/GUARDRAILS.md`: the never-broken rules.
- `docs/SECURITY.md`: the security baseline (OWASP ASVS Level 2), what is built, and the SEC roadmap items that close the gaps.
- `docs/QUALITY.md`: the testing strategy, CI gates, censuses, review checklist and performance budgets.
- `docs/ROADMAP.md`: phases and PR-sized items with IDs, dependencies and acceptance criteria.
- `docs/STOREFRONT-STANDARD.md`: the quality bar and acceptance criteria for every customer-facing page (storefront, item sheet, cart, checkout, tracking, booking).
- `docs/KITCHEN-AND-DISPATCH.md`: the kitchen display, smart quotes, pacing, delivery by the business's own staff, tracking and kitchen analytics (v1 to v3).
- `docs/RECEIPTS-AND-DOCUMENTS.md`: customer receipts, booking documents, printed tickets, platform invoices and credit notes, statements and exports, fiscal mandates, document retention.
- `docs/ENGINEERING-LESSONS.md`: engineering mistakes to avoid, and patterns to keep.
