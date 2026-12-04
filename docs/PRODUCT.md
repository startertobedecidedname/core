# Product

Global software for small businesses in any country. It runs under a brand that is not decided yet: the brand name, logo and colours are configuration (see ARCHITECTURE: Brand). The legal entity is a Delaware LLC.

## 1. Who it is for

| Business type | What they get |
|---|---|
| **Ordering**: restaurants, cafés, shops | Menu or catalogue with options and variants, a cart and checkout. A shareable link and QR code, plus table QR codes (dine-in). Pickup, dine-in, and delivery by the business itself. A kitchen display with smart ready-time quotes and order pacing; later, a driver mode for the business's own delivery staff with live tracking for the customer. |
| **Booking**: salons, mechanics, tutors, clinics | Services with duration and price, staff, time slots, deposits and reminders. Customers can reschedule or cancel by link. |
| **Online selling**: product shops | Products with variants and stock. Pickup, delivery by the business, or shipping at a flat rate the business sets. |
| **Marketplace** | Customers discover businesses by place, category and search, then order or book on the business's page. |

A business can combine types; a café, for example, can both take orders and sell beans online.

**Not in v1:**
- couriers, riders, taxis or any delivery network (only "the business delivers itself");
- carrier-calculated shipping rates or labels;
- loyalty programmes;
- wallets or stored value.

## 2. Principles
1. **One app for everyone, and the web always works.** There is one app (iOS and Android) for customers and businesses, in the class of the best commerce apps. Customers use it to discover, order, book, buy, track and reorder across every business. Business owners and staff switch the same app into business mode to run their business (orders, kitchen, bookings, catalogue, drivers, payments, reports). The app is never required: a customer can still open a link or scan a QR code and order, book and pay on the web as a guest, and an account only adds conveniences.
2. **The fee is always honest.** The platform's per-sale fee follows Q8: the business chooses whether customers pay it (shown inside the displayed prices wherever the law requires all-in prices, otherwise as its own line before payment) or the business absorbs it. It is never a surprise at checkout.
3. **Money goes straight to the business.** The customer pays through the business's own connected provider, in cash, or by bank transfer to the business. The platform never touches order money.
4. **Ten-minute self-signup.** No human approval is needed to start. Automated risk checks replace manual document review (see GUARDRAILS §6).
5. **Global by default.** Any currency, time zone, language, phone number and address format.
6. **Fast and beautiful on cheap phones over weak data.** See QUALITY: Performance budgets.

## 3. Revenue model
- **Subscription:** monthly, per business. Plans and prices come from a price book per currency, stored as data and never in code. New businesses get a **1-month free trial**. Launch price book: **US$29 per month** (converted per currency in the price book), plus the 8% service fee. Further plans (tiers) are defined in the price book after competitive research (see Q8).
- **Service fee:**
  - The rate is 8% by default and versioned as a platform setting.
  - It is added on top of every order and booking and shown to the customer.
  - The business collects it from the customer together with the order money (card, cash or transfer).
- **Monthly bill:**
  - At each billing period's close, the platform totals the fees accrued on all of that business's orders and bookings, across card, cash and transfer.
  - It charges that total, together with the subscription, to the **business's card on file**, using the platform's own billing account.
- **Later:** local billing alternatives for businesses without cards, such as bank transfer, mobile money and local processors (ROADMAP P5).
- **Failed charge:**
  1. The business gets a reminder at once.
  2. Automatic retries run during a grace period.
  3. When the grace period ends, the storefront stops taking new orders and bookings. Accepted ones still finish, and the dashboard stays open.
  4. Paying the bill resumes ordering at once.

### Fee rules (proposed defaults: each is a setting; the product lead confirms before launch)
- **Fee base:** everything the business charges for the order, minus the business's own discounts:
  - items and options;
  - the business's own delivery or shipping charge;
  - for a booking, the service price.
- Taxes and tips are excluded from the base; with tax-inclusive prices, the base is each line net of its extracted tax (ARCHITECTURE §4). Tips go 100% to the business.
- **Rounding:** the fee is computed once per order on the base total, rounded half-up to the currency's minor unit, and frozen on the order.
- **Accrual:**
  - The fee accrues when the business accepts the order, or when the booking is completed or a no-show fee is kept.
  - It is reversed in proportion to any refund.
  - When a business cancels a cash order after accepting it, the cancellation is counted and flagged as a fee-leakage signal.
- **Rate changes:** advance notice to businesses (period set by counsel). Never retroactive: an order keeps the rate it was placed with.

## 4. User journeys

### J1. Customer places an order (web, guest)
1. The customer scans the business's QR code, or a table QR code, or opens its link. The storefront loads in under 1 s and shows open or closed status in the business's time zone.
2. They browse the menu, open an item, pick options and variants, and add to the cart. Each tap responds instantly.
3. At checkout they:
   - choose the fulfilment the business offers (pickup / dine-in at table N / business delivery / shipping);
   - enter only what is needed: a name, plus a phone number (E.164) or an email for updates. A free-form address is asked only for delivery or shipping;
   - see the totals: items, the business's delivery charge, tax lines, the service fee line, an optional tip, and the total, in the business's currency;
   - choose a payment method the business offers: card through the business's own provider, cash, or bank transfer.
4. **If they pay by card:**
   1. A hosted payment form from the business's provider opens.
   2. After the customer pays, the order page shows "confirming payment" until the server has the provider's confirmation (webhook plus lookup).
   3. Only then does the order show as "paid" and reach the business as a paid order.
5. **If they pay by cash or transfer,** the order is placed as unpaid. For a transfer, the business's bank instructions and a reference are shown. The business marks the order paid.
6. The customer gets a confirmation by WhatsApp, email or SMS (in that order of preference, subject to consent and availability), with a tracking link.
7. The tracking page shows live status (accepted, preparing, ready, out for delivery by the business, completed) and the receipt.

### J2. Customer books an appointment (web, guest)
1. The customer opens the business link and picks a service, then a staff member or "anyone".
2. They see open slots in the **business's** time zone. If the device's time zone differs, a note says so.
3. They pick a slot and enter a name, plus a phone number or email.
4. They see the price, the service fee and any deposit.
5. If a deposit is required, they pay it through the business's provider. The booking is confirmed only when the server confirms the payment. A short hold keeps the slot during payment.
6. They get a confirmation, plus reminders 24 h and 2 h before the visit (configurable). Each message has reschedule and cancel links; the business's policy decides whether the deposit is refunded.
7. After the visit, the business marks the booking completed or no-show. The balance is paid at the business, by card link or cash.

### J3. Business signs up (target: live in 10 minutes)
1. The business owner signs up with email (magic link or passkey), Google or Apple. Signup does not use SMS codes.
2. They choose a business type or types, then enter the business details:
   - name and country; the currency, time zone, language, phone format and tax mode are pre-filled from the country and can be edited;
   - address (free-form), phone, and logo or cover photo.
3. They add a menu or price list in one of three ways:
   - **AI import:** photograph or upload a menu or price list. The AI drafts categories, items, prices, options and durations, and the business owner reviews and fixes the draft before publishing. Nothing is published without the business owner's review.
   - Manual entry.
   - A CSV file.
4. They set opening hours, or bookable hours for each staff member, plus the fulfilment options and tax rates.
5. They set up payments: connect a provider (J4), or switch on cash, bank transfer or both. At least one method is required.
6. They preview the storefront, then publish it. They get the link and QR codes to download or print, and the 1-month trial starts.
7. Automated risk checks run in the background (GUARDRAILS §6). A flagged business can be held before its first order is taken.

### J4. Business connects payments
1. The business owner goes to Dashboard → Payments → Connect, and picks a provider available for their country.
2. **OAuth providers (Stripe first):**
   1. They are redirected to the provider and signs in or creates an account there, then approves.
   2. They are sent back to the dashboard. The server exchanges the code and stores the connected account id (no secret, for Stripe Standard).
   3. The server checks the account's capabilities (can it take charges, in which currencies) and shows the status.
3. **Pasted-key providers (later):** the business owner pastes the keys into a form.
   - The keys go straight into the encrypted vault and are never shown again; only the last 4 characters are visible.
   - The server runs a test call before activating the provider.
4. The dashboard shows each connected method with its status: active, needs attention, or disconnected. If the provider revokes access, card checkout for that provider turns off at once, and the business is told.

### J5. Monthly bill
1. At each billing period's close (the business's anniversary date, in the business's time zone), the engine builds an invoice. It contains:
   - the subscription line;
   - one fee line per currency, with an order count and a fee total;
   - any reversals.
2. The invoice is visible in the dashboard as it builds up during the month ("fee so far this month"). There are no surprises.
3. The engine charges the business's card on file, off-session, through the platform's billing provider. The payment counts only on the provider's server confirmation.
4. **On success,** the business gets a receipt and an invoice PDF.
5. **On failure,** dunning runs, as in §3.

### J6. Free trial → paid
1. Day 0: the trial starts when the business publishes. Asking for a card at signup is a setting, off by default.
2. The trial is **fully free**: no subscription and **no 8% service fee** (customers see no service-fee line) until the trial ends (decided, Q2).
3. Reminders go out at trial end −7 days and −1 day, asking the business owner to add a card if there is none.
4. **At trial end with a card:** the first period starts, and the first invoice is charged at that period's end. Billing is **in arrears**: one charge at the end of each period for the subscription plus that period's service fees (decided, Q3).
5. **At trial end without a card:** ordering pauses, as in §3. Adding a card resumes it at once. Data is never deleted for non-payment. The retention policy applies.

## 5. Scope

### v1 (Phases 0–2 including 1b, plus 4 for the marketplace basics)
- Self-signup and onboarding, with AI menu and price-list import.
- Ordering storefront (web) with options, variants, cart, guest checkout, link and QR, and table QR.
- Pickup, dine-in, delivery by the business (radius or zones with the business's fee), and flat-rate shipping.
- Stock counts for online selling.
- Business dashboard (web): orders inbox, catalogue, hours, tax, payments, team, billing, and a home page with KPIs.
- Receipts and documents (`docs/RECEIPTS-AND-DOCUMENTS.md`): numbered, verifiable customer receipts, refund and booking documents in the customer's language, issued in the business's name as seller; thermal printing; platform invoices with a line-by-line fee statement and credit notes; daily and monthly business statements, CSV and accounting exports. v1 issues no fiscal documents: it labels receipts honestly and points customers to the business's own fiscal invoicing where a country requires it.
- Payments: Stripe Connect Standard; cash; bank transfer with instructions.
- Billing: subscription plus monthly fee, a card on file, dunning, and the trial.
- Messaging: WhatsApp Business Platform (templates), email and SMS, with consent.
- Booking: services, staff, schedules, slots, deposits, reminders, reschedule and cancel.
- i18n: the framework everywhere; English plus at least 2 more launch languages (product lead picks).
- Marketplace: basic discovery and search.
- Storefront and booking pages built to `docs/STOREFRONT-STANDARD.md` (ROADMAP P1-31 … P1-45, P2-11 … P2-13).
- **Kitchen display and smart quotes (Phase 1b, `docs/KITCHEN-AND-DISPATCH.md` v1):** a web kitchen display on any tablet or TV with station routing, bump and recall, colour by age, all-day counts, expo screen and printer fallback; prep times learned from the business's own history; an honest ready-time quote per order from its items and the current load; capacity limits and automatic throttling inside limits the business sets.

### Later
- **Delivery by the business's own staff (Phase 3, `docs/KITCHEN-AND-DISPATCH.md` v2):** a driver role and driver mode in the business app (assign, batch suggestions, route hand-off, proof of delivery by photo or PIN, cash collected), a dispatch board, a live tracking map for the customer, and a delivery zone editor. The platform employs no drivers and runs no delivery network.
- Kitchen and dispatch v3 (Phase 6): a pass photo and AI quality check, an ML quote model, multi-location driver sharing, staffing forecasts, automatic dispatch.
- Full marketplace with SEO city and category pages, reviews and customer accounts (Phase 4).
- More payment plugs:
  - by OAuth: PayPal, Square, Mercado Pago;
  - by pasted keys: Paystack, Razorpay, PowerTranz, M-Pesa and local mobile-money providers.
- Local billing rails for the platform fee (Phase 5).
- Fiscal and e-invoicing integrations per country through certified partners (Mexico CFDI, Brazil NFC-e/NF-e, India GST e-invoice, Kenya eTIMS and others; ROADMAP DOC-16 … DOC-22), each counsel-gated.
- Right-to-left languages, multiple locations per business, loyalty, a customer list or CRM, carrier shipping, POS integrations.

## 6. Open product questions
Build these as settings with the default shown, and do not block on them.
- **Q1.** Fee base and accrual point. Default: as written in §3.
- **Q2. DECIDED:** no 8% during the trial; the trial is fully free.
- **Q3. DECIDED:** in arrears, at period end, together with the fees.
- **Q8. DECIDED — plans (price book, data not code):**
  - Starter US$29/mo + 8% (one location: ordering, booking, selling, marketplace listing).
  - Growth US$79/mo + 5% (staff, up to 3 locations, custom domain, loyalty, marketing).
  - Pro US$199/mo + 2% (unlimited locations, API, no platform branding, priority support).
  - Fee payer: the business chooses per business — customer pays (always displayed INSIDE the shown prices where the law requires; see PRICING-RESEARCH.md) or business absorbs. Same rate either way.
  - Fee cap: about US$15 per order/booking (per-currency equivalent in the price book).
  - Regional price levels (subscription only; fee % unchanged): Level A 100% (US, UK, EU, Canada, Australia…), Level B ~65% (US$19/49/129: richer Caribbean, upper-middle LatAm), Level C ~35% (US$9/29/69: Nigeria, Ghana, Kenya, lower-income markets).
  - Display mode per country: "fee shown in every price" vs "separate line", chosen by country rules, never by the business alone.
- **Launch marketing regions (decided):** Caribbean and Latin America; Caribbean businesses in the US, Canada and UK; Africa (Nigeria, Ghana, Kenya); USA/UK general. The product itself works in every country.
- **Q4.** The grace-period length and retry schedule. Default: retries on days 1, 3 and 5; pause on day 7.
- **Q5.** Which launch languages and countries come after English.
- **Q6.** Whether tax applies to the service fee, and who is the seller of the fee service in each country. This needs counsel: the fee line shows no tax until counsel rules.
- **Q7.** The invoice currency when the billing provider does not support the business's currency. Default: USD at a recorded rate.
- **Q9.** Employee-monitoring rules for per-person kitchen and driver speed metrics and for pass-camera photos, per country. Default: per-person metrics off, pass camera off, until counsel clears a country.
- **Q10.** Retention of driver location and proof-of-delivery photos. Default: raw positions 72 hours, photos 30 days.
- **Q11.** Tax on the platform's own subscription and fee invoices to businesses, per country (EU VAT reverse charge and One Stop Shop, UK, India, Kenya, Nigeria, Ghana and others), and which business tax IDs must be collected. Needs counsel. Default: no tax line and the country marked "unconfirmed" until counsel rules.
- **Q12.** Legal retention periods for customer receipts, booking documents and platform invoices per country, and where a named buyer must be kept after an erasure request. Needs counsel. Default: 10 years for money documents, 3 years for booking notices.
- **Q13.** Tax base and tax structure (ARCHITECTURE §4). Build-time defaults until the product lead rules; the range, one mode per line and no compound tax are fixed rules of the build, not settings: a business discount reduces the taxed amount of the lines it applies to, split by each line's listed amount (the shown price times quantity, options included) with `allocate()`; the delivery or shipping charge is untaxed unless the business assigns it a rate, and the tax settings say so; a line's rates are all inclusive or all exclusive; compound tax (tax on tax) is not supported; a single rate is at most 100% (some excise taxes are higher).

## 7. Ecosystem
The marketplace, the public API and apps, and the partner integrations are specified in three documents. Their roadmap items are Phase E1 (`MKT-xx`), E2 (`API-xx`) and E3 (`INT-xx`) in `docs/ROADMAP.md`.
- **Marketplace** (`docs/MARKETPLACE.md`): customers discover businesses by place, category and search, then order or book on the business's own page and pay on the business's own provider. Guest checkout always works; optional passwordless accounts add history across businesses, favourites and saved addresses. Organic ranking can never be bought; ads (v3) are always labelled. Reviews come only from completed orders. Businesses are verified in tiers, and every badge is backed by a current check. One market per country. Phasing: v1 web directory, v2 consumer app, v3 ads.
- **Apps and API** (`docs/APPS-AND-API.md`): a versioned REST API with signed webhooks, OAuth apps with least-privilege scopes and protected customer-data levels, declarative storefront and checkout extensions (no third-party script on customer pages), and an App Store later. Payment plugs stay first-party. Every app has a kill switch.
- **Integrations** (`docs/INTEGRATIONS.md`): ranked by growth impact. Top five: regional payment plugs, WhatsApp catalogue and orders, Google order and booking links, on-demand delivery (Uber Direct, DoorDash Drive), and kitchen printers. It also lists the cross-cutting edge cases (sanctions, currency mismatch, outages, webhook storms, app leaks, ownership transfers and more).
- **Scope note:** on-demand courier integrations let a business book a third-party courier for its own orders. The platform still runs no delivery network (§1).

**Owner decisions raised by the ecosystem documents** (build the switch as a setting with the safe default; do not block):
- **OD-1.** Do marketplace-sourced orders carry a different fee? Default: no, same plan rate for every source (option A). Recommended later: a business-paid, capped fee on a new customer's first marketplace order (option B), decided with real data. No amount proposed. `docs/MARKETPLACE.md` §8.
- **OD-2.** Who holds the on-demand delivery partner account? Default and recommendation: the business's own account. `docs/INTEGRATIONS.md` §6.
- **OD-3.** App billing and revenue share. Default and recommendation at App Store launch: developers bill businesses directly, with no platform share; platform billing with a share (options R0 to R4) only after counsel. No amount proposed. `docs/APPS-AND-API.md` §8.
- **OD-4.** API and App Store availability by plan. Recommendation: App Store apps and first-party integrations on every plan; business API keys and custom webhooks on Pro (Q8). `docs/APPS-AND-API.md` §12.
- **OD-5.** Is the service fee reversed when a business loses a customer chargeback? Default: no (today's rule). Recommendation: reverse in proportion on a provider-confirmed lost dispute. `docs/INTEGRATIONS.md` §5.8.
- **OD-6.** Marketplace listing: default on with an opt-out once a business reaches tier V1 (recommended), or opt-in. `docs/MARKETPLACE.md` §14.
- **OD-7.** Ads pricing model and prices for v3. Decide with v3 data. `docs/MARKETPLACE.md` §7.2.


## Decisions — ecosystem (OD-1 … OD-6)
- OD-1: marketplace-sourced orders pay the same fee as any order (plan rate). No discovery surcharge at launch.
- OD-2: on-demand delivery (Uber Direct, DoorDash Drive, regional) uses the business's own partner account.
- OD-3: App Store revenue share: 0% for a developer's first month on the App Store, then 15%. Developers bill through the platform's app-billing API. Listing an app must be easy: self-serve developer signup, sandbox stores, clear docs, and a fast review.
- OD-5: the platform's fee is reversed in full on refunds and in proportion on partial refunds, and reversed on lost chargebacks.
- OD-6: marketplace listing is ON by default once a business is verified and published; the business can turn it off.
- Delivery order: PowerTranz (P5-06) and PayPal (P5-01) plugs move earlier, because card processors common elsewhere do not serve the Caribbean.

## Decision — tax rates in parts per million (3 Dec)
- Tax rates are integer parts per million: 8.875% = `88750`. Fees stay in basis points. ARCHITECTURE §4 has the formulas and rounding built on this unit; the open points are in Q13.

## Decision — one app (3 Dec)
- One app for iOS and Android, built with Expo, serving both sides:
  - **Customer mode** (default): marketplace home, search, nearby, a business's store (ordering, shop, booking), cart and checkout through the business's own provider, live tracking, order and booking history, receipts, one-tap reorder, saved addresses, favourites, notifications, per-business loyalty.
  - **Business mode** (for owners and staff, by role): live orders with sound, kitchen screens, bookings calendar, catalogue with camera AI import, driver mode, payments status, reports, billing. One account can be both a customer and a member of one or more businesses, and switches modes in one tap.
- The app ships with the public launch: Phase 3 runs in parallel with Phases 1 and 2, not after them.
- The web stays complete for both sides. Storefront links and QR codes never force an app download. A smart banner may offer the app.
