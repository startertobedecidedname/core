# Design

The design system, information architecture, interaction rules, performance budgets per page and the review process for every surface: the customer storefront (ordering, booking, shop), checkout, tracking, the marketplace, the business dashboard on the web, the one native app (customer and business modes), the kitchen display, driver mode, onboarding, billing and settings.

**Authority.** `GUARDRAILS.md`, `ARCHITECTURE.md` and `QUALITY.md` win over this file. `STOREFRONT-STANDARD.md` is the acceptance bar for customer pages and this file does not repeat it; where the two disagree, the standard wins for customer pages and this file is fixed in the same PR. Budgets marked *proposed* below become CI gates only when `QUALITY.md` §6 records them (QUALITY: "raising a budget needs a decision recorded in this file").

**What is built.** Tokens and primitives are roadmap item P0-16 (`packages/ui`); the native set is P3-01 (`packages/ui-native`). The static prototype in `design/prototype/` is the reference for both. It is not product code: it has no i18n catalogue, no server and no tests, and it must not be copied into `apps/web` as is.

**Brand.** The product name is configuration (`BRAND_NAME`, ARCHITECTURE §14) and is not written in this file. A working name, a wordmark supplied as outlines (no font needed at run time: one recommendation, whose letter bowls are drawn as the rounded rings of a QR position marker so the mark and every printed QR code share one shape, and one monoline alternative), an app icon, the platform display face and the platform palette are proposed in `design/prototype/brand.html`, pending trademark clearance; the rename across the repo is a separate change. Colour, type and the mark are tokens (§4.1), so the brand can change in one file.

---

## 1. Benchmarks (quality only)

We benchmark the *quality* of the products below. We never copy their look, layout signatures, names, icons or copy (CLAUDE.md, Quality bar). Competitor names appear only in this section.

| Surface | Benchmark for quality | What we hold ourselves to |
|---|---|---|
| Storefront and item sheet | DoorDash, Uber Eats, Deliveroo store pages; Toast online ordering | Menu readable in one scroll, options sheet that opens in one frame, fees before the cart |
| Shop | Shopify themes (Dawn), Tiendanube | Variant picking, stock honesty, product page LCP |
| Booking | Fresha, Square Appointments, Booksy | Four taps to a held slot, deposit and policy before details |
| Dashboard | Shopify admin, Linear, Stripe Dashboard | Dense but calm tables, keyboard first, every number explained, zero layout shift |
| Kitchen display | Toast KDS, Square KDS, Fresh KDS | Readable at 2 m, bump in one tap, works offline |
| Onboarding | Shopify signup, Square onboarding | Live in 10 minutes, nothing published without review |

Where our design deliberately differs, it is in this file (for example the edge-to-edge cart bar in §3.1 and the printed-menu leaders in money summaries in §4.9).

---

## 2. Design direction and principles

**Direction in three lines.**
1. *The business is the hero; the platform is ink.* Customer pages carry the business's photo and its own accent colour; our chrome is quiet paper-and-ink neutrals with one warm "ember" accent that appears only on platform surfaces.
2. *Receipt-grade honesty.* Every amount uses tabular figures, every fee is visible as its own line or an explicit "included" note, and money summaries borrow the dotted leaders of a printed menu, a signature that is ours.
3. *Instant and physical.* Press feedback within one frame, sheets that follow the finger, skeletons the exact size of content, no spinners, no layout shift.

**Principles.** Each one is testable; the review checklist (§9) asks for evidence.

| # | Principle | What it means in practice | How it is checked |
|---|---|---|---|
| P1 | **One frame to respond.** | Every press shows feedback (scale 0.97 plus a tint) in under 100 ms; add-to-cart updates the bar in under 50 ms, optimistically. | Playwright trace (QUALITY §5 UI); INP field p75 |
| P2 | **Edge to edge, hairlines not boxes.** | Lists run full width with 1 px dividers; sections are separated by 8 px canvas bands, not by floating cards. Cards exist only for things that are objects (a business in the marketplace, a kitchen ticket, a plan). | Design critique; screenshot diff |
| P3 | **Money is never a surprise.** | Fees, minimums and delivery charges are visible on the store page and itemised before Pay; the fee display mode comes from the pricing engine, never from the UI. | STOREFRONT-STANDARD D5; e2e asserts the fee line or note |
| P4 | **Every number is real.** | No placeholder KPIs, fake ratings, scarcity or "popular" labels without data; empty states say what will appear and when. | GUARDRAILS §5; seed-data API tests (P1-26) |
| P5 | **Finished without photos.** | Every component has a designed text-only state; photos are an upgrade, never a requirement. | Screenshot fixtures with and without photos |
| P6 | **Global by construction.** | Logical properties only, no fixed-width text containers, `en-XA` and one RTL locale in every screenshot run, money and dates through `Intl`. | Pseudo-locale and RTL screenshots in CI |
| P7 | **Calm under load.** | Busy kitchens, slow networks and failed payments get plain words, a next step and the same layout; nothing jumps, nothing blames. | Offline, slow-3G and failure e2e states |

---

## 3. Information architecture

Notation: `/` is a route, `→` is a step, `[ ]` is a sheet or dialog. Routes follow ARCHITECTURE §2 (`/[slug]` storefront, `/` marketplace, `/dashboard`).

### 3.1 Customer storefront `/[slug]`
One page per business serves every mode it offers (STOREFRONT-STANDARD D1). Anatomy, top to bottom on a phone: cover → identity → info strip → mode switcher (and ASAP/schedule) → notices → sticky category nav → featured → popular → sections → allergen notice → footer, with the cart bar fixed at the bottom. Desktop (≥ 1024 px): same order, category nav as a left rail, cart as a sticky right column.

| Mode | Entry | Path |
|---|---|---|
| **Ordering** | Link, QR, table QR (`?t=`) | Menu → `[item sheet ?item=]` → cart bar → `/[slug]/cart` → `/[slug]/checkout` → `/o/[token]` tracking |
| **Booking** | Link, "Book" in the mode switcher | `/[slug]/book` → service (+ add-ons) → staff ("Anyone" first) → date and slot (hold starts) → details, policy, deposit → confirmation → `/b/[token]` manage (reschedule, cancel) |
| **Shop** | Link, "Shop" tab when the business sells products | Catalogue grid → `/[slug]/p/[product]` (gallery, variants, stock, getting-it options) → basket → checkout (shipping address only for shipping) → tracking |

Shared on every customer page, always in the same place (WCAG 3.2.6): business contact (phone icon in the app bar), language switcher, "Details" sheet (hours, fees, address, policies), and "Report this business" in the footer.

**Our layout decision that differs from benchmarks:** the cart bar is a full-width bar in the business's accent, attached to the bottom edge, not a floating pill. It never covers the last item (the page reserves its height) and it carries count, label and total in one row.

### 3.2 Checkout `/[slug]/checkout`
One screen, five blocks, in this order: **when** (mode, ASAP or slot) → **you** (name, phone or email, consent) → **tip** (optional, default none) → **payment** (methods the business offers) → **summary** with the Pay button. Desktop puts the summary in a sticky right column. The provider's hosted fields load only after the customer picks Card (STOREFRONT-STANDARD D10). The Pay button carries the total and the `Idempotency-Key` created when the page opened.

Fee display has exactly two renderings, chosen by the pricing engine from country rules (PRODUCT Q8), never by the business:

| Mode | Item and line prices | Summary |
|---|---|---|
| Separate line | Business price | Items · Service fee (8%) · tax lines · tip · Total |
| Included in prices | Business price plus the fee share, allocated so lines sum exactly | Items (incl. fee) · tip · Total, then "Prices include the service fee (amount) and tax (amount)" |

The total is identical in both modes. The prototype `checkout.html` shows both (prototype control: "Fee display").

### 3.3 Order and booking tracking `/o/[token]`, `/b/[token]`
- Top: the one thing the customer wants: the ready or arrival time as a range in large type, with a progress bar and one plain sentence.
- Then the primary actions: "I'm here" (pickup), Contact the business, Add to calendar (booking).
- Then the status timeline with times in the business's zone, the receipt (every line, fee and tax), "Order again", and the business's address.
- States: confirming payment (never "paid" before the server confirms, GUARDRAILS), preparing, ready, out for delivery (Phase 3 map), completed, cancelled with reason and refund status, running late.

### 3.4 Marketplace `/`
Home: location → search → categories (verticals) → filters (open now, delivers to me, pickup, book today, diet) → "Open near you" → "Book today" with next free slots → "New in {area}" → "How ranking works" → business CTA.
Search results `/search?q=`: list on phones, list plus map on desktop; sort by relevance, distance or rating (a non-personalised option, MARKETPLACE §4.6). Every result card opens the business's own storefront; there is no marketplace checkout (MARKETPLACE §1). Paid placements, when they exist (v3), are labelled "Sponsored" in the same card shape and never mixed into organic order.
Account `/account` (optional): orders across businesses, favourites, saved addresses, sign-in methods.

### 3.5 Business dashboard, web `/dashboard`
Built around how a small-business owner works: **live orders first, then today, then insights**, then everything else. Sidebar on desktop (≥ 1024 px), icon rail on tablets (768–1023 px), bottom tabs on phones. Items a business does not use (Bookings for a café) are hidden, not disabled.

```
Home            Live orders board (New · Preparing · Ready, Accept in place, kitchen pace controls)
                → Today so far (sales, orders, average order, ready on time, each against the same weekday at the same time)
                → Needs you (sold-out items, scheduled orders to start, billing problems)
                → Insights (each card answers one question: what sold most, which items run over their quote)
Orders          Data table: saved views, filters, column choice, keyboard navigation, bulk actions, detail panel
Bookings        Day calendar by staff, list, no-shows, booking detail          (booking businesses)
Menu / Catalogue Grouped table, inline prices and availability, editor drawer over the table, photo import, CSV
Kitchen         Stations, routing, devices (pairing codes), printers, pacing   (Phase 1b)
Deliveries      Dispatch board, drivers, zones                               (Phase 3)
Storefront      Look (cover, logo, brand colour, heading font), link and QR codes, table QRs, hours, fulfilment, preview
Payments        Connected providers and status, cash, bank transfer details
Billing         Next bill as it builds, fee trend, who pays the fee, plan comparison on the business's own numbers, invoices
Settings        Business, team and roles, taxes, notifications, languages, legal pages, data export
```
Global: business switcher, command menu (⌘K / Ctrl K) with pages, orders and actions, keyboard shortcuts (`?` lists them), "Taking orders" status with the quote time and pause, notifications, "View storefront". Table rules are in §8.2.

### 3.6 The app (Phase 3): one app, two modes
One app for iOS and Android serves customers and businesses. The web keeps working for everything, and guests order from a link with no app and no account.

| Mode | Who | Tabs | Inside |
|---|---|---|---|
| **Customer** (default) | Everyone | Discover · Search · Orders · Account | Marketplace home (order again, categories, open near you), search and map, store pages, cart and checkout, tracking with a lock-screen live activity, history and receipts, reorder, favourites |
| **Business** | Owners and staff, by role | Live · Menu (or Catalogue, Bookings) · Kitchen · More | Live orders with full-screen alert and sound, kitchen, bookings, catalogue with camera import, driver mode, reports, settings |

- One account can be both. The switch is one tap: the mode pill in the business header, or Account → Switch mode, a sheet listing "Customer" and each business the person works at, with role and pending count.
- The current mode is always visible: business mode shows the business logo and name in the header and uses the platform palette; customer mode shows business colours only inside store pages.
- Business alerts reach the person in either mode while they are on shift; customer mode never shows business data.
- Roles decide the business tabs: a driver sees Run and More; kitchen staff see Kitchen and More.

### 3.7 Kitchen display `/kitchen`
Paired device, one station per screen (KITCHEN-AND-DISPATCH K2). Layout: top bar (station switcher, throttle state, online state, clock) → ticket rail (oldest first, new tickets append on the end so nothing moves under a finger) → All-day panel → bottom bar (Recall, Mark sold out, Extend quote). Expo and Kitchen status are sibling screens. Dark theme by default; light theme available for bright kitchens.

### 3.8 Driver mode (Phase 3, business mode of the app)
Off duty → **On duty** (location notice shown) → run list (stops in order, with the ETA promised to each customer) → stop detail (customer first name, address, instructions, call the business's line) → Picked up → Open in maps (device's own app) → Arriving (optional message) → Delivered (photo or PIN per business) or Couldn't deliver (reason) → next stop → End shift (cash summary). Large type, one primary action per screen at thumb height, works with gloves (64 px targets for primary actions).

### 3.9 Onboarding and signup `/start`
1. **Account:** Google, Apple, or an email magic link. No password, no SMS code; offer a passkey after the first sign-in (PRODUCT J3).
2. **Business:** what you want to do (orders, bookings, selling; any combination), name, country; currency, time zone, language, phone format and tax mode are pre-filled and editable in place.
3. **Menu:** photo or PDF of the menu or price list (AI import), or type it, or CSV. While the model reads, show the photos and skeleton rows that fill as items arrive.
4. **Review the draft:** the photo on the left with the source line highlighted; the draft on the right with editable prices, detected option groups, and two kinds of flags: *check this* (low confidence, missing price) and *suggested labels* (diet, allergens) that stay hidden from customers until confirmed. Unfixed flagged items stay unpublished.
5. **Payments and publish:** connect a card provider, switch on cash or transfer (at least one), preview, publish, then the link and QR codes. The trial starts at publish.
Hours, fulfilment and taxes default sensibly from the country and are editable later; they appear as a checklist on Home rather than as more wizard steps.

### 3.10 Billing and plans `/dashboard/billing`
Next bill as it builds (plan line, fee lines per currency with order counts, reversals, "so far") → card on file → who pays the service fee (customers or business; display mode follows country rules) → plans (Starter, Growth, Pro from the price book) with an honest "at last month's sales your customers would pay about X less" for each cheaper-fee plan → invoices (number, period, amounts, status, PDF). Failed payment adds a top banner on every dashboard page with the date ordering pauses and a "Pay now" action (PRODUCT §3).

### 3.11 Settings `/dashboard/settings`
Grouped list (one column, edge to edge on phones, two-pane on desktop): Business profile · Locations (plan-gated) · Team and roles · Taxes · Fulfilment and zones · Hours and holidays · Notifications (channels, alert sound, escalation) · Languages · Legal pages and policies · Data (export, delete account). Every setting saves on change with an inline "Saved" and Undo; dangerous ones (delete, disconnect provider) use a confirm dialog that names the consequence.

---

## 4. Design system

### 4.1 Tokens
Source: `design/prototype/assets/tokens.css` (mirrors `packages/ui` P0-16). Components reference **semantic** tokens only; no raw hex in components.

**Colour roles (light / dark).**

| Token | Light | Dark | Use |
|---|---|---|---|
| `--canvas` | #F7F6F3 | #0F0F0E | Page background behind panels, section bands |
| `--surface` | #FFFFFF | #171716 | Default surface |
| `--surface-2` / `-3` | #F1F1EE / #E8E8E4 | #232321 / #2E2E2B | Hover, pressed, inputs on canvas |
| `--surface-raised` | #FFFFFF | #1E1E1C | Sheets, dialogs, popovers. In dark, elevation is a lighter surface, not a bigger shadow |
| `--hairline` / `--border` | #E4E4E0 / #D6D6D1 | #2A2A27 / #383834 | Dividers / outlines |
| `--border-strong` | #8C8C85 | #77776F | Input borders (3:1 non-text) |
| `--text` / `--text-2` / `--text-3` | #161614 / #5C5C56 / #8A8A83 | #F3F3EF / #AEAEA6 / #8C8C85 | Primary / secondary / decorative and disabled only |
| `--ink` / `--ink-contrast` | #161614 / #FFFFFF | #F3F3EF / #161614 | Primary buttons on platform surfaces |
| `--brand` / `--brand-text` / `--brand-bg` / `--brand-contrast` | #C8431A / #A33512 / #FCEEE7 / #FFFFFF | #F0784A / #FF8A5C / #3A1E14 / #161614 | Platform "ember" (proposal): wordmark, platform links, selected chips. Never inside a business's storefront |
| `--accent` / `-hover` / `-pressed` / `-contrast` | generated per business (§7.2) | generated | Customer pages: cart bar, primary CTA, selected slot, and the text on them |
| `--accent-subtle` / `--accent-text` / `--accent-line` | generated | generated | Tinted bands, accent used as text (links), indicators |
| `--on-media-bg` / `--on-media-fg` | #FFFFFF / #161614 | same | Controls sitting on photos, the same in both themes |
| `--paper` / `--paper-line` / `--paper-ink` | warm paper tones | dimmer | Illustration stand-ins only (a photographed paper menu) |
| `--focus` | #2457D6 | #7FA6FF | Focus ring (2 px, 2 px offset) |
| `--success` `--warning` `--danger` `--info` (+ `-bg`) | see file | see file | Status; always with icon and text. Amber only once a threshold passes (late to accept, waiting too long); on-time states stay neutral |
| `--allergen` / `--allergen-ink` | #A8141B / #FFFFFF | #C21D25 / #FFFFFF | Allergy only: a filled block with an icon and the word "Allergy" in the order's language, the same on phone, kitchen display and dashboard; never reused for timers, payments or lateness |
| `--age-ok` `--age-watch` `--age-late` | #1B7343 / #B26A00 / #C2282F | #3FB874 / #E9A63A / #FF5D63 | Kitchen ticket age |

**Business accent.** A business picks one colour; the generator (§7.2) builds the scale for both themes and guarantees contrast. Prototype businesses: taquería #A8321E, café #2E5B3F, bakery #3B2F25, salon #6E2B62; `node design/tools/check-accents.mjs` prints their light and dark scales.

**Contrast-checked pairs.** `python3 design/tools/contrast.py` checks every pair below in both themes and exits non-zero on a miss; `node design/tools/check-accents.mjs` checks the generated business scales (every preset, every prototype business and 400 random colours, light and dark). Both run in CI (§9).

| Pair | Light | Dark | Minimum |
|---|---|---|---|
| text on surface / canvas | 18.12 / 16.77 | 16.13 / 17.24 | 4.5 |
| text on surface-raised (sheets) | 18.12 | 15.01 | 4.5 |
| text-2 on surface / canvas / surface-2 / surface-3 | 6.73 / 6.23 / 5.95 / 5.48 | 8.03 / 8.59 / 7.05 / 6.10 | 4.5 |
| ink-contrast on ink (primary button) | 18.12 | 16.29 | 4.5 |
| brand-text on surface (platform links) | 6.83 | 7.72 | 4.5 |
| brand-contrast on brand | 4.91 | 6.46 | 4.5 |
| brand-text on brand-bg (selected chip) | 6.02 | 6.57 | 4.5 |
| focus on surface / canvas | 6.16 / 5.70 | 7.52 / 8.04 | 3.0 |
| border-strong on surface (inputs) | 3.38 | 3.97 | 3.0 |
| success / warning / danger / info on surface | 5.87 / 6.33 / 6.55 / 6.95 | 8.86 / 9.82 / 7.93 / 8.22 | 4.5 |
| success / warning / danger / info on their `-bg` | 5.14 / 5.65 / 5.60 / 6.00 | 7.06 / 8.08 / 7.14 / 6.97 | 4.5 |
| default accent: contrast on fill / as text on surface / as text on subtle | 14.20 / 14.20 / 12.55 | 12.66 / 14.33 / 11.50 | 4.5 |
| on-media-fg on on-media-bg | 18.12 | 18.12 | 4.5 |
| text-3 on surface (never for essential text) | 3.47 | 5.30 | 3.0 |

**Type.** System font stacks (zero download, no render blocking, native script coverage): `ui-sans-serif, -apple-system, "Segoe UI Variable", Roboto, "Noto Sans", …` plus Noto fallbacks for Arabic and Devanagari. Platform surfaces (dashboard, app chrome, kitchen display, onboarding, marketplace) set page titles and large figures in one display face, proposed as Schibsted Grotesk (SIL Open Font License; `--font-platform`): self-hosted, Latin subset (50 KB), preloaded, `font-display: optional`, with a metric-matched fallback (`size-adjust`). Body text, labels and controls stay on the system stack. Storefronts never load it: their headings use the business's font choice (§7.2).

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `--t-xs` | 12 / 16 | 400–600 | Captions, table headers (caps, +0.06 em) |
| `--t-sm` | 13 / 18 | 400 | Meta, hints |
| `--t-dense` | 14 / 20 | 400–600 | Dashboard tables, toolbars, side navigation |
| `--t-md` | 15 / 22 | 400 | Descriptions, dense body |
| `--t-base` | 16 / 24 | 400 | Customer body; every input (prevents iOS zoom) |
| `--t-lg` | 18 / 26 | 600 | Group titles, KDS items |
| `--t-xl` | 22 / 28 | 600–700, −0.011 em | Section titles |
| `--t-2xl` | 28 / 34 | 700, −0.022 em | Page titles, business name on phones |
| `--t-3xl` | 36 / 40 | 700, −0.022 em | Desktop titles, ETA on tracking |
| `--t-4xl` | 48 / 52 | 800 | KDS order numbers, big KPIs |

All numbers use `font-variant-numeric: tabular-nums`. Item names and descriptions carry `lang` of the business's language.

**Spacing.** 4 px grid: 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80. Page gutter 16 px under 1024 px, 24–32 px above. List rows ≥ 56 px; item cards ≥ 112 px.

**Radii.** 6 (badges), 10 (inputs, thumbnails), 14 (cards, photos), 20 (desktop dialogs, panels on marketing), 28 (top of bottom sheets), pill (buttons, chips, segmented). Buttons are pills; containers are rounded rectangles; this contrast is part of the identity.

**Elevation.** Hairlines first. `--e-1` hairline; `--e-2` popovers, floating icon buttons on photos; `--e-3` sheets, dialogs, toasts. Dark mode replaces shadow with a 1 px border plus a deep shadow.

**Motion.**

| Token | Value | Use |
|---|---|---|
| `--d-press` | 90 ms, `cubic-bezier(.2,0,0,1)`; press-in is instant | Press release, scale 0.97 |
| `--d-fast` | 140 ms | Colour and background changes |
| `--d-base` | 220 ms | Underline indicator, toggles, dialog in |
| `--d-slow` | 320 ms | Toast, progress, count "pop" |
| `--d-sheet` | 380 ms, `cubic-bezier(.32,.72,0,1)` in; 220 ms `cubic-bezier(.4,0,1,1)` out | Bottom sheets |
| Reduce Motion | all durations 0, no scale, no shimmer, no smooth scroll | `prefers-reduced-motion` and the in-app setting |

Only `transform` and `opacity` animate. Native (Phase 3): Reanimated on the UI thread with spring `{ damping: 26, stiffness: 300 }` for sheets.

### 4.2 Layout rules
- Customer pages are single column to 1023 px; at ≥ 1024 px the storefront becomes rail · menu · cart (200 / 1fr / 360), flows become content · summary (1fr / 400), and the content max width is 1200 px.
- Dashboard: sidebar 240 px, content max 1240 px; list-detail screens are 380 px · 1fr; editors open as a 440 px side drawer on desktop and a full-screen sheet on phones.
- Every sticky element has a matching `scroll-padding` so focus is never hidden (WCAG 2.4.11).
- Fixed aspect boxes for every image: cover 5:2 phone / about 4.5:1 desktop (a short band: the business name, not the photo, leads), item 1:1, featured 4:3, product 1:1, marketplace card 16:9.

### 4.3 Component inventory and states
Every component ships with all states below in the gallery page (P0-16) and in screenshot fixtures. "—" means the state does not apply.

| Component | Default | Hover | Pressed | Focus | Disabled | Loading | Empty | Error |
|---|---|---|---|---|---|---|---|---|
| Button (primary, accent, outline, ghost, danger; sm/md/lg; icon) | Fill per variant | 3% darker | Scale 0.97 instantly, release 90 ms | 2 px focus ring, 2 px offset | 45% opacity, no pointer, `aria-disabled` when it must stay focusable | Label hidden, inline bar, width kept, `aria-busy` | — | Danger variant for destructive only |
| Icon button | Transparent, 44 × 44 | surface-2 | Scale 0.92 + surface-3 | Ring | 45% | — | — | — |
| Input, textarea, select | border-strong | text-2 border | — | Focus border + 3 px ring | surface-2 fill | Trailing skeleton | Placeholder in text-2 | Danger border + message with icon below, `aria-invalid`, `aria-describedby` |
| Segmented control | surface-2 track | — | Scale 0.97 | Ring on the segment | Segment at 45% | — | — | — |
| Chip / filter | Outline | surface-2 | Scale 0.96 | Ring | 45% | — | — | — |
| Radio / checkbox row | Row with control at inline-start | — | Row tint | Ring on control | 50%, reason in meta | — | — | Group-level message and danger rail |
| Switch | Neutral track | — | Knob travels 220 ms | Ring | 45% | — | — | Reverts with a toast on server error |
| Stepper | Outline pill | — | Button scale 0.88 | Ring | Bound button disabled | — | — | Shakes 0 px; announces the limit |
| List row | Edge to edge, hairline | surface-2 at 60% | surface-2 instantly | Inset ring | 50% | Skeleton row of identical height | Empty state block | Inline danger meta |
| Item card | Text + 1:1 photo | — | surface-2 | Inset ring | Sold out: greyed photo, text label with time | Skeleton card | Text-only variant | Unavailable label |
| Bottom sheet / dialog | Sheet on phones, centred dialog ≥ 768 px | — | Drag to dismiss (button alternative) | Focus moves in, trapped, returns to opener | — | Skeleton body | — | Inline error in sheet |
| Toast | Ink pill above the cart bar | — | — | Action focusable | — | — | — | Danger icon, stays until dismissed |
| Notice / banner | Tinted band, icon, text, action | — | — | — | — | — | — | Danger tint |
| Tabs (underline) | text-2 | text | — | Ring | 45% | Count skeleton | "Nothing here" line | — |
| Table | Header caps, hairline rows ≥ 56 px | Row tint | — | Row ring | — | Skeleton rows | Empty state in the table body | Row-level error meta |
| KPI | Value, label, delta | — | — | — | — | Skeleton at value size | "No orders yet today" | "Couldn't load · Retry" |
| Ledger (money summary) | Label · dotted leader · amount | — | — | — | — | Amount skeleton | — | Changed amount shows "was" |
| Slot / date | Outline | surface-2 | Scale 0.96 | Ring | "Full" / "Closed" text | Skeleton grid | "No times this day · Next free Thu 10:30" | Held slot lost → message, same day kept |
| Ticket (KDS) | Age colour bar + icon + time | — | Bump: fades 140 ms | Ring | — | — | "All clear" | Offline banner, queued badge |
| Empty state | Icon disc, title, one line, one action | — | — | — | — | — | — | — |
| Skeleton | Exact size of content, shimmer 1.4 s | — | — | — | — | — | — | — |

**Storefront header.** The logo sits beside the name on the page surface (never overlapping the cover), the open / ready facts read as one line of text, and section headings use the business's heading face.

**Selection.** One selected state on customer pages: a 2 px ink border on a light tint, for tips, chips, days, times, product options and payment cards alike; radios fill with the business colour. The business colour fills only the main action (add, pay, book). Business logos are image files with their own colours and are never tinted by the theme accent.

### 4.4 Icons
**Lucide** (ISC licence: permissive, on QUALITY's licence allow-list). 24 px grid, 1.75 px stroke, round caps and joins; 16 px in dense UI, 20 px default, 24 px in navigation. Icons are imported per icon (tree-shaken) on the web and as `lucide-react-native` in the app; the prototype draws its own icons in the same style so it has no dependency. Icons always sit next to text or carry an accessible name; decorative icons are `aria-hidden`. Directional icons (back, chevrons, arrows) mirror in RTL; clocks, checkmarks and media icons do not.

### 4.5 Illustration and photo rules
- **Photos are the business's own.** No platform stock photography presented as the business's food or work, and no AI-generated food photos shown as real (STOREFRONT-STANDARD D3, §7).
- **Crops:** item photos are landscape and must survive a 1:1 crop with the subject centred; the uploader shows the crop live. Covers are cropped from one landscape upload to 5:2 and about 4.5:1 with a safe centre band; no text baked into images.
- **Processing:** AVIF/WebP through the image CDN, responsive `srcset`, hero ≤ 60 KB with `fetchpriority="high"` and no lazy loading, everything else lazy in a fixed box.
- **Fallbacks:** no cover → a short band in the business colour (no gradient); no logo → the business name set in its display face on its accent (a typographic lockup), never two initials; in lists, the business's own cover photo stands in for a logo; no item photo → the text-only card, never a grey "no image" box.
- **Illustration:** we use almost none. Empty states use a single icon on a disc. No mascots, no 3D blobs, no stock people.
- **Prototype only:** soft out-of-focus "plate" placeholders stand in for photos so screenshots read as photographic without using real images.

### 4.6 Right-to-left
- CSS logical properties only (`margin-inline-start`, `inset-inline-end`, `text-align: start`); a lint rule bans physical properties in `packages/ui`.
- `dir` is set on `<html>` from the locale; numbers, prices and phone numbers stay left-to-right inside RTL text (`<bdi>` or `unicode-bidi: isolate` around them).
- Mirrored: navigation arrows, chevrons, progress direction, slide-in direction of drawers, the order of the cart bar contents. Not mirrored: media controls, clocks, charts' time axis (it reads left to right in Arabic and Hebrew business UI too; confirm per locale with a native reviewer), logos.
- Arabic and Hebrew need +2 px line height on `--t-sm` and below; the type tokens carry a `:lang()` override.
- CI screenshots include one RTL locale even before RTL ships (PRODUCT §5 lists RTL as later), so regressions show up early.

### 4.7 Localisation rules
- **Text expansion:** design for +40% on short strings (≤ 20 characters) and +30% on long ones. Buttons and chips never truncate their label; they wrap to two lines or the layout reflows. `en-XA` must show no truncation of prices, buttons or tabs (STOREFRONT-STANDARD §11).
- **No string assembly.** Sentences are ICU messages with placeholders and plural/select rules; never concatenate "3" + " items".
- **Money:** `Intl.NumberFormat(viewerLocale, { style: 'currency', currency: business.currency })`. The symbol is disambiguated by the viewer's locale (MX$ for an English reader, $ for a Mexican one). Browse surfaces (menu, product grid) use `trailingZeroDisplay: 'stripIfInteger'` only when every price in view is whole; money summaries keep the currency's minor digits unless every amount in that summary is whole. Zero- and three-decimal currencies follow the currency table (ARCHITECTURE §4).
- **Dates and times:** `Intl.DateTimeFormat` in the viewer's locale, always in the **business's** time zone, with "Times are {city} time" whenever the device zone differs (PRODUCT J2). 24-hour or 12-hour follows the locale. Durations ("1 h 30 min") use `Intl.DurationFormat` where available, with a message fallback.
- **Numbers and units:** distances in the market's unit (mi in the UK and US, km elsewhere) from `intl-data`; percentages through `Intl.NumberFormat({ style: 'percent' })` (French "8 %" with a narrow space).
- **Names and addresses:** one "Name" field (no first/last split), free-form addresses in the country's order (ARCHITECTURE §6), phone with the country calling code shown as text ("MX +52"), never as a flag emoji.
- **Business content** stays in the business's language with `lang` set; UI chrome follows the viewer.

### 4.8 Accessibility (WCAG 2.2 AA, plus our stricter rules)
- **Targets:** every interactive element is at least 44 × 44 px; visually smaller controls (36 px chips, small buttons, the quick-add "+") get an invisible hit area to 44 px. Primary actions in driver mode and the KDS are ≥ 56 px.
- **Dense desktop exception:** on the dashboard with a fine pointer (mouse, trackpad), controls may be drawn 32–36 px tall to keep tables dense; their hit area is still extended to 44 px where neighbours allow, never below the 24 px of WCAG 2.5.8, and the moment the input is touch (`pointer: coarse`) every target is 44 px or more. Customer pages, the app and the KDS have no exception.
- **Contrast:** §4.1 pairs; text ≥ 4.5:1, non-text UI and focus ≥ 3:1; never colour alone (sold out, diet, status, ticket age all carry text and an icon).
- **Focus order** follows the visual order; skip link to the main content on every page; sheets trap focus and return it to the opener; sticky headers and the cart bar never hide the focused element (scroll padding).
- **Screen-reader labels:** item cards are one button whose name is "name, price, open options"; quick-add says what it adds; steppers name the item; icon buttons have names; live regions announce cart changes, validation, sold-out changes, order status and toasts.
- **Forms:** visible labels (never placeholder-only), `autocomplete` tokens, the right `inputmode`, errors in text next to the field and summarised on submit, values kept on back navigation (3.3.7).
- **Dragging:** every drag (reorder, sheet dismiss, dispatch assignment, date strip) has a button alternative (2.5.7).
- **Reduced motion:** honoured from the OS and from an in-app setting; no essential information is carried by motion.
- **Zoom and reflow:** usable at 320 px and 200% zoom without horizontal scrolling of content.

### 4.9 Money display, our signature
Money summaries (cart, checkout, receipts, invoices, the dashboard order view) are ledgers: label, a dotted leader, the amount at the inline end in tabular figures, and a total separated by a hairline. Receipts and confirmations add a perforated edge. The pattern comes from printed menus and paper receipts, and it is how customers recognise our pages. Fees always appear in the ledger, as a line or as an "includes" note, never in fine print elsewhere.

---

## 5. Interaction standards

### 5.1 Optimistic UI
- Apply the change in the same frame, send the request, reconcile. On failure: revert, show a toast with the reason and Retry, and keep the user's input.
- Always optimistic: cart edits, availability switches, price edits, bump and recall on the KDS, marking an order ready, favourites.
- Never optimistic: anything that moves money or confirms a payment (Pay, refunds, deposits, "mark paid", plan changes). These show a pending state until the server answers, then the result.
- Every optimistic action that destroys or hides something offers Undo for 5 s instead of a confirm dialog.

### 5.2 Loading: skeletons, not spinners
- Server-render what we can; stream the rest. If something must load, show a skeleton with the exact geometry of the content (same heights, same line counts), so nothing moves when it arrives.
- Shimmer is 1.4 s and off under Reduce Motion. Skeletons appear only after 150 ms (no flash for fast responses).
- Buttons that wait keep their width and show an inline bar; full-page spinners are banned. The one exception is the payment confirmation state, which shows an explicit "Confirming" message with a pulsing indicator because waiting is the content.

### 5.3 No layout shift
Fixed aspect boxes for media; reserved space for the cart bar, banners and dynamic badges; fonts are system fonts (or metric-matched); new content appends below or replaces a same-size skeleton; live updates (sold out, new tickets, new orders) change content in place and never reflow the element under a finger. Budget: CLS ≤ 0.02 lab on the storefront (QUALITY §6).

### 5.4 Sheets and modals
- Phones: bottom sheets for item details, cart, details, pickers; full-screen sheets for editors. Desktop (≥ 768 px): centred dialogs up to 560 px; editors become a side drawer in the dashboard.
- Native `<dialog>` with `showModal()`: focus moves in and is trapped, Escape and the system Back close it, focus returns to the opener, the page behind is inert and does not scroll.
- Deep-linkable sheets update the URL (`?item=`), so Back closes them.
- Sheets open with the spring in §4.1 and close faster than they open. Drag-to-dismiss follows the finger 1:1 and dismisses past 30% of the height or on a fast flick; the close button is always present.
- Never stack more than one sheet; a second level replaces the content inside the same sheet with a back arrow.
- Confirm dialogs only for irreversible actions with a consequence the user might not expect (disconnect a payment provider, delete an item with order history, cancel a paid order). Their primary button names the action ("Disconnect Stripe"), never "OK".

### 5.5 Gestures
- Horizontal swipe: rails, gallery, date strip (all with buttons or scroll for keyboard).
- Vertical drag: sheet dismiss. Pull to refresh: only on the app's order lists and the KDS (web uses live updates instead).
- Long press: never the only way to do anything; in the app it opens the same menu as the "more" button.
- Swipe actions on app order rows (accept, mark ready) mirror visible buttons.

### 5.6 Haptics (app, Phase 3)
| Event | iOS | Android |
|---|---|---|
| Toggle, stepper, segmented change | Selection | `CLOCK_TICK` |
| Accept order, bump ticket, delivered | Impact light | `CONFIRM` |
| New order arrives | Notification success (with sound) | `CONFIRM` pattern |
| Action failed, payment failed | Notification error | `REJECT` |
| Drag crosses a reorder slot | Selection | `SEGMENT_TICK` |
Haptics follow the system setting and never replace a visible or audible signal. The customer web uses none.

### 5.7 App interaction rules (iOS and Android)
- **Tab bar:** four tabs per mode, labels always visible, badge counts only for things that need action (new orders, an active order). Pushed screens with their own bottom action (store page with cart bar, checkout) hide the tab bar. Re-tapping the current tab scrolls to top, then pops to the tab's root.
- **Navigation:** platform-native push and back (edge swipe on iOS, system Back on Android). Large titles on tab roots that collapse on scroll. No hamburger menu.
- **Sheets:** native sheets with detents (medium, large) for item options, cart, mode switch and filters; the drag handle is visible and a button also closes it. One sheet at a time; a second level replaces the sheet content (§5.4).
- **Gestures:** swiping a business order card reveals more ready times and Reject, mirroring visible buttons; long press opens the same menu as the "more" button; nothing is gesture-only.
- **Pull to refresh:** only where data is not already live (order history, reports). Live orders and tracking update by push and socket, so pulling there shows "Up to date · 11:40" instead of a spinner.
- **Offline:** a banner says since when, what still works and what is paused ("Accept is paused on this phone; orders keep ringing on your counter tablet"). Money actions are disabled offline with the reason; browsing uses the cached menu with its time; queued non-money actions (availability, bump) sync with a visible "Will sync" mark.
- **Push permission at the right moment:** never at first launch. Customers are asked after placing their first order, on the tracking screen, with a pre-prompt that says exactly what they will get ("one notification when it's ready, one if anything changes"); "Not now" keeps live tracking and email. Business users are asked the first time they switch to business mode, because new-order alerts are the point; if they decline, the Live tab shows a lasting "Alerts are off" banner with a Settings link. Location is asked only when someone taps "Near me" or a driver goes on duty.
- **Lock screen:** an active order shows its ready range as an iOS Live Activity or an Android ongoing notification, ending when collected.
- **Camera import:** live edge detection, lines highlighted as they are read, multi-page capture with thumbnails; "Review" opens the same draft review as onboarding (§3.9). Nothing publishes from the camera screen.
- **Haptics:** §5.6, in both modes; customers feel only add-to-cart, payment result and order ready.

### 5.8 Voice and tone for errors and empty states
Plain, specific, calm, and in the second person. Say what happened, whether money moved, and the next step. No blame, no jokes in errors, no exclamation marks, no "Oops".

| Situation | Write | Not |
|---|---|---|
| Card declined | "Your card was declined, so you haven't been charged. Try another card or pay in cash at pickup." | "Payment failed!" |
| Waiting for the provider | "Confirming your payment. This usually takes a few seconds. You won't be charged twice." | "Processing…" |
| Item sold out after adding | "Campechanos sold out since you added them. They won't be charged." | "Error: item unavailable" |
| Offline | "You're offline. Showing the menu saved at 13:52. We'll check prices when you're back." | "No connection" |
| Kitchen busy | "Busy right now: ready in 30–35 min." | "High demand!" |
| Empty orders inbox | "No new orders. New ones appear here with a sound." | "Nothing to see here" |
| Empty menu | "Your menu is empty. Add a photo of your menu and we'll draft it for you to check." | "No items" |
| Import unsure | "Check this price: the photo is blurry here (we read 78 or 76)." | "Low confidence" |
| Server error | "Something went wrong on our side. Your changes are kept. Try again." | "Error 500" |

Numbers in copy are always the real ones. Times are always "{time} {city} time" when the zone could be ambiguous.

---

## 6. Performance budgets per page

Lab profile from QUALITY §6 (Lighthouse mobile, 4× CPU, 1.6 Mbps, 150 ms RTT, cold cache). Rows marked **QUALITY** are existing CI gates; rows marked *proposed* need a QUALITY.md PR to become gates. JS is first-load, gzipped, for the route.

| Page | JS | LCP (lab) | INP (field p75) | CLS | Notes |
|---|---|---|---|---|---|
| Storefront menu `/[slug]` | ≤ 80 KB (**QUALITY**) | ≤ 1.0 s (**QUALITY**) | ≤ 100 ms | ≤ 0.02 | Hero ≤ 60 KB; HTML ≤ 60 KB for 150 items |
| Item sheet (interaction) | +≤ 12 KB lazy | first frame ≤ 100 ms after tap | ≤ 100 ms | 0 | Data prefetched near viewport |
| Cart `/[slug]/cart` | ≤ 80 KB *proposed* | ≤ 1.0 s *proposed* | ≤ 100 ms | ≤ 0.02 | Add-to-cart feedback ≤ 50 ms |
| Checkout `/[slug]/checkout` | ≤ 90 KB *proposed*, provider element lazy and excluded | ≤ 1.2 s (**QUALITY**) | ≤ 100 ms | ≤ 0.02 | Provider element never blocks first paint |
| Tracking `/o/[token]` | ≤ 60 KB *proposed* | ≤ 1.0 s (STOREFRONT §13) | ≤ 100 ms | ≤ 0.02 | SSE client only |
| Booking `/[slug]/book` | ≤ 80 KB *proposed* | ≤ 1.0 s (STOREFRONT §13) | ≤ 100 ms | ≤ 0.02 | Day change never shifts layout |
| Shop product `/[slug]/p/…` | ≤ 80 KB *proposed* | ≤ 1.2 s *proposed* | ≤ 100 ms | ≤ 0.02 | First gallery image eager |
| Marketplace home `/` | ≤ 90 KB *proposed* | ≤ 1.5 s *proposed* | ≤ 100 ms | ≤ 0.05 | Card images lazy below the first row |
| Marketplace search | ≤ 110 KB *proposed* (map lazy) | ≤ 1.5 s *proposed* | ≤ 100 ms | ≤ 0.05 | Map loads on desktop or on demand |
| Signup and onboarding | ≤ 120 KB *proposed* | ≤ 1.5 s *proposed* | ≤ 100 ms | ≤ 0.05 | Upload works on 2G; images resized on device before upload |
| Dashboard home | ≤ 170 KB (**QUALITY**) | ≤ 2.0 s (**QUALITY**) | ≤ 100 ms | ≤ 0.05 | Chart code lazy |
| Orders inbox, menu editor, billing, settings | ≤ 170 KB (**QUALITY**) | ≤ 2.0 s (**QUALITY**) | ≤ 100 ms | ≤ 0.05 | Long lists virtualised above 200 rows |
| Kitchen display `/kitchen` | ≤ 120 KB *proposed* | ≤ 2.0 s *proposed* | bump feedback ≤ 100 ms (KITCHEN §3.8) | 0 when tickets arrive | 60 fps with 40 tickets on the low-end tablet profile |
| App, both modes (Phase 3) | — | cold start ≤ 2 s (**QUALITY**) | touch to visual response ≤ 100 ms | — | ≤ 2% slow frames, no frame > 33 ms; mode switch ≤ 300 ms *proposed*; new-order alert full screen ≤ 1 s after the push arrives *proposed* |
| Driver mode (Phase 3) | — | screen ready ≤ 1 s from run list | — | — | Works with location on and screen dimmed; battery budget set with P3 |

---

## 7. Theming: dark mode and colour schemes

### 7.1 Dark mode on every surface
- **Surfaces:** storefront, checkout, tracking, marketplace, dashboard, kitchen display, driver mode and the app in both modes.
- **Modes:** Light, Dark and System; **System is the default**, except the kitchen display, which defaults to Dark (high contrast, glanceable, less glare). The control is a three-way switch: dashboard sidebar footer, customer settings sheet, app Account screen, and every prototype screen's control pill.
- **Stored per person and per surface:** signed-in users in their profile, guests in local storage; customer pages, the dashboard and the kitchen keep separate choices.
- **No flash of the wrong theme:** a blocking inline script in `<head>` resolves the mode (stored choice, else `prefers-color-scheme`) and sets `data-theme` on `<html>` before first paint; server-rendered pages also read a theme cookie so the first byte carries the right `color-scheme`. The page follows system changes live when the mode is System. The prototype's `assets/proto.js` does exactly this.
- **Real dark surfaces:** canvas #0F0F0E, then #171716 → #1E1E1C → #232321 → #2E2E2B. No pure black except the camera and video. Elevation in dark is a lighter surface plus a hairline, not a bigger shadow.
- **Adjusted colours:** platform brand and status colours have their own dark values (§4.1); business accents get a generated dark scale (§7.2). Photos are never inverted or dimmed.
- **AA in both modes, checked automatically** (§9).

### 7.2 Per-business colour schemes (storefront)
- **One input colour.** The business picks one colour, one of 8 curated presets (Chile, Saffron, Forest, Ocean, Plum, Rose, Cocoa, Ink), or a colour suggested from its logo (dominant non-neutral colour; from the cover photo only if the logo has none).
- **Generated scale.** `design/prototype/assets/accent.js` is the reference for `packages/ui`. Working in OKLCH so the hue holds, it produces for light and for dark: `accent`, `accent-hover`, `accent-pressed`, `accent-contrast` (white or ink, whichever passes), `accent-subtle`, `accent-text` and `accent-line`.
- **Guaranteed contrast.** The business's own colour stays as the button fill whenever text on it passes: light colours (yellow, mint, pink) keep their fill with ink text, and a fill that nearly vanishes into the page (under 1.5:1) gets an edge that reaches 3:1, so the button's shape stays visible; a labelled button whose fill already reads against the page needs no edge (WCAG 1.4.11 asks for a boundary only where the component would otherwise not be identified), so it never shows a lighter rim in dark mode. Text on the fill reaches 4.5:1 (white or ink); accent used as text reaches 4.5:1 on the page and on the tint, with the hue kept and only lightness moved; hover and pressed deepen as far as text contrast allows. The fill itself only moves if it is nearly invisible on the page (under 1.25:1) or no text passes on it; then the owner sees "Adjusted for contrast" with both versions. If the move is too large for the colour to stay recognisable, the choice is **refused** with a suggested colour and a live preview, and the store keeps its current colour.
- **Fonts.** Three vetted heading styles: Clean (system sans), Classic (Fraunces, self-hosted), Friendly (system rounded). Body text is always the system sans for speed and script coverage. Classic is the one download: a 37 KB Latin subset loaded only by stores that choose it, preloaded with `font-display: optional` and a metric-matched Georgia fallback, so it never blocks render or shifts layout, and the serif name looks the same on Android and Windows as on Apple devices (`ui-serif` exists only on Apple platforms).
- **Never touches system colours.** Success, warning, danger, info, focus and kitchen age colours are fixed: a red brand never makes an error look like a button, and a green brand never looks like "paid".
- **Where it appears:** customer pages only, plus the business's logo chip in the dashboard and app. Platform colour never appears inside a storefront except the "Made with" footer line.
- **Prototype:** `store-taqueria.html` → "Brand colour" (presets, custom colour, adjust and refuse, heading style) and `themes.html` (three page types in three colours, light and dark, with the generated scales and ratios).

### 7.3 Platform themes and tokens
- The dashboard, onboarding and business mode use the platform's neutral palette in light and dark; the business colour appears only in its logo chip.
- The kitchen display defaults to dark, with larger type and age colours on bars, icons and text.
- Every colour is a semantic CSS custom property (`--surface`, `--text`, `--border`, `--accent`, `--accent-contrast`, …). Components contain no raw colours. Marked exemptions: photo and illustration stand-ins in the prototype, the camera viewfinder and the lock-screen preview, which imitate photographic or system content.

## 8. Not generic

The bar for business surfaces is the dashboards in §1: dense, calm and exact. A screen that could belong to any template fails review, however tidy it is.

### 8.1 Banned
- Rows of identical KPI cards with giant numbers and decorative sparklines.
- Purple or blue gradients, glassmorphism, glows, neon accents.
- Emoji used as icons.
- Every element in its own rounded card with a shadow; cards inside cards.
- Centred everything; hero layouts inside working screens.
- Lorem ipsum, "John Doe", round fake numbers, or numbers that do not add up across screens.
- Random accent colours per section or per chart.
- Spacing off the 4/8 px grid, or the same gap drawn differently on two screens.
- Untouched component-library defaults (the stock shadcn/ui look, or any kit's).
- Charts without a question, axes, units, a comparison or a legend.
- Tables without sorting, filtering, an empty state and a loading skeleton.
- A modal opened from a modal. Toast spam: one toast at a time, never for something already visible.

### 8.2 Required
- Dense but calm layout on a strict 4/8 px grid; hairlines over boxes; one primary action per area.
- A real type hierarchy (§4.1) with tabular figures for every amount, time and count.
- **Data tables at the benchmark level:** keyboard navigation (J/K or arrows, Enter opens, X selects, Esc closes), checkbox selection with a bulk action bar, saved views with counts, filter chips, column choice, columns hidden by priority as the table narrows (container queries) with the money column pinned so it is never cut, sortable headers with `aria-sort`, inline status, and row detail in a side panel that keeps the list visible on desktop and becomes an overlay below 1280 px.
- A command menu (⌘K / Ctrl K) on every dashboard page, and shortcuts listed by `?`.
- Real empty, loading and error states for every list and panel (prototype: `?state=empty`, `?state=loading`).
- Every KPI with comparison and context: the same weekday at the same time, a target, or both ("+14.7% vs CA$831.10 by 11:40 last Thu").
- Each chart answers one question, written as its title ("Are we ahead of a normal Thursday?"), with the answer in one line under it.
- Responsive down to tablet (768 px icon rail) and usable on phones.
- The owner's order of work: live orders first, then today, then insights.

### 8.3 Process rule
No UI code is written for a surface until its prototype has (1) an independent critic score of at least **8.5 / 10** with a pass on "looks AI-generated or template-like" for every screen, and (2) the product lead's approval. Builders use only design-system components; a one-off component fails review and either becomes a system component (states, tokens, docs, screenshots) or goes.

## 9. Design review process

1. **Before code:** a change to a token, a component or a page layout starts as a prototype change or a screenshot in the PR description.
2. **Independent design critique before any owner preview.** A reviewer who did not design the change gets the screenshots (390, tablet 834 for business surfaces, and 1440; light and dark; `en` and `en-XA`; one RTL locale where relevant) and this file, not the author's summary. Findings are written with severity: S1 blocks the preview, S2 is fixed in the same PR, S3 is ticketed. The critic scores the work out of 10 and marks every screen pass or fail on "does this look AI-generated or template-like?"; the bar is 8.5 with no fails (§8.3). The author verifies each finding against the screens before acting and records rejected findings with reasons (CLAUDE.md, Reviews). The critique is attached to the PR (P0-16, P1-26, P1-45 require it).
3. **Screenshot diff in CI, in both themes.** Playwright captures the key screens (the list in `design/tools/shoot.mjs` is the seed) at 390, 834 and 1440 in light and dark, `en`, `en-XA` and one RTL locale, with fixed data and a fixed clock, animations disabled. Any pixel difference above a 0.1% threshold fails the job and posts the diff images to the PR; an intended change is accepted by updating the baselines in the same PR, which the reviewer must look at.
4. **Automated checks:** axe (no serious or critical issues) in both themes; **token contrast in both modes** (`design/tools/contrast.py`: every token pair, light and dark) and the business accent generator (`design/tools/check-accents.mjs`: presets, sample businesses and random colours, light and dark); a lint that fails on raw colour values in components; target-size check (every interactive element's box ≥ 44 × 44 px or an allow-listed hit-area wrapper), press-feedback trace (< 100 ms), Lighthouse budgets (§6).
5. **Device check** for customer pages before release: a mid-range Android on throttled 4G and an iPhone, with the task test from STOREFRONT-STANDARD §14.
6. **Owner preview** only after steps 2–5 are green, with the critique and its fixes attached. UI code for the surface starts only after the owner approves (§8.3).

### Review checklist (the critic answers each)
- Hierarchy: is the one most important thing on the screen obvious in one second?
- Clutter: can anything be removed? Is every border, badge and colour doing a job?
- Consistency: same component, same behaviour, same words for the same thing across screens?
- Honesty: are fees, times, stock, ratings and states real and visible before commitment?
- Accessibility: contrast, targets, focus, labels, colour-only signals, reduced motion?
- Global: `en-XA` overflow, RTL mirroring, currency and time zone formatting?
- Identity: does it look like ours, not like a template, a named benchmark or an AI-generated dashboard? (pass/fail per screen)
- Not generic: does it break any rule in §8.1, and does it meet §8.2?

---

## 10. Prototype

`design/prototype/index.html` links every screen. Open it directly in a browser (no server, no build). Every screen has a Light / Dark / System control in the prototype pill.

| Screen | File | Sample business |
|---|---|---|
| Restaurant storefront, item sheet, text-only menu, brand colour picker | `store-taqueria.html` (`#open=item-pastor`, `?photos=0`, `#open=brand-picker`) | Taquería Tres Comales, Mexico City, MXN, Spanish |
| Colour schemes: one store, three colours, light and dark | `themes.html` | same |
| Cart · checkout (fee separate / included) · tracking | `cart.html`, `checkout.html?fee=separate` / `?fee=included`, `track.html` (`#state=confirming`) | same, English viewer |
| Booking: service → staff → slot → deposit | `booking.html` (`#step=1…4`) | Ìrísí Hair Studio, Lagos, NGN |
| Shop product page | `shop-product.html` | Hollow Oak Bakery, London, GBP |
| Marketplace home | `marketplace.html` | London |
| Dashboard: home, orders inbox, menu editor, billing; command menu | `dash-home.html`, `dash-orders.html` (`?sel=1`, `?state=loading`, `?state=empty`, `?palette=1`), `dash-menu.html` (`?edit=1`), `dash-billing.html` | Larch & Lane Coffee, Toronto, CAD |
| Kitchen display | `kitchen.html` | Taquería Tres Comales |
| Signup with photo-of-menu import | `signup.html` (`#step=1…5`) | Taquería Tres Comales |
| App, customer and business modes | `app.html` (`#screen=home`, `store`, `track`, `track-push`, `mode`, `biz-orders`, `biz-orders-offline`, `biz-menu`, `biz-camera`) | Toronto: Little Jollof, Larch & Lane Coffee |
| Brand sheet: mark, construction, clear space, icon, colour, type, misuse | `brand.html` | — |

Screenshots: `node design/tools/shoot.mjs` (Node 22+, Google Chrome, no other dependency) renders the full set (390 px at 1.5×, 834 px and 1440 px at 1×; light, plus dark, `en-XA` and RTL for the main screens) into `design/screens/all/`, which git ignores; CI uploads it as a build artifact on every design change. `python3 design/tools/optimise.py` then writes the curated set of about 24 key screens to `design/screens/` as lossless WebP (under 3 MB): the only screenshots kept in the repository. Critique and fixes: `design/CRITIQUE.md`.

---

## 11. Open design questions
Build these as settings or tokens with the default shown; do not block on them.
- **D-Q1. Included-mode price endings.** In all-in countries, adding the fee share to a business price produces prices like £30.24, which read as computed. Design recommendation (open for the product lead): in all-in mode the business types the price customers see (£30.00) and the fee share is derived inside it, so displayed prices stay round. The shop and booking samples show this; the checkout sample keeps exact derived amounts to show that the total is identical in both modes.
- **D-Q2. Brand display face.** Proposal: Schibsted Grotesk for platform titles and big figures only (§4.1); storefronts keep system fonts and the business's heading choice, so the storefront budget is unchanged. Swap by changing `--font-platform`.
- **D-Q3. Platform accent.** Proposal: "ember" (#C8431A light, #F0784A dark) on warm paper neutrals, in `design/prototype/brand.html`. Final colours replace four tokens and must pass `contrast.py`.
- **D-Q4. Dark mode on customer pages.** Default: follows the system. If a business's photos look poor on dark, a per-business "light only" option may be added.
- **D-Q5. Ratings on the storefront.** Not shown until verified reviews exist (STOREFRONT-STANDARD §8); the marketplace card layout already reserves the slot so adding them causes no shift.
- **D-Q6. Plan currency on bills.** The price book holds a per-currency plan price, but no CAD value is set yet, so the prototype bill shows the plan in US$ and fees in CA$ on separate lines. Default: never add amounts in two currencies into one total; show both until the price book has the local price (PRODUCT Q7).
- **D-Q7. Business colour in dark mode.** Default: generated dark scale (§7.2). Option: let a business also pin an explicit dark colour, still checked by the generator.
- **D-Q8. Storefront cover proportion.** This file now specifies a shorter cover (5:2 phone, about 4.5:1 desktop) with the logo beside the name; `STOREFRONT-STANDARD.md` §1 row 1 still says 16:9 / 3:1. If the product lead accepts the change, that row is updated in its own PR.
