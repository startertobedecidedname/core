# Storefront standard

The bar every customer-facing page must clear: the ordering storefront, the item sheet, the cart, checkout, the tracking page and the booking pages. It turns "beautiful, fast, honest" into decisions and testable acceptance criteria. Roadmap items that build each part are named in §13.

**Authority.** This file sits beside `PRODUCT.md`. Where it disagrees with `GUARDRAILS.md`, `ARCHITECTURE.md` or `QUALITY.md`, those win; fix this file in the same PR.

**Benchmark rule.** We match or beat the *quality* of the best delivery-app store pages, commerce themes and restaurant ordering sites. We never copy their look, layout signatures, names or copy. Our design comes from our own tokens (`packages/ui`) and passes an independent design critique (P0-16, P1-45).

---

## 1. What the benchmarks do (cited facts)

Research date: 3 Dec 2026. Vendor statistics are self-reported by the vendor and are quoted only as signals.

| Topic | Benchmark fact | Source |
|---|---|---|
| Item photos | A delivery marketplace reports item photos lift monthly sales by up to 44% (its own 2022 study of 15,000+ small restaurants). | https://merchants.doordash.com/en-ca/learning-center/photos |
| Photo crops | Photos should be landscape and survive a 1:1 thumbnail crop with the item centred; vertical shots lose detail. | https://help.doordash.com/en-nz/merchants/article/photos-terms-glossary |
| Descriptions | The same marketplace reports descriptions on at least half the menu lift sales by over 6%. | https://merchants.doordash.com/en-us/learning-center/menu-quality-tips-to-improve-restaurant-ranking |
| Dietary labels | Sensitive labels (gluten-free, vegan) are suggested by ML and must be **confirmed by the merchant** before customers see them; store-level labels distinguish "friendly" from "dedicated". | https://help.doordash.com/en-us/merchants/article/how-to-manage-food-and-store-labels-in-merchant-portal |
| Customer photos | Only verified recent buyers may upload item photos, and each is reviewed before use. | https://www.uber.com/en-AU/blog/customer-photos |
| Fees | Fees are broken down "upfront in the order process". | https://www.uber.com/gb/en/blog/understanding-fees-and-arrival-time/ |
| Scheduled orders | Orders can be scheduled up to a week ahead; restaurants can opt out. | https://www.uber.com/gb/en/newsroom/ubereats-scheduled-orders/ |
| Scheduled orders | Restaurant ordering sites let guests order for now or later, with a cap on days ahead, including outside ordering hours. | https://doc.toasttab.com/doc/platformguide/adminSettingsForScheduledOrders.html |
| Time slots | Quote times and guest-facing slots use 15-minute increments. | https://support.toasttab.com/en/article/Managing-Your-Quote-Time-Strategy |
| Featured / popular | Up to 3 featured items at the top of the menu page, plus a popular-items toggle. | https://support.toasttab.com/en/article/Toast-Online-Ordering-Pro-Menu-Page-Configuration |
| Upsells | Suggested items appear in the cart, chosen by an algorithm; one tap adds. | https://support.toasttab.com/article/Online-Ordering-Menu-Item-Upsell |
| Guest checkout | Guests choose express checkout with an account or "checkout as guest". | https://support.toasttab.com/article/Online-Ordering-FAQ |
| Unavailable items | Customers set a per-line preference (substitute, contact me, refund) for out-of-stock items. | https://help.doordash.com/en-au/consumers/article/what-are-customer-substitution-preferences |
| Delivery zones | Zones by radius or postal code, up to 10 per location, each with its own fee and minimum; overlapping zones charge the lowest fee. | https://help.shopify.com/en/manual/fulfillment/setup/delivery-methods/local-delivery |
| Sticky header | A leading commerce theme uses a *partial* sticky header that appears on scroll-up to save vertical space. | https://help.shopify.com/en/manual/online-store/themes/theme-support/theme-support-customization |
| Theme bar | Theme-store themes must average Lighthouse performance ≥ 60 and accessibility ≥ 90, with 24×24 px targets, 4.5:1 text contrast and visible focus. | https://shopify.dev/docs/storefronts/themes/store/requirements |
| Rendering | A delivery web app was rewritten for server-side rendering and code splitting to improve speed. | https://eng.uber.com/uber-eats-com-web-app-rewrite/ |
| LCP image | A storefront platform removed lazy-loading and transitions from the first image and added `fetchpriority="high"`: LCP "good" share 57% → 96%, mobile conversion +8.9%. | https://web.dev/case-studies/nuvemshop |
| Web vitals | "Good" = LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 at p75. Our budgets (QUALITY §6) are stricter. | https://web.dev/articles/vitals |
| Booking deposits | Deposits per service, fixed or percentage; multiple deposits combine into one charge; the cancellation policy shows in the booking flow. | https://squareup.com/help/gb/en/article/8096-deposits-on-square-appointments ; https://squareup.com/help/us/en/article/5493-set-a-custom-cancellation-policy-with-square-appointments |
| What we beat | Free ordering widgets embedded in a restaurant's own site (for example GloriaFood) set the floor, not the bar. | https://www.gloriafood.com/pricing |

---

## 2. Decisions

| # | Decision |
|---|---|
| D1 | **One storefront, many modes.** A business page at `/{slug}` serves ordering, booking and selling. The modes a business offers appear as a fulfilment switcher (pickup, delivery by the business, dine-in, shipping) or a booking entry, never as separate sites. |
| D2 | **Server-rendered menu, client islands only where needed.** The header, info strip, category nav and full menu are server-rendered HTML (React Server Components). Client JS is limited to the item sheet, cart, nav scroll-spy and live updates. |
| D3 | **Photos are optional and the page must look finished without them.** Cards have a designed text-only layout. AI is never used to generate item photos shown as real food. |
| D4 | **Every number shown is real.** Ratings, "popular", prep times and fees come from data. No fake scarcity, no countdowns, no "N people are viewing", no pre-ticked add-ons (GUARDRAILS §5). |
| D5 | **Fees are visible before the cart.** Delivery fee, minimum order and the service fee rule are in the info strip; checkout always shows the service fee as its own line before payment (GUARDRAILS §1.9). Per-country display mode (fee inside prices vs. separate line, PRODUCT Q8) comes from the pricing engine; the storefront renders what the engine returns and never computes money itself. |
| D6 | **The server quote is the only truth.** The cart shows client-side estimates for speed, then reconciles with the server quote (P1-07). A difference is shown to the customer explicitly, never silently applied. |
| D7 | **ETA is honest.** The shown ready or arrival time comes from the quote engine (business base prep time in Phase 1; learned smart quotes in Phase 1b, `KITCHEN-AND-DISPATCH.md`). When the kitchen is busy the time gets longer and the page says so. |
| D8 | **Guest first.** Checkout never requires an account (PRODUCT §2). Accounts (Phase 4) only add history and favourites. |
| D9 | **One currency per business.** Prices are always in the business currency, formatted for the viewer's locale. No converted "approximately" prices in v1: the card issuer converts, and an estimate we cannot honour is a misleading claim. |
| D10 | **No third-party scripts on the storefront** (analytics, chat, pixels) except the payment provider's hosted element, loaded lazily at checkout. |
| D11 | **Accessibility is WCAG 2.2 AA, with our stricter 44 px touch targets** (CLAUDE.md Definition of done). |

---

## 3. Page anatomy (ordering)

Top to bottom on a 390 px viewport. Desktop (≥ 1024 px) uses the same order with the category nav as a left rail and the cart as a right column.

| # | Block | Must have | Must not |
|---|---|---|---|
| 1 | **Cover** | Edge-to-edge cover image in a fixed aspect box (16:9 on mobile, 3:1 on desktop), ≤ 60 KB AVIF/WebP, `fetchpriority="high"`, never lazy. A designed fallback (brand colour field + name) when there is no cover. | Text baked into the image; carousels; video. |
| 2 | **Identity** | Logo (square, fixed box), business name (the page `h1`), cuisine or category line, address line linking to maps. | More than 2 lines before the info strip. |
| 3 | **Info strip** | Open/closed status in the business time zone ("Open until 22:00", "Opens tomorrow 08:00"); the ETA for the current mode ("Ready in 15–20 min", "Delivery 30–40 min"); delivery fee and minimum for the customer's zone (or "from" values before an address is known); rating only per §8; a "Details" sheet with full hours, holiday exceptions, address, phone, fee rules and policies. | Hidden fees; rating stars with no data; ETA that ignores load. |
| 4 | **Fulfilment switcher** | Segmented control of the modes the business offers. Delivery asks for the address first and immediately says whether it is in a zone, the fee and the minimum. Dine-in is locked to the table when opened from a table QR. ASAP vs. "Schedule" toggle when scheduling is on. | Letting a customer build a cart for a mode that then fails at checkout. |
| 5 | **Notices** | Paused, closed, busy or "ordering resumes at" banners from real state. Busy banner when the quote is extended (P1B-07). | Marketing banners above the menu in v1. |
| 6 | **Category nav** | Sticky horizontal chips (mobile) / left rail (desktop); scroll-spy highlights the visible section; tap jumps with a smooth scroll (instant under Reduce Motion); search button filters items in place. Partial-sticky: the page header hides on scroll-down, the category nav stays. | Covering focused content (WCAG 2.4.11): sections use `scroll-margin-top` equal to the sticky height. |
| 7 | **Featured** | Up to 6 business-picked items as large cards (photo-led if photos exist). | Paid placement; anything not chosen by the business. |
| 8 | **Popular** | Up to 6 items computed from accepted orders in the last 28 days, shown only when at least 10 distinct orders back the list (setting). | The label "Popular" on anything not computed. |
| 9 | **Menu sections** | Each category as a section (`h2`), item cards in a list (mobile) or 2–3 column grid (desktop). Sold-out items stay in place, greyed, with a text label. | Infinite scroll; pagination for menus under 500 items. |
| 10 | **Cart bar / drawer** | Sticky bottom bar on mobile: "View cart · 3 items · €24.50". Opens the cart sheet. Desktop: persistent right column. | Covering the last menu item (page has bottom padding equal to the bar). |
| 11 | **Footer** | Business legal name, policies, "Report this business", brand link (hidden on plans without platform branding, PRODUCT Q8). | Links to other businesses (marketplace is a separate surface). |

### 3.1 Item card
- Name (2 lines max, then ellipsis), description (2 lines, full text in the sheet), price (or "from" price when options change it), dietary icons with accessible names, photo on the inline-end side in a fixed 1:1 box when present.
- States: available, sold out ("Sold out today" / "Back at 17:00"), hidden (not rendered), limited stock ("3 left" only when stock tracking is on and the count is real).
- The whole card is one button (≥ 44 px tall) that opens the item sheet; a separate "+" quick-add appears only for items with no required options.
- Press feedback ≤ 100 ms (QUALITY §6).

### 3.2 Item detail sheet
Bottom sheet (mobile) or centred dialog (desktop), deep-linkable at `/{slug}?item={id}` (the URL updates; Back closes the sheet).

| Element | Rule |
|---|---|
| Media | Photo in a fixed aspect box; no layout shift while it loads. |
| Text | Full name, description, dietary and allergen tags (§5), prep note if the business set one. |
| Option groups | Ordered as the business sets. Each group shows "Required" or "Optional", and "Choose 1", "Choose up to 3" or "Choose 2–4" from min/max. Single choice → radio group; multi → checkboxes with steppers when an option can repeat. Nested groups are one level deep (an option can open its own group, e.g. "Side → choose sauce"). Price deltas shown per option. |
| Validation | The add button stays enabled; tapping it with an unmet required group scrolls to and announces the first unmet group (`aria-live`). Server validation (P1-02) is the authority. |
| Quantity | Stepper, 1 to the business max (default 99), respects real stock. |
| Special instructions | Optional free text, off by default per business, 140 characters, with the business's own hint ("No allergy requests here, please call us"). Never used for paid modifications. |
| Goes well with | Up to 3 paired items (§4.3). |
| Add button | Sticky at the sheet bottom: "Add 2 · €18.00", live total including options × quantity. |
| Edit | Opening a cart line re-opens the sheet with its selections and "Update". |

---

## 4. Behaviour

### 4.1 Sold-out / 86 handling
- Item- and option-level availability with three durations: **until end of business day** (business time zone), **until a time**, **indefinitely**. Option sold-out hides nothing else in the item.
- The business can choose per item: show greyed ("Sold out today") or hide while sold out. Default: show greyed, because customers who come back for an item learn it exists.
- Changes reach open storefronts within 5 s (SSE channel shared with the tracking page) and update cards and open sheets in place.
- A cart line that became unavailable is marked in the cart with "Remove" and "See similar". Checkout revalidates on the server and refuses unavailable lines with a specific error per line, never a generic failure.
- Stock-tracked items (P1-11) become sold out at zero automatically; restoring stock restores availability.
- Per-line out-of-stock preference ("contact me" or "remove it and refund") is a Phase 1b setting for businesses that accept orders before every item is confirmed; default off.

### 4.2 Featured and popular
- Featured: business-picked, ordered, up to 6.
- Popular: computed nightly per business from accepted orders, last 28 days, ranked by distinct orders. Hidden below the threshold. Never mixes in sponsored items.

### 4.3 Upsells ("goes well with")
- Sources, in order: pairs the business set on the item; then co-purchase pairs computed from at least 20 orders that contain both items (setting).
- Surfaces: item sheet (≤ 3) and one row in the cart (≤ 6). Nowhere in checkout or payment.
- Never pre-selected, never shown for sold-out items, never repeated after the customer dismisses the row in that session.
- Tracked: impressions and adds per pair (aggregate only, no personal data).

### 4.4 Cart
- Persisted per business in `localStorage` (versioned schema; a schema bump discards stale carts with a notice). Survives reloads, tab closes and offline (§10).
- Shows lines with options, edit, quantity, remove; the minimum-order gap ("Add €4.00 to reach the €15.00 minimum"); delivery fee for the zone; the service fee line per D5; estimated total.
- Every change shows within one frame (optimistic), then the quote reconciles in the background (≤ 400 ms p95 API budget). A changed price is shown on the line ("was €9.00").
- Cart contents never leave the device until checkout (no cart tracking).

### 4.5 Guest checkout
- One screen: mode and time (ASAP or slot), contact (name + E.164 phone *or* email), address only for delivery or shipping, tip (optional, never preselected above 0 unless the business sets a default and the law allows), payment method choice, totals, consent checkboxes required by P1-28.
- Inputs use `autocomplete` tokens, the right `inputmode`, and keep values when the customer goes back (WCAG 3.3.7).
- Card payment opens the business's provider hosted element (PRODUCT J4). Wallet buttons appear only where the provider's own element offers them.
- The "Place order" button sends the `Idempotency-Key` created when checkout opened; double taps and retries create one order (P1-09).

### 4.6 Reorder
- v1 (no accounts): the device keeps the tokens of the last 10 orders for that business (local only). The storefront shows an "Order again" row; the tracking page has an "Order again" button.
- Reorder rebuilds the cart from the order snapshot at **current** prices and availability; any difference is listed before the cart opens ("Iced latte is sold out", "Price changed").
- Phase 4 accounts add cross-device history (P4-04).

### 4.7 Scheduled orders
- Business setting: allow scheduling, max days ahead (default 7), minimum lead time (default the current quote).
- Slots in 15-minute windows from the ordering windows (P1-05), aligned to :00/:15/:30/:45 (ARCHITECTURE §5), shown in the business time zone with a note when the device zone differs (PRODUCT J2).
- Phase 1b: full slots disappear when kitchen capacity is reached (P1B-07). Scheduled orders fire to the kitchen at promise time minus predicted prep (P1B-08).
- The customer sees "Scheduled · Tue 12:30–12:45" on the cart, checkout, confirmation and tracking page, with an `.ics` download.

### 4.8 Fulfilment modes

| Mode | Storefront behaviour |
|---|---|
| Pickup | ASAP or scheduled; pickup instructions from the business; the tracking page has an "I'm here" button that alerts the business. |
| Dine-in (table QR) | Table locked from the QR (P1-14), shown in the header ("Table 12"). Each order is separate and paid per order in v1. Pay-at-counter allowed only if the business enables cash. |
| Delivery by the business | Address first; zone check, fee, minimum and ETA (prep + zone minutes in Phase 1; dispatch-aware in Phase 3). Delivery instructions field. |
| Shipping | Flat rate the business sets (P1-10); shipping time is the business's text, never a promise we compute. |

### 4.9 Live order tracking page
- Tokenised link (P1-12). Shows: the status timeline with timestamps, the honest ETA (updated as the kitchen and, in Phase 3, the driver progress), "running late" plainly once the promise passes, the receipt with every line, the business's contact button, "Order again", and for pickup "I'm here".
- Phase 3 adds the driver map for business delivery (see `KITCHEN-AND-DISPATCH.md` §6).
- Works with the page in the background: on return, it refreshes state at once (SSE reconnect, then a fetch).

---

## 5. Dietary and allergen tags

- A fixed, translated taxonomy held as data: diet labels (vegetarian, vegan, halal, kosher, gluten-free, dairy-free, nut-free, spicy level 1–3) and allergen "contains" flags covering the EU's 14 regulated allergens and the US major food allergens.
  - EU list: Regulation (EU) No 1169/2011, Annex II, https://eur-lex.europa.eu/eli/reg/2011/1169/oj
  - US list: https://www.fda.gov/food/food-labeling-nutrition/food-allergies
- Tags are **set or confirmed by the business**. AI import (P1-04) may *suggest* tags, but they stay unpublished until the business confirms each one, as the benchmark requires for sensitive labels (§1).
- Every page with tags shows the business's allergen notice and "Ask the business before ordering if you have an allergy". The platform does not certify any label.
- Filter chips (e.g. "Vegan", "Gluten-free") narrow the menu in place; a filter that hides everything says so and offers to clear.
- Icons always carry text or an accessible name; colour is never the only signal (WCAG 1.4.1).

---

## 6. Booking pages

Same shell, tokens and budgets as ordering. Benchmark facts: §1 (deposits, policy in flow).

| Step | Standard |
|---|---|
| Service menu | Categories → services with duration, price or "from" price, deposit badge ("€10 deposit"), short description, optional photo. Add-ons (options with extra duration and price) are chosen in a service sheet like the item sheet. |
| Staff pick | "Anyone available" first and selected by default; then staff with photo (optional), name and role. Staff who do not offer the service are not listed. |
| Slot picker | A date strip of the next 14 days (scrollable, buttons for keyboard and no drag-only control, WCAG 2.5.7); days without availability are disabled with a reason ("Fully booked", "Closed"); a "Next available: Thu 10:30" jump; times grouped morning / afternoon / evening; all in the business time zone with a note when the device zone differs. Loading a new day never shifts the layout. |
| Hold | Selecting a slot places the server hold (P2-05); a visible, accessible countdown shows the hold time; expiry returns the customer to the picker with the same day selected. |
| Policy and deposit | Before contact details: price, service fee line, deposit amount, balance due at the visit, and the cancellation/no-show policy in plain words ("Free cancellation until 24 h before; after that the deposit is kept"). |
| Confirm | Confirmation only after the server confirms the deposit (PRODUCT J2). `.ics` download, manage link to reschedule or cancel under the policy. |

---

## 7. Honesty rules for the storefront
- Fees: no fee appears for the first time at payment. Delivery fee, minimum and service-fee rule are visible on the store page; the full breakdown before "Pay".
- Ratings: §8. Popular and featured: §4.2. Stock counts only when tracked.
- ETA: from the quote engine; never a fixed marketing number.
- Photos: the business's own or a customer's verified photo (Phase 4). No stock photos supplied by the platform presented as the business's food.
- Badges such as "verified" only when a check ran (GUARDRAILS §5.2).

## 8. Ratings and reviews
- Only verified-order reviews (P4-05). Until then the storefront shows no rating at all.
- With fewer reviews than the threshold (setting, default 5): "No rating yet", never a low score or a padded one.
- Above the threshold: average to one decimal, count, and a reviews sheet with the business's replies.
- No review structured data about the business on its own page (see §9).

## 9. SEO and share previews
- Full menu content is in the server HTML, so it is crawlable and readable without JS.
- `<title>` = "{Business} · {category} · {locality}"; meta description from the business description or a generated summary of categories, in the page language.
- JSON-LD: `Restaurant` / `LocalBusiness` with name, address, geo, phone, `openingHoursSpecification`, `servesCuisine`, `menu` (URL) and `priceRange` when set, per https://developers.google.com/search/docs/appearance/structured-data/local-business. **No `aggregateRating` or `review` markup for the business's own reviews on its own page**: the documentation scopes those properties to sites that review *other* businesses.
- Open Graph and Twitter card tags (https://ogp.me/). A generated 1200×630 share image per business (cover + logo + name) and per item (`?item=` links show the item's photo, name and price).
- `canonical` per business; `hreflang` for UI-locale variants; a sitemap per published business; `noindex` for unpublished, held (GUARDRAILS §6) and paused businesses and for preview links.
- Slug changes keep a permanent redirect from the old slug.

## 10. Offline-tolerant cart
- A service worker caches the storefront shell and the last menu snapshot per visited business (stale-while-revalidate). Reopening on weak data shows the saved menu at once with "Showing saved menu · reconnecting".
- Browsing and cart edits work offline. Prices and availability are re-checked as soon as the network returns, with changes shown (D6).
- Checkout needs the network and says so plainly. If the connection drops after "Place order", the page keeps the `Idempotency-Key`, retries on reconnect and lands on the same order: never a duplicate, never a lost order.
- No payment step ever runs from cache.

## 11. Languages and currency
- UI strings through i18n in the viewer's locale (ARCHITECTURE §6), with a language switcher listing the launch locales. Layout uses logical properties (RTL-ready).
- Business content (item names) is in the business's language and marked with `lang` so screen readers pronounce it correctly. Business-entered translations are a later item (P5-11).
- Money: business currency, viewer's number format (D9). Dates and times: business time zone, viewer's format.
- Every screen passes `en-XA` with no overflow or truncation of prices and buttons.

## 12. Accessibility (WCAG 2.2 AA, https://www.w3.org/TR/WCAG22/)
Beyond the general checklist in CLAUDE.md, each storefront PR proves:

| Criterion | How we meet it |
|---|---|
| 2.4.11 Focus Not Obscured | `scroll-margin-top`/`scroll-padding` equal to sticky header + nav; the cart bar never covers the focused element. |
| 2.5.8 Target Size | All targets ≥ 44×44 px (stricter than the 24 px minimum). |
| 2.5.7 Dragging Movements | Every swipe or drag (sheets, date strip, chips) has a button alternative. |
| 3.3.7 Redundant Entry | Checkout keeps entered contact and address within the session; reorder pre-fills on the device. |
| 3.3.8 Accessible Authentication | Optional sign-in uses magic link or passkey; no puzzles. |
| 3.2.6 Consistent Help | The "Contact the business" action is in the same place on store, checkout and tracking pages. |
| 1.4.1 / 1.4.3 / 1.4.11 | Colour never the only signal (sold out, dietary, status); 4.5:1 text, 3:1 non-text. |
| 4.1.3 Status Messages | Cart updates, validation errors, sold-out changes and order status changes are announced via `aria-live`. |
| Sheets and dialogs | Focus moves into the sheet, is trapped, and returns to the opener; Escape and Back close. |
| Reflow | Usable at 320 px width and 200% zoom without horizontal scroll. |
| Reduce Motion | Smooth scroll, sheet springs and skeleton shimmer are replaced by instant changes. |

Proof: axe in Playwright (no serious/critical), keyboard-only J1 and J2, accessibility-tree snapshots of the item sheet and checkout, and a manual screen-reader script (VoiceOver iOS, TalkBack Android) run before each storefront release.

## 13. Performance

`QUALITY.md` §6 budgets apply and are stricter than a 1.5 s target: storefront LCP ≤ 1.0 s lab, CLS ≤ 0.02, TBT ≤ 100 ms, first-load JS ≤ 80 KB gzipped, INP ≤ 100 ms field p75. In addition, this standard sets:

| Gate | Budget |
|---|---|
| Booking page and tracking page | The storefront row of QUALITY §6. |
| Menu HTML | ≤ 60 KB gzipped for the 150-item fixture menu. Bigger menus stream sections below the fold. |
| Item sheet open | First frame ≤ 100 ms after tap on the lab profile; data is prefetched when the card nears the viewport. |
| Add to cart | Visual confirmation ≤ 50 ms (optimistic). |
| Layout shift | 0 from images, fonts, sold-out updates and banners (fixed boxes; fonts with metric-matched fallbacks). |
| Long menus | `content-visibility: auto` on sections; 60 fps scrolling with the 500-item fixture on the lab profile. |

Techniques that are required, not optional: server rendering (D2); hero image never lazy and `fetchpriority="high"` (§1, Nuvemshop case); all other images lazy with fixed boxes; skeletons the exact size of the content; no web fonts blocking render; no third-party scripts (D10); provider payment element lazy at checkout only.

P1-43 adds the new rows to `QUALITY.md` §6 as CI gates.

## 14. Review protocol (P1-45)
Before the storefront is called done:
1. An independent design critique against this file, with screenshots at 390 and 1440 in `en` and `en-XA`, light and dark if adopted.
2. A side-by-side task test on a mid-range Android over throttled 4G: find an item, customise it with a required and an optional group, schedule pickup, pay in test mode. Record time-to-task and every hesitation; fix or ticket each.
3. Lighthouse, axe and RUM dashboards attached.

## 15. Where each part is built

| Part | Roadmap |
|---|---|
| Page shell, basic item sheet, cart drawer | P1-08 |
| Cover, identity, info strip, fulfilment switcher | P1-31 |
| Sticky category nav, scroll-spy, menu search | P1-32 |
| Item card and item detail sheet | P1-33 |
| Dietary and allergen tags, filters | P1-34 |
| Sold-out / 86 | P1-35 |
| Featured, popular, goes-well-with | P1-36 |
| Cart persistence and offline tolerance | P1-37 |
| Reorder | P1-38 |
| Scheduled orders | P1-39 |
| Tracking page v2 | P1-40 |
| SEO and share previews | P1-41 |
| WCAG 2.2 AA conformance | P1-42 |
| Performance gates and RUM | P1-43 |
| UI language switcher and formatting | P1-44 |
| Benchmark review gate | P1-45 |
| Booking: service menu and staff pick | P2-11 |
| Booking: slot picker, hold countdown, policy and deposit display | P2-12 |
| Booking: confirmation and manage page | P2-13 |
| Ratings on the storefront | P4-07 |
| Business-entered content translations | P5-11 |
