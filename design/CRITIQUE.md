# Design critique and fixes

Two rounds of independent critique. In each round, the reviewer did not design the work and got the screenshots, the prototype and the specs, not the designer's summary. Every finding was checked against the screens or the source before acting. Findings that were rejected say why, with evidence.

Severity: **S1** blocks the owner preview, **S2** is fixed now, **S3** is polish.

---

## Round 1: first full prototype

The critic's summary: "careful and consistent … reads as a well-made generic delivery template rather than its own product." The platform identity was an orange dot, the type had no voice, and the dashboards lacked density discipline: no sticky actions, money was truncated, and the chart had no axes.

| # | Sev | Finding | Resolution |
|---|---|---|---|
| 1 | S1 | Included-fee checkout had no service-fee line; the fee appeared only in fine print. | **Fixed.** Included mode now has ledger rows "Service fee (8%), included in prices" and "IVA (16%), included in prices", plus a note that the total is the same in both modes. The duplicate Items = Total row is hidden when there is no tip. |
| 2 | S1 | Orders list truncated prices ("CA$12.4") and clipped tabs. | **Fixed by redesign.** The orders page is now a data table. Columns hide by priority from the width the table actually has (container queries), and the Total column is pinned so money is never cut. Views scroll with a fade. |
| 3 | S1 | Accept/Reject sat below the fold while the alert repeated. | **Fixed.** The detail panel has a sticky footer with ready-time chips and Accept (keyboard: A). |
| 4 | S1 | The booking summary showed choices the customer had not made yet, and the add-ons did not change the total. | **Fixed.** The summary shows "Choose a stylist" and "Pick a time" until those steps are done. Add-ons add ledger lines and recompute the fee share and the balance. |
| 5 | S1 | A kitchen ticket was clipped, with no sign that more tickets existed. | **Fixed.** Tickets now sit in a wrapping grid of whole tickets (`auto-fill, minmax(260px, 1fr)`), so all 5 open tickets are visible at 1440. |
| 6 | S2 | WhatsApp updates were pre-ticked. | **Fixed.** Unticked by default (opt-in). |
| 7 | S2 | Platform terracotta leaked onto business pages through `.link`. | **Fixed.** Customer links use the generated `--accent-text`. The platform colour never appears inside a storefront except the "Made with" line. |
| 8 | S2 | Tracking said "ready" while the order was still being prepared, and "I'm here" was primary too early. | **Fixed.** The label now reads "Pickup · ready between". "I'm here" is an outline button until the order is ready. |
| 9 | S2 | Timers looked like clock times ("18:14", "9:41"). | **Fixed.** Kitchen ages show whole minutes, with a LATE tag. The booking hold reads "9 min 41 s left" and announces "1 minute left". |
| 10 | S2 | On mobile, the booking deposit and policy came after the contact details. | **Fixed.** A deposit line (deposit now, balance at the salon, fee included, free cancellation window) sits above Name on phones. |
| 11 | S2 | The cart-bar total and the cart total differed without explanation. | **Fixed.** The bar is labelled "Subtotal". The fee is added at checkout, as the store page says. |
| 12 | S2 | The store page lacked the contact action that other customer pages have (WCAG 3.2.6). | **Fixed.** A call button now sits in the same top-end slot as on the other customer pages. |
| 13 | S2 | Some tap targets were under 44 px: cart line actions, standalone links, the side navigation. | **Fixed.** Cart line actions are 44 px. Links have a 44 px hit area. Side navigation is 44 px on touch. The dense-desktop rule is written in DESIGN.md §4.8. |
| 14 | S2 | Mobile order rows relied on colour alone, and the "New" tab showed every order. | **Fixed by redesign.** The status pill always carries an icon and text. Views filter, and each shows its count. |
| 15 | S2 | The menu editor squeezed the item names into about 95 px. | **Fixed by redesign.** The editor is a drawer over a full-width table. The redundant Category column was removed because rows are grouped by category. |
| 16 | S2 | Billing showed plan tiers that the critic believed were undecided. | **Rejected.** PRODUCT.md Q8 is marked DECIDED and lists Starter US$29 + 8%, Growth US$79 + 5% and Pro US$199 + 2%. |
| 17 | S2 | Billing added two currencies into one total. | **Partly fixed.** No total adds two currencies any more: amounts read "US$29.00 + CA$1,965.30", with the reason under the plan line. A CA$ plan price was not invented, because the price book has no CAD value yet. This is now open question D-Q6. The dashboard wording "Paid by customers · billed 14 Dec" was removed. |
| 18 | S2 | Sign-in buttons used generic icons that look like phishing. | **Fixed for the prototype.** Neutral provider-initial marks replace the globe and lock icons. The product uses each provider's official button assets (DESIGN.md §4.4). |
| 19 | S2 | The blurred plates read as unfinished, and no screen showed the text-only state. | **Fixed.** `store-taqueria.html?photos=0` shows the finished text-only menu: no grey boxes, the cover is a field in the business colour, and featured items become text tiles. The plates stay as photo stand-ins and are documented as such. |
| 20 | S2 | The marketplace showed ratings that v1 cannot have. | **Fixed.** Ratings were removed (STOREFRONT-STANDARD §8). |
| 21 | S2 | On the product page, Add to basket was below the fold, the variants wrapped, and "Only 4 left" used alarm styling. | **Fixed.** A sticky buy bar on phones, a three-up variant row, and a neutral "4 left". |
| 22 | S3 | Several desktop edges did not line up. | **Partly fixed** (desktop cover now 3:1, capped at 440 px). The rest is listed for the build in `packages/ui`, where layout primitives replace page-level CSS. |
| 23 | S3 | Cart titles broke before units ("500 / ml"). | **Fixed.** Non-breaking spaces before units and counts. |
| 24 | S3 | The desktop cover was 4.2:1 instead of 3:1. | **Fixed.** 3:1 with a cap. |
| 25 | S3 | Dashboard home details: button heights, a chart with no axis, a truncated business name. | **Fixed by redesign.** The chart has a y-axis, hour labels, a "now" marker, a legend and a one-line answer. Controls share one height. |
| 26 | S3 | Billing layout and wording ("Refund reversals"). | **Fixed by redesign.** "Fees returned on 3 refunds"; plans are a comparison table that uses the business's own last 30 days. |
| 27 | S3 | Signup review: a "—" placeholder and a count that did not match. | **Fixed.** The placeholder reads "Add price", and the copy reads "2 prices need a look and 1 label needs confirming". |
| 28 | S3 | Signup import: Review was enabled while reading, and the primary action on desktop was the camera. | **Fixed.** Review is disabled with "Reading your menu · about 20 s". Upload is primary at ≥ 1024 px. |
| 29 | S3 | Booking: the same icon for morning and afternoon, "Next free", and low-contrast "Full". | **Fixed.** Different icons, "Next available", and `--text-2` for Full and Closed. |
| 30 | S3 | The 390 checkout shots for the two fee modes were identical. | **Fixed.** Checkout shots are full-page, so the summary is captured. |

### Brief changes during round 1, and what they added

The product lead's brief changed during round 1. These items were added:

- **Dark mode and colour schemes (DESIGN.md §7).**
  - Light / Dark / System on every screen, stored per surface, set before first paint.
  - A per-business accent generator (`assets/accent.js`) that adjusts or refuses colours, with 8 presets and 3 heading styles.
  - A brand colour picker, a showcase of three colours in both modes, and dark screenshots.
  - A contrast check of every token pair in both modes, and a random-colour test for the generator.
- **A "Not generic" bar for dashboards (DESIGN.md §8).**
  - The four dashboard screens were rebuilt.
  - Home now runs live orders first, then today, then insights.
  - Orders is a Linear/Stripe-grade data table with a command menu, shortcuts, tablet layouts, and empty and loading states.
- **Working name and wordmark.** The type-only wordmark has an ember ring "o", plus an app icon and the "Ember on paper" palette (`brand.html`).
- **One app with two modes.** Nine native screens at 390 px (`app.html`). The app rules are in DESIGN.md §5.7.

---

## Round 2: after the fixes and the brief changes

A second critic, briefed with the screenshots only, scored the work after the dark mode, colour scheme, dashboard, brand and app changes.

**Score: 7.0 / 10. Below the 8.5 gate.** Per area: customer web 7.5, dashboard 7.5, app 6.5, theming 7.5, brand 5.0.

### "Looks AI-generated or template-like?" (FAILs only)

| Screen | Why it failed | Resolution |
|---|---|---|
| marketplace (all widths) | Greeting-style hero, a row of circle category icons, card grid: every delivery app. | Fixed. The place is the title ("Hackney", with the open count and time), categories are a text tab row, and a dense edge-to-edge "Soonest" list shows honest ready and free times before any photos. |
| app-home (light and dark) | "Hungry, Jordan?" greeting plus circle icons. | Fixed. Same treatment as the marketplace: place as title, text tabs, "Soonest" list. |
| signup-account (390, 1440) | Centred card on a blank page. | Open. Kept for round 3; the flow content is right, the frame is generic. |
| shop-product-1440 | Stock two-column product page. | Open. |
| store-brand-picker-390 | Browser-default buttons, no gutters. | Fixed (S1 #3). |
| brand-1440 | Swatches rendered blank; the page read as a template. | Fixed (#18, #20). |

### Findings and what happened to each

| # | Sev | Finding | Resolution |
|---|---|---|---|
| 1 | S1 | dash-home-390: the Live orders header overflows; "Pause new orders" is cut. | Fixed. The header wraps onto a second row; the helper text hides below 768 px. |
| 2 | S1 | dash-home-834: the three lanes are crushed. | Fixed differently. A container query stacks the lanes below 900 px of card width, so nothing clips. A New / Preparing / Ready segmented view was considered; stacking keeps every open order visible at once, which matters more at a counter. |
| 3 | S1 | store-brand-picker-390: no body gutters, browser-default buttons. | Fixed. 16 px gutters; the logo suggestion is a `.link`, "Use suggestion" is an outline button. |
| 4 | S1 | Orders detail: "Total paid" hidden under the sticky footer. | Fixed. The panel body has 40 px of end padding and the total uses the receipt ledger. |
| 5 | S2 | Numbers disagree across screens. | Fixed. #1043 is 5 items everywhere; home says "7 open · 1 scheduled" against Open 8; the app clock reads 11:58 after events at 11:52 and 11:54; empty, loading and error states zero or blank every count and badge. |
| 6 | S2 | The loading skeleton does not match the table's columns. | Fixed. Skeleton cells copy each header's classes, so hidden and pinned columns match. |
| 7 | S2 | No error state; no menu loading state; the shortcuts sheet is not shot. | Fixed. `?state=error` ("Couldn't load · Retry now", with what still works); `dash-menu-loading`, `dash-orders-error` and `dash-orders-keys` are shot. |
| 8 | S2 | Chart "past" bars at about 1.2:1. | Fixed. They use `--border-strong`. |
| 9 | S2 | The cart bar reads as a floating pill. | Fixed. The whole bar is the accent, square, through the safe area. |
| 10 | S2 | The ledger signature is missing from the dashboard. | Fixed. The orders detail and the billing "next bill" use the dotted-leader ledger. |
| 11 | S2 | Two radio styles; checkout puts the control at the end. | Fixed. Every radio has its control at inline-start. |
| 12 | S2 | Too many cards on dashboard home and billing. | Partly fixed. Billing's right column is one panel with hairline sections. Home keeps its cards; flagged for round 3. |
| 13 | S2 | Native selects in the menu drawer; letter provider marks. | Selects fixed (one styled select with a chevron). Provider marks stay letters: the real marks need each provider's brand guidelines, which is not prototype work. |
| 14 | S2 | "Confirm" chips under 44 px; kitchen bar text under 18 px. | Fixed. Hit areas extend to 44 px; kitchen header and footer text is 18 px. |
| 15 | S2 | Quantised screenshots distort colour. | Fixed. Screenshots are lossless now (`tools/optimise.py`); the folder is 13 MB instead of 5. |
| 16 | S2 | Missing pseudo-locale, RTL, dark brand, dark booking 1440 and dark app menu shots. | Fixed. `?lang=en-XA` and `?dir=rtl` work on every page; those five shots exist. The RTL shot found a real bug (the "15–20 min" range rendered "20–15"); numbers and ranges are now bidi-isolated. The en-XA shot shows the orders Payment column clipping at 1440; open for round 3. |
| 17 | S2 | app-track has no ETA hero or progress bar. | Fixed. The web tracking hero (big time range plus progress bar) is shared by the app. |
| 18 | S2 | brand.html swatches collide with `.chip` and show no colour. | Fixed. Dedicated `.swc` swatches; long token names wrap. |
| 19 | S2 | Marketplace and app home look generic. | Fixed (see the table above). |
| 20 | S2 | The wordmark depends on the platform's rounded font. | Fixed. The wordmark is drawn geometry (circles and monoline stems, `assets/dalo-wordmark.svg`), identical on every device. `brand.html` shows three directions: A monoline (proposed), B heavy, C ember dot. |
| 21 | S3 | Booking step 1 has no title; summary shifts; "Pick a time" at slot-1440. | Partly fixed: step 1 now has its title ("What would you like?"). The summary shift and the slot-1440 summary are open. |
| 22 | S3 | Orders title shown twice. | Fixed. The page shows "Open orders · times are Toronto time" under the top-bar title. |
| 23 | S3 | Views use a boxed active state; the spec says underline. | Fixed. |
| 24 | S3 | Groups show fewer rows than their count with no "N more" row. | Fixed. "Show N more in <group>". |
| 25 | S3 | App rail gutter, mode-sheet close, tab bar saturation. | Gutter and saturation fixed; the mode sheet close is open. |
| 26 | S3 | Kitchen header wraps. | Fixed by the 18 px bar text rules; recheck in round 3. |
| 27 | S3 | Signup prices need an MX$ prefix. | Fixed. Every price field carries the currency prefix, and option prices read "+MX$6". |
| 28 | S3 | The Open dot is grey at 1440. | Fixed. The status dot takes the success colour in the switcher at every width. |

**Gate status.** The prototype does not pass the 8.5 gate yet. Under DESIGN.md §8.3 no UI code starts until a critic scores it at 8.5 or more and the owner approves. Round 3 follows.

---

## Round 3: after the round 2 fixes

A third critic, also given only the screenshots, read all 87 of them.

**Score: 7.7 / 10. Still below the 8.5 gate.** Per area: customer web 7.5, dashboard 8.3, app 7.6, theming 8.0, brand 7.0.

### "Looks AI-generated or template-like?" (FAILs only)

| Screen | Why |
|---|---|
| store-taqueria (all), app-store, cart, shop-product | Every photo is the same blurred placeholder plate or bokeh hero. |
| marketplace (390, 1440) | Bokeh cards with monogram tiles. |
| signup-account (390, 1440) | A centred sign-in card with letter glyphs instead of the real provider marks. |
| brand-1440 | A lowercase geometric wordmark with a coloured final letter is a common startup pattern. |
| index (390, 1440) | A generic design-system landing page. |

### Fixed before delivery

| Sev | Finding | Fix |
|---|---|---|
| S1 | brand-dark: the paper tile turned dark; white on the dark-mode ember failed AA. | The paper and ember tiles, and the app icon, are fixed artwork in both modes. |
| S1 | app-biz-orders: the status bar said 11:58, after "Accept · ready 11:48". | The business screens run on the dashboard clock (11:40); the customer screens on 11:58. |
| S2 | dash-orders-error: the "Taking orders" pill stayed green while offline. | It turns amber and reads "Reconnecting". |

### Open, in priority order (the critic's path to 8.5)

1. **Imagery.** Replace the blurred placeholders with art-directed photography, or design the no-photo storefront (`?photos=0`) as the default for the prototype. This one change moves the storefront, marketplace, app, cart and product screens most.
2. **Pseudo-locale pass.** The en-XA shots show strings that never reached i18n ("ASAP", "Times are Mexico City time", "accept · 2 min", "HST", "8 orders · live"), the orders Payment column clipping under Total, and wrapped tip buttons. In product code every string goes through i18n (CLAUDE.md, definition of done); the prototype still needs a pass so the screenshots prove it.
3. **Consistency and state truth.** One radio component (four drawings remain: checkout, booking, billing, item sheet); skeletons that copy the loaded columns on the menu table; the booking summary updates when a slot is picked and does not move between steps; the dashboard chart treats the current hour as a projection; no ⌘K hint on touch; one desktop grid for cart, checkout, track and booking.
4. **Brand.** The wordmark direction needs a less familiar idea than a coloured final letter; the three drawn directions are the starting point, and the name is still pending trademark clearance.
5. **Smaller items.** Kitchen ticket headers wrap after "Delivery ·"; marketplace copy should read "Open slot 15:30" and "Arrives 14:50"; the marketplace header and content widths differ at 1440; the 440 px store hero pushes the menu below the fold at 1440; the themes previews cut the "Recomendados" heading; camera screen controls sit on the page outline; booking deposit stacks three notices; fee-inclusive prices need a rounding rule (an open product question, not a design decision); the app's account button duplicates the Account tab; the shortcuts sheet should group each chord.

**Gate status.** 7.0 in round 2, 7.7 in round 3. The prototype is not approved: under DESIGN.md §8.3 no UI code starts until a critic scores it at 8.5 or more and the owner approves it.
