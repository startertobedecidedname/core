# Marketplace

The consumer marketplace is where customers find nearby businesses, then order or book on the business's own page. This document specifies it. Roadmap items are `MKT-xx` in `docs/ROADMAP.md` (Phase E1). The marketplace basics in Phase 4 (P4-01 to P4-06) stay as they are; the `MKT` items extend them.

Research date: **3 Dec 2026**. Every external fact cites its source. "Excerpt" means the official page was seen only as a search excerpt because a direct read was blocked. Excerpts are weaker evidence: check them again before relying on them in code.

The rules in `docs/GUARDRAILS.md` win over anything here. Most relevant: the platform never holds order money (§1), the platform is the controller of marketplace accounts (§3.4), nothing is fabricated (§5), and every signup is risk-checked (§6).

---

## 1. Principles

1. **The marketplace sends customers to the business's own page.** There is no separate marketplace checkout. An order or booking found through the marketplace is placed on the business's storefront, paid on the business's own provider, and belongs to the business like any other order.
2. **Guest still works.** A customer can browse, order and book from the marketplace without an account. An account only adds history, favourites, saved addresses and faster checkout.
3. **Organic ranking cannot be bought.** Neither the plan a business pays for nor its ad spend changes its organic position. Paid placements are separate slots, always labelled.
4. **Nothing fake.** No invented ratings, review counts, "popular" badges or "verified" labels. A badge appears only when a check ran against current evidence (GUARDRAILS §5.2).
5. **One price for the same item.** A customer sees the same item price and the same service-fee treatment whether they arrive from the marketplace or a direct link. Any marketplace charge, if one is ever decided (§8), is paid by the business, never added for the customer.
6. **Proportionate enforcement.** Delisting from the marketplace, holding orders and closing an account are separate actions. The lightest action that stops the harm is used first.

## 2. Benchmarks

| Benchmark | What we take from it | Source |
|---|---|---|
| **Uber Eats** | Marketplace orders cost the restaurant far more than direct orders: US marketplace delivery commission is 20%, 25% or 30% by plan, pickup 7% (or 10% without validated in-store pricing), while its own webshop charges only a 2.5% + $0.29 processing fee per order. Sponsored listings are "clearly labeled in the feed". Its merchant "Success Score" covers operations, menu photos and descriptions, ratings and packaging; higher tiers get "placement in special carousels". | https://merchants.ubereats.com/us/en/pricing/ ; https://www.uber.com/us/en/newsroom/sponsored-listings-restaurant-marketing/ ; https://merchants.ubereats.com/gb/en/success-score |
| **DoorDash** | Ads carry an "Ads" or "Sponsored" tag (its pages disagree; excerpt), are ranked by bid plus quality or relevance, and are paid per order. Marketplace commission is 15/25/30% by plan, pickup 6%; direct ordering pays only processing, about 2.9% + $0.30 (excerpt, may be dated). No official list of organic ranking factors was found; "Most Loved" status "does not introduce a separate ranking system". | https://help.doordash.com/en-us/advertising/article/overview-sponsored-listings ; https://merchants.doordash.com/en-us/products/pricing ; https://merchants.doordash.com/en-us/products/direct-overview ; https://help.doordash.com/en-ca/merchants/article/road-to-most-love-faqs |
| **Fresha** | A one-time marketplace fee on a **genuinely new client's first booking**, with a minimum and a cap. "The fee never applies to returning clients and any bookings from your website, direct links, Instagram and Facebook." From 1 Jan 2027 the fee is "based solely on where a client books", not on where the client first discovered the business. | https://www.fresha.com/help-center/knowledge-base/billing-and-fees/101357-about-the-marketplace-new-client-fee |
| **Booksy Boost** | 30% of a new client's first visit, capped at $100, tips excluded, 0% on later visits (US). | https://biz.booksy.com/en-us/features/boost |
| **Shopify Shop app** | Order tracking across stores, "follow stores", saved products and one sign-in across stores. "Shop has no marketplace fees"; paid Shop Campaigns are optional. Stores that meet the merchant guidelines are listed automatically. | https://help.shopify.com/en/manual/online-sales-channels/shop/customer-experience ; https://www.shopify.com/shop ; https://help.shopify.com/en/manual/online-sales-channels/shop |
| **Google local results** | Ranking uses relevance, distance and prominence. "There's no way to request or pay for a better local ranking." Strict rules on how a business represents itself, and a fake-engagement policy that bans paid reviews, review gating and conflict-of-interest reviews. | https://support.google.com/business/answer/7091 ; https://support.google.com/business/answer/3038177 ; https://support.google.com/contributionpolicy/answer/7400114 |

**What this means for us:**
- The market charges for *acquisition*, not for orders the business brought itself. Booking marketplaces charge only for new clients; delivery marketplaces charge a high rate on every marketplace order and a low one on direct orders.
- Paid placement is normal, but always labelled. Organic rank is never for sale (Google says so outright).
- Cross-store order tracking and one sign-in (Shop app) are the consumer features that make an account worth having.

---

## 3. Consumer accounts

### 3.1 Guest versus account
| Capability | Guest | Account |
|---|---|---|
| Browse, search, filter | Yes | Yes |
| Order and book on any business | Yes | Yes |
| Tracking link per order | Yes (tokenised link in the message) | Yes, plus the history page |
| Order history across businesses | No | Yes |
| Favourites, saved addresses | No (device-local only, no server copy) | Yes |
| Write a review | No: a review needs an account so it can be moderated and appealed | Yes, for its own completed orders |
| Marketing from a business | Only with explicit consent at checkout | Same, managed in one place |

An account is never required to complete an order or booking (PRODUCT §2, principle 1).

### 3.2 Sign-in (passwordless)
- **Methods:** email magic link, passkeys, Google and Apple (MKT-03). Passkeys are FIDO credentials, phishing-resistant, synced or device-bound (https://fidoalliance.org/passkeys/). No passwords anywhere.
- **Phone sign-in** (a code by WhatsApp, falling back to SMS) matters in markets where people do not use email. It is a per-market setting, **off by default**, because GUARDRAILS §2.7 forbids SMS OTP on open signup without guards. When it is switched on, it uses INT-18, with per-phone, per-IP and per-country limits and a daily spend ceiling.
- **Separate realm.** Consumer sessions and business-user sessions are different realms. A person who is both a business owner and a customer has two identities, which may share an email. A consumer token never reaches a dashboard route.
- **Minimum age:** set per market (the age of digital consent where it is higher than 13). The sign-up form asks for an age confirmation, never a date of birth (GUARDRAILS §3.1).

### 3.3 Claiming guest orders
- After sign-in, the customer may link past guest orders made with the same email or phone.
- Linking needs proof of control of that contact *now*: a code sent to it. Owning an email address years ago is not proof.
- The customer confirms each business before its orders are linked. Linking changes nothing for the business.

### 3.4 Order history across businesses
- Orders stay tenant rows under each business. A global `customer_order_index` projection holds only what the history page shows: business name, date, total, status and a link to the tracking page (MKT-04).
- It is written through the outbox when an order or booking is created or changes status, and is read under a customer RLS context. The marketplace role never reads tenant tables (ARCHITECTURE §3).
- A business never sees the customer's other businesses, favourites or history.

### 3.5 Saved addresses and favourites
- Saved addresses use the free-form address type (ARCHITECTURE §6). One is copied onto an order only when the customer chooses it for that order.
- Favourites are businesses (and, later, items). They are private. A business sees only an aggregate count, and only once the count is at least a threshold (setting), so that no single person can be identified.

---

## 4. Discovery

### 4.1 Location
- The customer's location comes from, in order: an address they type or pick, a saved address, or the browser's location with their permission. A coarse IP location is only used to pick the market and city; it is never stored against the customer.
- Precise location is used for the query and not stored (GUARDRAILS §3.1).
- Business locations are geocoded at publish (INT-16) and stored with PostGIS (ARCHITECTURE §1).
- **Delivery fit:** a business that delivers appears for "delivery" only if the customer's point is inside its radius or zones. Shipping-only shops appear for "ships to my country".

### 4.2 Categories
- A controlled taxonomy, held as data and translated through i18n: top-level verticals (food and drink, beauty and wellness, health, auto, home services, education, retail), then categories (for example, pizza, barber, dentist, tyre repair, tutoring), then tags (for example, halal, vegan, wheelchair access, women-only staff).
- A business chooses one primary and up to N secondary categories (setting). Catalogue moderation (P1-29) checks that the catalogue fits the categories, so that a pharmacy cannot list itself as a café.
- Dietary and service tags on items are the business's own claims. They are labelled as such, and a customer report can challenge them (§6.4).

### 4.3 Search
- **v1 engine:** Postgres full text plus trigram (ARCHITECTURE §1), searching business names, categories, tags, and item and service names from `public_listings` only.
- **Typo tolerance in many languages (MKT-07):**
  - Accent and case folding (for example "cafe" matches "café").
  - Trigram similarity for alphabetic scripts (Latin, Cyrillic, Greek, Arabic, Hebrew, Devanagari) handles one- and two-letter typos.
  - Scripts written without spaces between words (Japanese, Chinese, Thai) need character n-grams; word-based full text does not work for them.
  - A per-locale synonym and alias table (data): "barber" and "barbershop", "tyre" and "tire", local dish names.
  - Later: transliteration, so that a Latin-script query finds an Arabic- or Cyrillic-script name.
- **Quality is measured, not guessed.** A golden query set per launch locale, misspellings included, runs in CI. If Postgres cannot meet the bar, the change to a dedicated search engine goes through an ARCHITECTURE PR with evidence. That is a decision for that PR, not this document.
- **Queries are not stored with identity.** Search analytics keep the query text and market, with no account id, and drop queries that look like a phone number or email.

### 4.4 Filters
| Filter | Rule |
|---|---|
| Open now | Computed in **each business's** time zone, with hours that cross midnight, holiday exceptions and the "busy, pause new orders" state. Never computed in the viewer's time zone. |
| Pickup / delivery / dine-in / shipping | From the business's fulfilment settings, plus delivery fit (§4.1). |
| Bookable today / this week | From the availability engine (P2-03), cached per business for a short time. |
| Price level | 1-4, from the median item or service price against the category's median **in that market**, never across currencies. |
| Rating | Only businesses with enough published reviews to show a rating (P4-05). |
| Dietary and service tags | From the taxonomy (§4.2). |
| Verified business | Tier V2 or higher (§6.1). |
| Deals | A live business-funded deal exists (§7.3). |

### 4.5 Ranking signals (MKT-08)
Organic score = **relevance × fit × quality × availability**:
- **Relevance:** text match on name, category, tags and items. A category match beats an item-name match.
- **Fit:** distance for pickup and dine-in; inside-the-zone and the business's own delivery-time estimate for delivery.
- **Quality:**
  - rating, as a Bayesian average pulled toward the market's category mean, so that 2 reviews of 5 stars do not beat 400 reviews averaging 4.7;
  - acceptance rate, completion rate, and business cancellations;
  - unresolved support cases and upheld reports (§9, §6.4);
  - catalogue completeness (photos, descriptions, prices), capped so that it cannot outweigh service quality.
- **Availability:** open now or bookable soon; a paused business (dunning or "busy") drops out.

### 4.6 Fairness rules
1. **Plan and ad spend never enter the organic score.** A test proves that changing a business's plan does not move it (MKT-08). This also keeps us clear of differentiated-treatment rules (EU P2B Art. 7, below).
2. **Platform-controlled offers get no preference.** If the platform ever runs its own listings, they rank under the same score and the preference rules are published (P2B Art. 7).
3. **Chain cap:** one owner or chain can hold at most N of the top 10 organic results (setting).
4. **Transparency:** a public page explains the main ranking parameters and their relative importance in plain words, and says that paid placements exist and how they are marked. The EU P2B Regulation requires this toward business users (Art. 5), and the DSA requires the main recommender parameters in the terms (Art. 27). A census checks that every signal the scorer uses is on the page.
5. **A non-personalised option:** "sort by distance" or "sort by rating" needs no profile and is always available.
6. **Signals are robust to gaming:** ratings come only from verified orders (§5); acceptance and completion rates come from the order state machine, not from anything the business types.

Regulatory sources: P2B Regulation 2019/1150, Art. 5 (ranking parameters), Art. 6 (ancillary services) and Art. 7 (differentiated treatment) (https://eur-lex.europa.eu/eli/reg/2019/1150/oj/eng). It is still in force: a proposed repeal in the Digital Omnibus was removed from the European Parliament's draft report of 22 Jun 2026, and there was no final deal as of 20 Nov 2026 (https://www.europarl.europa.eu/legislative-train/spotlight-JD26/file-digital-package). DSA Art. 27 (https://eur-lex.europa.eu/eli/reg/2022/2065/oj/eng).

### 4.7 Cold start for new businesses
- A new business with no reviews shows **"New"**, not a rating and not zero stars (P4-05 already requires "no rating yet").
- **Exploration window:** for its first N weeks after reaching tier V1 (setting), a new business gets a bounded boost in the quality term, so that it appears on the first page for queries it matches well. The boost decays to zero and never lifts a poor relevance match.
- Early quality signals are pulled toward the market mean, so one bad first order cannot sink a business and one good order cannot float it.
- A new business's profile completeness (photos, hours, prices) counts from day one, which rewards a good setup.
- **Not a backdoor:** the boost needs tier V1 and no open risk hold (§6). Re-registering the same business to get a new boost is caught by the duplicate signals in §6.2.

---

## 5. Reviews and ratings

### 5.1 Who may review
- Only a signed-in customer with a **completed** order or booking at that business, within a window after completion (setting). One review per order or booking (P4-05, MKT-09).
- Members of the business (owner, managers, staff) cannot review it. Neither can accounts that share strong device or payment signals with those members.
- A review is for one location of a chain, not the whole brand (§12.4).

### 5.2 What is never allowed (law and policy)
- **US FTC Rule, 16 CFR Part 465** (in effect 21 Oct 2024) prohibits fake reviews, AI-written ones included (§465.2); incentives conditioned on a particular sentiment (§465.4); undisclosed insider reviews (§465.5); company-controlled "independent" review sites (§465.6); suppressing reviews by threats or false accusations (§465.7); and fake social-media indicators (§465.8). https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers
- **UK DMCC Act 2024, Schedule 20 para 13** (from 6 Apr 2025) bans fake or concealed-incentive reviews, publishing reviews misleadingly (for example removing negatives), and publishing reviews without "reasonable and proportionate steps" to prevent and remove fake ones. https://www.legislation.gov.uk/ukpga/2024/13/schedule/20 ; CMA guidance CMA208: https://www.gov.uk/government/publications/fake-reviews-cma208
- **EU Omnibus Directive 2019/2161:** how the trader ensures that reviews come from real buyers is material information that must be shown, and claiming reviews are verified without reasonable steps is banned. https://eur-lex.europa.eu/eli/dir/2019/2161/oj/eng
- **Google's fake-engagement policy** bans paid reviews "directly or in kind", review gating and conflict-of-interest reviews. Our review requests must be compatible, because businesses also collect Google reviews. https://support.google.com/contributionpolicy/answer/7400114

Therefore:
- **Review requests go to every customer** with a completed order, or to none. A business cannot choose to ask only happy customers (no review gating).
- **Rewards for reviewing** (if a business offers any) are the same whatever the rating, and the review shows that it was rewarded.
- **Negative reviews are never hidden** because they are negative. A business cannot pay, ask or threaten to remove one.
- **Every review list shows a verification statement**, per market: "Reviews come only from customers with a completed order on this platform."

### 5.3 Ratings display
- Stars from 1 to 5 plus optional text and optional photos. The average shows only once a minimum count is reached (P4-05); below it, "New" or "Not enough reviews yet".
- Ratings older than a window (setting) count for less, so that a business that improved is not stuck.
- The average and count only include published reviews, and they are recomputed on every publish or removal. No rounding up.

### 5.4 Moderation
- **On submit:** automated checks for personal data (phone numbers, addresses), slurs and threats, spam and links, and text unrelated to the business. A review that fails goes to a human queue, not to deletion.
- **Removal reasons** form a published list: illegal content, personal data, hate or harassment, spam, off-topic, conflict of interest, and proven fake. Each removal sends a statement of reasons to the author (DSA Art. 17), with an appeal (§6.4).
- **Business disagreement is not a removal reason.** The business's tool is a public reply.
- **Photos** go through image moderation and are shown only after it passes.

### 5.5 Business replies
- One public reply per review, editable, showing the business's name and the date.
- A reply cannot contain the customer's personal data or order details beyond what the review itself says. Replies go through the same automated checks.
- A reply can be reported like a review.

---

## 6. Trust and safety

### 6.1 Business verification tiers (MKT-10)

| Tier | Name | Checks that must pass | What it unlocks |
|---|---|---|---|
| **V0** | Signed up | Email verified; signup risk checks (GUARDRAILS §6.1) not failed | Build and preview the storefront. **Not listed** in the marketplace. Can take orders on its direct link once published and not held. |
| **V1** | Listed | V0, plus: phone verified; business address geocoded and inside the business's country; at least one payment method active; no open risk hold; catalogue moderation passed | Marketplace listing (default on, see OD-6). No badge. |
| **V2** | Verified business | V1, plus one **strong evidence** check that is current: (a) the connected payment provider reports the account as able to take charges, meaning the provider's own identity checks passed; or (b) a business-registry or KYB check through a provider (INT-17); or (c) ownership of the business's Google Business Profile confirmed through the Business Profile API (INT-02). Plus a minimum number of completed orders without upheld fraud reports. | "Verified business" badge, with a tooltip that names the check and its date. Eligible for promoted placements (§7.2). Transfer-only businesses can be listed (§6.2). |
| **V3** | Licensed | V2, plus a licence for a regulated category, checked by a person against the issuing body where possible, per country | Listing in a restricted category, **only where counsel has enabled that category in that country** (GUARDRAILS §6.2). |

Rules:
- **A badge means a check ran against current evidence** (GUARDRAILS §5.2). Each check has an expiry. When the provider later reports that charges are disabled, or a licence expires, the badge goes at once (time-travel test in MKT-10).
- Provider-based verification relies on the provider's capability report, read server-side (ARCHITECTURE §7, `getCapabilities`). It never relies on anything the business uploads or types.
- **EU markets: trader traceability.** Before listing a trader to EU consumers, the DSA (Art. 30) requires collecting the trader's name, address, phone and email, an identity document, payment account details, trade-register entry where one exists, and a self-certification that it offers only compliant products or services, and making best efforts to verify them. Art. 31 requires an interface that lets traders show the required information, and random checks against official databases of illegal products. https://eur-lex.europa.eu/eli/reg/2022/2065/oj/eng
  - This is a documented legal need for identity documents (GUARDRAILS §3.1). They are stored as vault secrets or with a KYB provider, never in normal tables, and are deleted on the retention timer.
  - DSA Arts. 19 and 29 exempt micro and small enterprises from the platform and marketplace sections, unless the platform is a very large one. Counsel decides whether the exemption applies to the company at launch; build the traceability checks anyway, behind the market flag.

### 6.2 Fake-business and scam detection (MKT-11)
A risk score from signals. The thresholds are data. A high score **holds orders** (the P1-29 hold state) and opens a review case. It never deletes anything, and the business keeps its dashboard.

| Signal | Why it matters |
|---|---|
| Account age, plus velocity of new businesses per device, IP, payment fingerprint and phone | Scam operators run many short-lived storefronts. |
| **Transfer-only or cash-only payment** with a new account | Bank transfer has no buyer protection. Rule: a business whose only methods are bank transfer is listed in the marketplace only from **tier V2**. |
| Catalogue photos matching another business's photos (perceptual hash) or stock imagery | Copied menus and product photos are a common fake-shop pattern. |
| Name or logo close to a well-known brand, or another listing in the same city | Impersonation and duplicate listings. |
| Prices far below the category median in that market | "Too good to be true" offers. |
| Address that geocodes to nothing, to a residential point for a restaurant claiming dine-in, or outside the country | Ghost kitchens are allowed; false addresses are not. Google's own Business Profile rules exclude virtual offices and remote P.O. boxes (https://support.google.com/business/answer/3038177). |
| Phone or bank details reused across unrelated businesses | Networks of fake shops. Compared only as hashes. |
| Customer reports "paid, nothing came", and support cases that are unanswered or unresolved | The strongest post-launch signal. |
| Provider signals: high dispute rate or capability removed | The provider has seen something we cannot. |

Every hold is audited with its reasons and goes through the statement-of-reasons and appeal process (§6.4).

### 6.3 Prohibited and restricted goods per country (MKT-12)
- **Data, never literals.** A `(country, category)` rule table with three states:
  - `prohibited`: cannot be published in that country;
  - `restricted`: off until counsel enables it for that country; then needs tier V3, the age gate and the business's licence;
  - `allowed`.
- The platform-wide prohibited list (GUARDRAILS §6.2) applies everywhere and beats any country rule.
- **The marketplace may be stricter than the storefront.** A category can be allowed on a business's own storefront but kept out of marketplace discovery (setting per market).
- **Catalogue moderation runs on publish and on edit** (P1-29). An edit that adds a prohibited item blocks that item, not the whole store.
- **Age-restricted goods** (alcohol, tobacco and vapes, and others) stay off until counsel enables them per country. When enabled:
  - signed-out customers see the listing but the item asks for an age confirmation before it can go in the cart;
  - the business confirms age at handover or delivery, and so does a delivery partner where its service supports it (`docs/INTEGRATIONS.md` §4);
  - the rules differ by country. In the UK, for example, the Licensing Act 2003 requires age verification at the point of sale rather than at delivery, according to a Home Office impact assessment (excerpt): https://assets.publishing.service.gov.uk/media/65b11c78f2718c000dfb1c83/Impact_Assessment_-_age_verification_consultation.pdf. Counsel confirms each country.

### 6.4 Reports, takedowns and appeals (MKT-13)
- **Report:** anyone, signed in or not, can report a business, an item, a review or a reply. Categories: scam or fraud, illegal or prohibited item, intellectual-property infringement, fake review, safety or health risk, wrong information, other. The form asks for an explanation and contact for a reply, and for a declaration of good faith on IP reports. This is the DSA Art. 16 notice mechanism.
- **Triage:** automated priority by category and by the reported business's risk score. Safety risks and scams first.
- **Actions, from lightest to heaviest:**
  1. ask the business to fix it (for example, wrong hours);
  2. remove one item or one review;
  3. delist from the marketplace (the storefront keeps working on its direct link);
  4. hold new orders (P1-29 hold state; accepted orders still finish);
  5. suspend the account.
  Termination of the account is a separate decision after a suspension, and data is kept under the retention policy, never deleted on the spot.
- **Statement of reasons** for every action (DSA Art. 17): the facts, the rule broken, whether automation was used, and how to appeal. The action cannot be saved without one (MKT-13 test).
- **Appeal:** free, open for at least 6 months after the decision, and decided by a person who did not take the first decision. It is never decided by automation alone (DSA Art. 20).
- **Repeat infringers:** a counted record per business. Thresholds for escalating actions are data.
- **Law enforcement and IP owners:** a separate verified intake path. Requests for personal data need legal process and go through counsel.
- **Transparency report** per period: reports received by category, actions by type, median time to action, appeals and their outcomes.

---

## 7. Promotions, featured placements, deals and loyalty

### 7.1 Principles
- Every paid placement is **labelled as an ad** in real time, says **who paid**, and offers "why am I seeing this" with the main targeting parameters (DSA Art. 26).
- No ads based on profiling of a person the platform is reasonably certain is a minor, and no extra data collection to find out (DSA Art. 28).
- No targeting by special-category data (health, religion and the like), even outside the EU.
- Paid placements never change organic positions (§4.6).

### 7.2 Featured and promoted placements (v3, MKT-20)
- **Surfaces:** a limited number of marked slots in search results and category pages, plus a "featured" carousel on city pages. Never more than a set share of the first screen (setting).
- **Eligibility:** tier V2 or higher, no open risk hold, and a rating at or above a floor where the business has a rating.
- **Relevance gate:** an ad only shows for queries and categories the business matches organically, so that a pizza place cannot buy the "dentist" results.
- **Billing:** spend accrues to the business's platform invoice in arrears, like the service fee, through the platform's own billing rail. It is platform revenue for an advertising service; no order money is involved.
- **Pricing model** (cost per click, per order or per slot, and the price) is an owner decision for v3 (OD-7). Benchmarks: DoorDash charges ads per order (excerpt, https://help.doordash.com/en-us/advertising/article/overview-sponsored-listings); Shopify's Shop Campaigns are pay-for-conversion (https://www.shopify.com/shop).

### 7.3 Deals (MKT-17)
- A deal is the business's own discount (P1-07), flagged to appear in the marketplace with its terms and end date (in the business's time zone).
- **Business-funded only.** The platform funds no customer discount, because it holds no money and cannot pay part of an order. A platform promotion, if ever wanted, can only be a credit against the business's platform invoice, decided separately.
- A deal's price is exactly what the pricing engine charges. A deal that has expired or sold out is gone from the listing before the customer can add it.
- "Was" prices must be prices the business actually charged before. The rule on what counts (for example, the EU's lowest price in the prior 30 days) is a per-market setting confirmed by counsel.

### 7.4 Loyalty (v2, MKT-18)
- **Per business only:** stamps or points earned at one business and redeemed only for that business's rewards.
- **No cash value**, no transfer between customers, no pooling across businesses and no expiry surprises. This keeps it clear of stored-value rules (PRODUCT §1 excludes wallets and stored value). Counsel confirms per market before launch.
- A refund reverses the points earned by that order.
- Loyalty is a Growth-plan feature (PRODUCT Q8). The customer sees their points with that business in their account.
- **Not recommended:** platform-wide points that work across businesses. Such points behave like a currency the platform owes, which conflicts with GUARDRAILS §1.1.

---

## 8. Marketplace orders versus direct-link orders

### 8.1 What we can know
- Every order and booking records its **source** (MKT-02): `direct_link`, `qr`, `table_qr`, `marketplace`, `marketplace_promoted`, an app, or an integration.
- The source comes from a **signed, expiring entry token** that the server mints when the customer enters from that surface. It is never taken from the request body, so neither the customer nor the business can change it.
- A forged or expired token falls back to `direct_link`, never to a costlier source.

### 8.2 Options (OD-1: owner decision; no prices are proposed here)

| Option | What it is | Benchmark | For | Against |
|---|---|---|---|---|
| **A. Same fee for every source** | The plan's service fee applies whatever the source. The marketplace is a free benefit of every plan. | Shopify Shop app: "no marketplace fees" | Simplest. Easy to explain. Every plan already includes the marketplace listing (PRODUCT Q8). | No revenue tied to the marketplace's acquisition value until ads (v3). |
| **B. New-customer acquisition fee, paid by the business** | A one-time extra fee on a customer's **first** order or booking at that business when it came through the marketplace, with a cap. Repeat orders, and every order from the business's own link or QR, pay only the plan rate. | Fresha new-client fee (from 2027, by where the client books); Booksy Boost (30% capped at $100, new clients only) | Charges only for value the business could not get alone. Familiar to salons and clinics. | Needs a robust "new customer" definition and anti-gaming rules. Extra billing line. |
| **C. Higher rate on every marketplace order** | All marketplace-sourced orders pay a higher rate than direct ones. | Uber Eats and DoorDash: 15-30% marketplace versus processing-only direct | Most revenue. | Pushes businesses to send customers to direct links instead. Hard to justify for repeat customers. Feels like the delivery apps that the product positions against. |

**Constraints on every option:**
- **Business-paid only.** The customer sees the same price and the same fee line whatever the source (§1, principle 5). A customer-visible surcharge for marketplace orders would make the marketplace look more expensive than the direct link, and in all-in pricing markets the shown price must already include every mandatory charge (`docs/PRICING-RESEARCH.md` §4a).
- **Price-book data, not code**, with a cap per order in the price book (as for the existing fee cap).
- **Never retroactive** (GUARDRAILS §1.9): an order keeps the rule it was placed under.
- **Reversed with refunds**, in proportion, like the plan fee.
- **Shown in the dashboard** per order, with the source, so that the business can check every charge.

**Recommendation:**
1. **Launch the v1 directory with Option A.** Build the source attribution (MKT-02) from day one so that the data exists, with every per-source rule set to "same as the plan rate".
2. **Revisit with real data** after the directory has run long enough to measure how many first orders the marketplace brings each business. If it brings meaningful new customers, adopt **Option B**, business-paid and capped, attributed by where the customer booked (as Fresha moves to in 2027), not by first discovery.
3. **Do not adopt Option C.**

The final model and any amount are for the owner (OD-1). MKT-21 builds the switch only after the decision.

### 8.3 Attribution edge cases (for Option B if chosen)
- A customer finds the business on the marketplace, then orders later through a QR code at the counter: the order's source is `qr`. Attribution follows the order's own entry, not history.
- "New customer" means no completed order or booking at this business with the same verified contact or account in the look-back window (setting). A guest who used a different email is a new customer; that is accepted, because it errs in the business's favour only when the customer chooses so.
- A business cannot mark a marketplace customer as "already mine" to avoid the fee. It can show evidence in a billing dispute, which a person reviews.

---

## 9. Customer support flows (MKT-14)

The business is the seller. The platform is the venue and the software. The consumer terms say this in plain words.

1. **Contact the business.** Every tracking page has "Contact the business", which opens the business's chosen channel (WhatsApp, phone or email) and a structured "problem with my order" form.
2. **Case.** The form opens a case in the business's inbox, linked to the order, with a response clock (setting). The customer sees the case status on the tracking page.
3. **Refund.** Refunds are made only by the business, through the original payment method on its own provider (GUARDRAILS §1.10, P1-27). For cash orders, the business records a cash refund. The platform has no refund button for order money and never refunds from its own funds.
4. **Escalation to the platform.** If the business does not respond within the limit, or the customer disputes the outcome, the case escalates to platform support. Platform actions are: a warning to the business, a ranking demotion (signal in §4.5), delisting, or an order hold (§6.4). The platform can also give the customer the business's published contact details and, for card payments, explain that the customer's card issuer has a dispute process.
5. **Card disputes (chargebacks).** These happen between the customer, their bank and the business's provider. The platform's role is to let the business export the order evidence (receipt, status log, delivery proof) for its provider. The effect on the platform's service fee is an owner decision (OD-5, in `docs/INTEGRATIONS.md` §5.8).
6. **Business gone.** If a business closes for good with open orders or bookings, the platform contacts it, delists it at once and holds new orders. Customers with open orders are told to contact their card issuer or the business; the platform says plainly that it cannot refund order money.
7. **Safety issues** (food poisoning, harassment, unsafe service) skip the business step and go straight to the platform's trust queue, with a path to the relevant authorities where the law requires it.

Case messages are stored as tenant data under the business, readable by the customer through their token. They never contain card data (census), and personal data in them is never logged.

---

## 10. SEO (MKT-16)

**Ownership:** SEO on the business's own storefront page (server HTML, `LocalBusiness` JSON-LD without review markup, canonical, `noindex` rules, per-business sitemap, slug redirects) is P1-41 and `docs/STOREFRONT-STANDARD.md` §9. MKT-16 adds the marketplace layer: city and category pages, the sitemap index per market, structured data for booking services, and the rules below that tie the two together. Where they overlap, P1-41 is the source and this section must agree with it.

### 10.1 Indexable pages
- **Business pages:** the storefront page (`/[slug]`, or the business's custom domain on Growth and Pro) is the **one canonical URL** per business. Marketplace cards link to it. The marketplace never publishes a second, competing page for the same business.
- **City and category pages** (P4-03): for example "pizza in Lisbon", in every launch locale, with `hreflang`.
- **Item pages** for online-selling businesses, where the catalogue is large enough to be useful.

### 10.2 Not indexed
- Search result pages and filtered views (`noindex, follow`).
- Businesses below V1, held or suspended businesses, and businesses closed for good (`noindex`, and removed from sitemaps within one regeneration).
- Thin pages: a business with fewer than N items or services (setting).
- Checkout, tracking, account and dashboard pages (`noindex` and blocked in `robots.txt`).

### 10.3 Structured data (JSON-LD)
- **Type:** the most specific `LocalBusiness` subtype that fits, for example `Restaurant` (a `FoodEstablishment`, itself a `LocalBusiness`), `HairSalon`, `Dentist` or `AutoRepair`. https://schema.org/LocalBusiness ; https://schema.org/FoodEstablishment ; https://schema.org/Restaurant
- **Google's local business guidance:** `name` and `address` are required. Recommended: `geo`, `openingHoursSpecification`, `menu`, `servesCuisine`, `priceRange`, `telephone`, `url` and `department` for departments within a business. https://developers.google.com/search/docs/appearance/structured-data/local-business
- **Menus and services:** `hasMenu` (which supersedes `menu`) with `Menu` sections and items, and `acceptsReservations` where booking is on. Services as `Service` with `Offer` prices in the business's currency. https://schema.org/Menu ; https://schema.org/Service ; https://schema.org/Offer ; https://schema.org/OpeningHoursSpecification
- **Opening hours** come from the business's local wall-clock rules, never converted to the viewer's time zone.
- **Reviews:** Google's review snippet rules say that when an entity controls the reviews about itself, its `LocalBusiness` or `Organization` pages are not eligible for review stars, even through an embedded widget (https://developers.google.com/search/docs/appearance/structured-data/review-snippet). Google's local business guidance allows `aggregateRating` and `review` for sites that review *other* businesses (link above).
  - **Rule:** on the business's own storefront page and custom domain, **do not emit** `AggregateRating` or `Review` markup.
  - On marketplace city and category pages, where the platform shows reviews of many businesses, markup may be emitted. Re-check Google's guidance in the MKT-16 PR before shipping it.
  - Never mark up ratings that are not shown on the page, and never for a business below the minimum review count.

### 10.4 Sitemaps, speed and links
- One sitemap index per market, split by type, regenerated when listings change (P4-01's projection drives it).
- City and category pages meet the storefront budgets (P4-03, QUALITY §6). Speed is part of search quality.
- Outbound links from businesses to their own social profiles are allowed; links in reviews are not.

---

## 11. Privacy

### 11.1 Roles (GUARDRAILS §3.4)
- For a **consumer account** (profile, favourites, saved addresses, the history index, reviews), the **platform is the controller**.
- For **order and booking data** held under a business, the **business is the controller** and the platform is its processor.
- When a signed-in customer places an order, the contact and address they choose are copied to the business for that order. Counsel confirms whether this is a controller-to-controller disclosure in each market; the consumer privacy notice says it plainly either way.

### 11.2 What a business may see
| Data | Direct-link order | Marketplace order |
|---|---|---|
| Name, and the phone or email given for updates | Yes | Yes (the same; the customer gives it to the business at checkout) |
| Address | Only for delivery or shipping | Same |
| Order history with **this** business | Yes | Yes |
| The customer's account email, if the customer gave a phone number instead | No | No |
| The customer's orders at other businesses, favourites or saved addresses | No | No |
| Whether the customer has an account | No | No |
| The order's source (direct, QR, marketplace) | Yes | Yes |
| Aggregate counts (favourites, marketplace views) | Above a minimum count only | Same |

**Masked contact (later):** relaying calls and messages through masked numbers, as delivery marketplaces do, would hide the customer's contact from the business. It costs per message and adds a partner. It is not v1; revisit if customers ask for it.

### 11.3 Marketing consent
- **Per business, per channel**, recorded in `consent_records` (append-only), off by default (GUARDRAILS §3.6). Consent to one business is never consent to another.
- **The platform's own marketing** to consumers needs its own separate consent.
- A withdrawal takes effect at the next send, including in synced tools such as Mailchimp or Klaviyo (INT-12): their unsubscribe webhooks write a withdrawal row here.

### 11.4 Rights requests (MKT-15)
- **Rights:** access, correction, deletion, restriction, portability and objection under GDPR Arts. 15-22, answered "without undue delay and in any event within one month", extendable by two further months (Art. 12(3)) (https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng). Under the CCPA/CPRA: know, delete, correct, opt out of sale or sharing, and limit use of sensitive data. Acknowledge within 10 business days and answer within 45 calendar days (extendable by 45); opt-out requests within at most 15 business days; opt-out preference signals such as Global Privacy Control must be honoured (https://cppa.ca.gov/faq.html). Brazil's LGPD (Art. 19) requires a simplified confirmation immediately and a full answer within 15 days (excerpt: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm).
- **The strictest deadline applies everywhere** where it is practical: the self-serve portal answers access and export at once, and deletion runs within days.
- **Account deletion:**
  1. Platform-controlled data is erased or anonymised (GUARDRAILS §3.5). Append-only evidence keeps only what the law requires, with personal fields tombstoned.
  2. Orders under each business are unlinked from the account.
     Receipts and other money documents follow the retention and erasure rules of DOC-14 (`docs/RECEIPTS-AND-DOCUMENTS.md`; PRODUCT Q12).
  3. The customer can choose to send an erasure request to each business they ordered from. Each business is told in its dashboard. As the platform is the processor, it erases on the business's instruction; a default instruction (erase once the business's legal retention ends) is part of the business agreement, for counsel.
- **Global Privacy Control** is honoured as an opt-out of sale and sharing where the law gives it that effect, and as a signal to switch off non-essential tracking everywhere.
- **Cookies and analytics:** strictly necessary cookies only by default. Analytics and ads measurement need consent where the law requires it (EU, UK and others), and are off until given.
- **Apps and integrations** get customer data only under the protected-data rules in `docs/APPS-AND-API.md` §4, and must handle forwarded rights requests.

---

## 12. Multi-country

### 12.1 Markets
- **The unit is the country** (a "market", MKT-01). A business is listed in its own country's market. Regions (for example, a group of small island countries) can share one marketplace front page while each country keeps its own legal flags.
- Each market has: an enabled flag, default locales, legal flags (EU platform rules, all-in price display, review-verification text, minimum consumer age, ad rules), currency display rules, and the restricted-category table (§6.3).
- **URL scheme:** one domain with a market and locale path, for example `/pt-pt/lisboa/restaurantes`, with `hreflang` between locales. Country domains are a later option. This is a recommendation; the domain choice belongs with the brand decision.

### 12.2 Currency
- Every business has one currency (ARCHITECTURE §4). Listings, deals and checkout show **the business's currency only**.
- **No currency conversion at checkout.** An optional "about X in your currency" hint for travellers is labelled as an estimate, uses a recorded rate with its source and time, and is off by default.
- Price levels (§4.4) are computed within a market and a currency, never across.

### 12.3 Language
- UI strings follow the viewer's locale (ARCHITECTURE §6). Business content (names, descriptions, menus) stays in the business's language.
- Machine translation of business content is later. It is labelled as machine-translated with a "show original" toggle, and it never translates prices, allergens or legal text without the business's review.
- Search runs in the business content's language and the viewer's language (synonyms per locale, §4.3).

### 12.4 Chains and multi-location businesses
- Each location is its own listing, with its own hours, zones, reviews and rating, grouped under the brand on a brand page. A rating is never shared across locations.
- The chain cap in ranking (§4.6) applies across all locations of one owner.
- A chain that spans countries is several businesses, one per country and currency, linked by a brand. See `docs/INTEGRATIONS.md` §5.11.

### 12.5 Cross-border
- A customer abroad can browse any enabled market and order from it (tourists). Phone numbers are entered in E.164 with any country code.
- Online-selling businesses can choose the countries they ship to, and appear in "ships to my country" results in those markets. Customs and duties are the business's responsibility, shown as a notice; the platform does not calculate them in v1.
- **Sanctions:** the marketplace is not served to, and businesses cannot sign up from, comprehensively sanctioned countries and regions (`docs/INTEGRATIONS.md` §5.1).

---

## 13. Phasing

| Phase | Scope | Roadmap |
|---|---|---|
| **v1: web directory** | Markets, public listings, search and geo, filters, ranking with fairness and cold start, city and category pages with SEO, consumer accounts (passwordless), order history, favourites, saved addresses, verified-order reviews, verification tiers, scam signals, restricted goods, reports and appeals, support cases, privacy portal, deals, source attribution. Fee: Option A (§8). | P4-01 to P4-06; MKT-01 to MKT-17 |
| **v2: consumer app** | Expo app with the same features, push for order status, passkeys and phone sign-in where the market allows it; per-business loyalty. | MKT-18, MKT-19 |
| **v3: ads** | Promoted placements and featured carousels, labelled and billed on the platform invoice. Possibly the acquisition fee (OD-1). | MKT-20, MKT-21 |

**Gates between phases:**
- v1 → v2: the v1 directory meets its search golden-set bar and storefront budgets in the launch markets, and the T&S queues meet their response targets.
- v2 → v3: enough organic traffic that ads do not crowd out organic results, and the ad-labelling and targeting rules are reviewed by counsel for each market.

---

## 14. Owner decisions raised here

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| **OD-1** | Do marketplace-sourced orders carry a different fee? Options A, B, C in §8.2. | Launch with **A**. Collect attribution data. Revisit **B** (business-paid, new customers only, capped) with real data. Do not adopt C. No amount is proposed. | MKT-21 |
| **OD-6** | Is a business listed in the marketplace by default once it reaches V1, or must it opt in? | **Listed by default, with an opt-out** in settings. The Shop app lists eligible stores automatically (https://help.shopify.com/en/manual/online-sales-channels/shop). | MKT-10 default |
| **OD-7** | Ads pricing model for v3 (per click, per order or per slot) and its prices. | Decide with v3 data. Per-order pricing aligns the platform with the business's results (DoorDash's model). | MKT-20 |

Owner decisions OD-2 to OD-5 are in `docs/INTEGRATIONS.md` §6 and `docs/APPS-AND-API.md` §12. All of them are listed together in `docs/PRODUCT.md` §7.
