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

## Round 4: after the round 3 fixes

Before this round, these round 3 items were fixed:
- photography: 34 licensed photos, listed in `prototype/assets/CREDITS.md`;
- one radio drawing;
- booking summary state;
- the pseudo-locale now reaches dynamic strings;
- the brand is narrowed to one recommendation (Ledger) and one alternative (Ring);
- signup step 1 uses the real provider marks beside a "what happens next" list;
- the index is now a text directory;
- the chart shows a projection for the partial hour;
- ⌘K hints are hidden on touch;
- the kitchen ticket header no longer wraps;
- marketplace copy and the store hero at 1440 are fixed;
- themes previews, camera controls, the app account button and the shortcut chords are fixed.

A fresh critic saw only the screenshots and pages. It was not given this file or the spec.

**Score: 7.4 / 10.** Strongest areas: dash-orders 8.3; dash-home, dash-menu, kitchen and track 8.0.

### "Looks AI-generated or template-like?" (FAILs only)

| Screen | Why |
|---|---|
| store-taqueria-nophotos | Brand-red gradient cover and an initials tile over text cards in empty boxes. |
| shop-product | Soft dough macro as the hero; prices like £30.24 read as computed. |
| signup-account | Stacked provider buttons, an "or" divider and a magic-link card read as a stock auth kit. |
| signup-import | Centred dashed dropzone, beige skeleton "paper" thumbnails. |
| app-biz-camera | The viewfinder showed coloured bars, not a menu. |

### Fixed after round 4

| Sev | Finding | Fix |
|---|---|---|
| S1 | The taquería flow switched from Spanish (store) to English (cart, checkout, track) and from `$185` to `MX$185.00`. | Cart, checkout and track are es-MX. Amounts are `$0.00` everywhere in the flow. |
| S1 | Fee base said "productos y el envío" on the store, "items before tax" at checkout. | One sentence everywhere: 8 % of items before tax. |
| S1 | Initials tiles stood in for every logo. | Thirteen drawn fictional marks (`prototype/assets/marks/`) on store, booking, marketplace, app and dashboard. The initials stay only as a text fallback. |
| S1 | Menu import showed skeleton paper. | A typeset printed menu (the taquería's own paper menu) on signup steps 3 and 4 and in the camera. Read lines are highlighted; the checked line is outlined. |
| S1 | Product hero did not show the product. | The banneton photo leads at full resolution, then the loaf, then the starter. |
| S1 | Fee-included prices like £30.24, ₦8,640. | The samples use round all-in prices (£30.00, ₦8,500). The rule stays an open product question (DESIGN.md D-Q1). |
| S1 | Offline screen still said "Taking orders" in green. | Amber "Offline · reconnecting". Accept buttons read "Paused · offline" with a lock icon. |
| S2 | Customer pages at 1440 used mismatched container edges. | App bar, booking progress, marketplace header, tabs, chips and list share the page column. |
| S2 | Dark selected segment read as recessed. | In dark mode it rises above its track. |
| S2 | Dark product CTA looked disabled; disabled buttons failed contrast. | Warmer bakery accent. Disabled buttons use a muted fill with text at 4.5:1 or more. |
| S2 | Ghost divider before the pinned Total. | The edge shadow shows only while the table scrolls sideways. |
| S2 | Status vocabulary differed between web and app tracking. | One set: placed, payment confirmed, accepted, preparing, ready. |
| S2 | The bill added US$ and CA$ amounts. | The fees total is shown in CA$, and the plan is a separate US$ charge, never added together (DESIGN.md D-Q6). Plan prices stay as decided in the docs. |
| S2 | en-XA: business data was pseudo-localised; tabs and Payment clipped. | Business data slots skip the pseudo-locale. View tabs scroll with a fade. The Payment column steps aside in narrow tables. |
| S2 | Mobile live-orders header and KPI tiles wrapped badly. | The actions get their own full-width row on phones. Comparisons are shortened to "vs CA$831.10". |
| S2 | App tracking: the progress bar touched the buttons. | 24 px gap. |
| S3 | Kitchen said "late" four times; panel note cut mid-sentence; billing radios over-indented; two money-input styles; empty table kept an active select-all; RTL share arrow; 36 px add button; headline widows. | All fixed. |

**Not changed, with reasons.**
- **Loading and error tables use the full width.** The detail panel is closed while there is no selected order, so the same table shows more columns. The loaded table does the same when its panel is closed.
- **Photography styles within one menu.** These are sample photos from a photo library, not a shoot. Before launch, each sample business needs one art direction.

## Round 5: after the round 4 fixes

A fresh critic saw only the screenshots and pages.

**Score: 7.6 / 10.** It found the numbers reconcile across screens (tax, fees, tips, totals), with one exception in menu import. Strongest: dash-orders 8.5, dash-home 8.4, kitchen 8.3, shop-product 8.2.

### "Looks AI-generated or template-like?" (FAILs only)

| Screen | Why |
|---|---|
| brand | In product chrome the mark reduced to "lowercase geometric + coloured full stop", and the icon was a letter in a squircle. |
| booking-staff | Initials on coloured circles for stylists. |
| signup-account | Standard provider stack and a numbered checklist; the QR was a grid glyph. |

### Fixed after round 5

| Sev | Finding | Fix |
|---|---|---|
| S1 | Menu import contradicted itself (horchata 35 vs 38; 3 vs 5 categories; Tacos 5 vs 4). | Photo, draft, storefront and cart agree. "5 categories, 14 items"; Tacos 4, Bebidas 2. |
| S1 | Desktop customer flows looked like stranded phone columns. | Business name leads the desktop app bar. Section heads 20 px; body steps up. The summary is sticky. Pairings become a 3-up grid. |
| FAIL | Brand mark generic at chrome sizes. | The receipt leader is part of the mark at every size (three dots in chrome, seven in lockups). The app icon is three leader dots settling into the ember point, on ink. Palette and rules sit on 4- and 2-column grids. Contrast ratios are shown only for text colours. |
| FAIL | Stylists as initials. | Each stylist shows two photos of recent work (backs of heads, no faces), specialty and next free time. |
| FAIL | Stock sign-in. | Step 1 leads with claiming your link (with availability), then one compact row of sign-in methods, beside a live preview of a real storefront. |
| S2 | Pictogram business marks. | Sample businesses have typographic lockups (Tres Comales, Ìrísí, little jollof, L&L). Lists use each business's own photo; card overlays are removed. |
| S2 | No typographic voice. | Business display faces: the sample taquería, bakery and salon use the serif pair from the business font setting. The platform chrome stays sans. |
| S2 | Mismatched food photography (studio suadero). | Suadero replaced with an overhead street-taco shot. Sold-out thumbnails keep their colour at 40% opacity. |
| S2 | Kitchen chrome in English for a Mexico City taquería. | The KDS is in es-MX (Listo, Tarde, Preparar ya, Total del día). |
| S2 | Shortcut chords split across the row; tabs overflowed with the panel open. | kbd chips no longer push apart. "Delivery only" moved to the filter row. |
| S2 | Booking date strip wider than its column. | On desktop the strip fits the column exactly. |
| S2 | Offline: Reject still enabled. | Both actions are paused while offline. |
| S2 | Status bar unreadable on a bright cover. | Soft top scrim. |
| S3 | Wrapping fee/IVA labels; "Sin propina" wrap; menu "0 min", "No description", "+CA$0.00"; duplicate quote time on home; fee note copy; weak item-sheet scrim; mobile price field width; push primer bell; camera showing the wrong business. | All fixed. |

## Round 6

A fresh critic saw only the screenshots and pages.

**Score: 7.7 / 10.** The money reconciles everywhere and data carries across screens (order 4127 from checkout to the kitchen). Held back by typeset business logos, system-only type, sparse and misaligned desktop customer pages, and soft or mismatched photos. Strongest: dash-orders 8.5, dash-home 8.3, signup-review 8.3, track 8.2, dash-menu-edit 8.2.

### "Looks AI-generated or template-like?" (FAILs only)

| Screen | Why |
|---|---|
| signup-account | At 1440: a small form beside a floating phone mock with a centred caption, the stock signup composition. |
| brand | Rounded lowercase wordmark; at chrome sizes the leader dots read as "dalo…"; a stock swatch-card guideline page. |

### Fixed after round 6

| Sev | Finding | Fix |
|---|---|---|
| FAIL | Signup step 1 composition. | Split edge to edge: a 56 px title, the link claim and sign-in on paper; on the right, the real storefront in a window whose address bar follows the typed link, and a printed table card with a working QR code (`assets/qr.js`, checked by a QR reader) that updates as you type. |
| FAIL | Brand. | The wordmark is Bricolage Grotesque ExtraBold turned into outlines, ending in one ember point; nothing trails the point at any size. The app icon is the d and the point. The alternative is the monoline drawing with the same point. The brand page is an editorial spread: where the point comes from (a real receipt), the two options with trade-offs, real-size uses, the type pair, the palette as a ledger with a proportion bar, and the rules. |
| S1 | Business logos typeset in CSS, overflowing their tiles. | Each sample business has an SVG logo file (three comales, a braid, a larch, a bowl of jollof). They crop to any tile and never take the theme accent. |
| S1 | Allergy under-signalled. | `--allergen` token: a filled red block with an icon and "Allergy" / "Alergia", on the phone, the kitchen display and the dashboard (row tag and detail). Never used for anything else. |
| S1 | Soft desktop photos. | The taquería hero uses 1440 and 2880 px sources (`image-set`); the item sheet uses a 1120 px wide crop. |
| S2 | System font only. | Platform titles and big figures use Bricolage Grotesque (OFL, self-hosted, 83 KB). Storefronts keep the business's own heading style. |
| S2 | Desktop customer grid. | The bar's title starts at the content edge with Back in the gutter; dividers run the content width; the end icon lines up with the summary. |
| S2 | Pseudo-locale clipping. | Tip options fold to two per row when a label would not fit; dashboard toolbars measure themselves and drop button labels to icons when tight. |
| S2 | Ìrísí accent cut in the app bar. | App bar titles have room for stacked accents. |
| S2 | Recommended cards misaligned. | Names take two lines of room; prices share a baseline. |
| S2 | Kitchen header wrap; scheduled ticket green; "Total del día". | "Tarde · 14:02"; the icon stays with its label; scheduled tickets have a neutral bar; the panel is "Por preparar". |
| S2 | Accent recoloured a business logo. | Logos are image files. |
| S2 | Stylist photos did not match captions. | New back-of-head braid photos with one colour grade; captions match (knotless and beads; cornrows and feed-ins). |
| S2 | Selection styles differed. | One rule: short single choices fill with the business colour; selected cards get an ink border. |
| S2 | Amber overloaded. | On-time states are neutral; amber only past a threshold; "Cash due" is plain text. |
| S2 | Booking deposit top cramped. | 24 px above the title; the deposit split and how it is paid sit above the button. |
| S3 | Cart serif chip and count; duplicate dashboard titles; empty Orders without actions; marketplace gap, card offset and truncation; product title wrap and option grid; billing bars; reorder shown too early; phone placeholder; brand-picker button; Back alignment; index lead. | All fixed. The billing chart's text alternative had a wrong currency on one week, now corrected. |
| S2 | Included-mode checkout changes line prices. | Kept, per §3.2 (the total is identical in both modes); a note says the menu and cart show the same included prices in that mode. D-Q1 stays open. |

## Round 7

Fresh critic, screenshots and pages only. Overall 7.5. "Looks AI-generated or template-like?": FAIL on index, brand, themes and signup-account; PASS elsewhere. Best: signup-review, dash-orders, kitchen, store-taqueria (phone), track, booking-slot, app-biz-orders-offline, app-biz-camera.

### Fixed after round 7

| Sev | Finding | Fix |
|---|---|---|
| FAIL / S1 | Brand generic: coloured period, a trendy display face, a numbered editorial spread. | New mark: the bowls of d, a and o are the rounded rings of a QR position marker; the o is a whole marker with an ember centre. Every printed QR code uses the same marker shape in the business's colour, so the mark and the product share one form. Platform face is now Schibsted Grotesk (OFL, 50 KB). `brand.html` is a usage sheet: primary mark, icon, ink / ember / one-colour versions, construction on its module grid, clear space and minimum sizes, the mark in product (table card, header, footer), the colour table with contrast, type, four misuse examples and the monoline alternative. |
| FAIL / S1 | Signup step 1: tilted card over a cropped browser. | One object at actual size, straight on: the table card with the real QR code and address, updating as the link is typed. "Step 1 of 5" eyebrow; the form edge matches the logo. |
| FAIL | Index read as a stock landing page. | A review board: a one-line title, a facts list, eight screenshot thumbnails to start with, then the dense directory. |
| FAIL | Themes: three identical heroes. | Each column shows the item sheet, where the business colour drives the add button, the selected option and the links; logos and photos never change. |
| S1 | Fee looked wrong against the subtotal. | The fee line states its base: "8 % de $159.48 sin IVA", in the cart, checkout and tracking. |
| S2 | Middots and questions in labels. | "Accept for 11:48", "Continue", "Paused while offline"; chart titles are plain nouns ("Service fees by week"). |
| S2 | Scalloped receipt rows. | Removed; dotted leaders stay on totals only. |
| S2 | Desktop customer pages on a different column. | One 1136 px column, the storefront's, for cart, checkout, tracking and booking; banners and progress start on the content edge. |
| S2 | Orphans. | `text-wrap: pretty`; portion sizes and times use no-break spaces; the deposit box stacks on phones; "With banneton". |
| S2 | Selection styles. | One selected state everywhere on customer pages: ink border on a light tint. The business colour fills only the main action. DESIGN.md updated. |
| S2 | Booking said "next free today 15:00" against a full Thursday. | "Next free Fri 10:30"; radios align to the first line of each row. |
| S2 | Skeletons did not match the loaded table. | Skeleton columns take the loaded widths; the header says "Loading your menu…" instead of dashes. |
| S2 | Overlays differed. | One overlay: ink at 40 % for sheets, dialogs, the palette and the side panel. |
| S2 | Duplicate shortcut, weak status-bar scrim, marketplace without images above the fold. | One ⌘K (search); a stronger top scrim; 60 px photos in Soonest. |
| S3 | Prep times to the second, "Busy +10", duplicate "2 new", camera price mismatch, mixed time-of-day icons, basket badge on the glyph, sold-out tile looked selected. | Rounded to minutes; "Add 10 min to quotes"; one count; prices match; plain labels; badge offset; sold-out tile has no fill. |

## Round 8

Fresh critic, screenshots and pages only. Overall 8.2. FAIL: index, themes; narrow FAIL: storefront, shop-product (category templates). Best: dash-orders, signup-review, kitchen, app-biz-orders-offline, signup-account, checkout-separate, booking-slot, brand.

### Fixed after round 8

| Sev | Finding | Fix |
|---|---|---|
| S1 | Storefront matched the delivery-app store page. | Short 5:2 cover; the logo beside the name on the page surface, not over the photo; the facts as one line of text; section headings in the business's heading face; with no photos, the cover is a band of the business colour and Recommended is a plain list. |
| S1 | Product page was the default commerce layout. | On desktop the photos run to the window edge and stack; the buy column is narrow; the kit options are a list. |
| FAIL | Index: generic thumbnail grid. | Four journeys as storyboards (customer order, booking, owner setup and counter, owner on a phone), numbered steps with real screens; the full directory follows. The phone header is one row. |
| FAIL | Themes: identical frames, cropped button. | Three page types (item sheet, booking, product) each in its colour, full height so the main action shows; the scale swatches are labelled; copy states the rule (colour on the main action, radios, progress and links; ink border for selected tiles). |
| S2 | Tabular display figures read as a typewriter. | Display sizes use proportional digits; tables and totals stay tabular. |
| S2 | Middle dots stranded at line starts. | Short tokens after a dot keep their words together, and the dot stays with the token before it; Soonest puts the time under the name on narrow phones. |
| S2 | App icon vanished on dark. | Ink tile background and a faint ring in dark mode. |
| S2 | Phone review had no photo. | Each line to check carries a strip of the photo with "See photo". Especialidades added in photo order; an empty price shows "—". |
| S2 | dash-home phone actions clipped; extra ⌘K. | Two equal buttons that wrap; Quick actions removed (search is the one ⌘K). |
| S2 | Two phone tab sets. | Home, Orders, Menu, More in both the app's business mode and the phone dashboard. |
| S2 | Orders skeleton changed the columns. | The loading state keeps the loaded columns and the detail panel (as placeholders); bars fit their columns. |
| S2 | Allergy tag skipped by translation. | Only the customer's name is marked not to translate. |
| S2 | Checkout copy. | "Los precios ya incluyen la tarifa de servicio (8 %) y el IVA."; "cubre esta página de pedidos"; tracking says "Te avisamos aquí". |
| S3 | Assorted. | Fee base on its own line with full leaders; pseudo-locale tip labels wrap; sheet ring and shadow on desktop; recommendation price under the name; booking Change links top-aligned, deposit box removed on desktop; solid quick filters; indeterminate select-all; one preparing icon and a bag on Ready; Show more rows in the app menu; neutral import icon; "Reorder" as text; suggested colour with a swatch; billing labels ("so far", plan prices in US dollars, all-in countries); brand sheet labels and spacing; non-breaking hyphen in the product name. |

## Round 9

Fresh critic, screenshots and pages only. Overall 8.3. FAIL: marketplace (desktop) only. Best: dash-orders, signup-review, themes, store-taqueria (phone), shop-product, kitchen, app-biz-orders-offline, booking-slot.

### Fixed after round 9

| Sev | Finding | Fix |
|---|---|---|
| S1 | The colour picker darkened light brand colours into mud. | New rule: the business's own colour stays as the fill whenever text on it passes (light colours take ink text); a pale fill gets a 3:1 edge so the button's shape stays visible; only links and text darken, keeping the hue. Picker copy: "Your colour stays on buttons, with dark text. Links use a deeper shade". Hover and pressed always deepen. `check-accents.mjs` checks the new rules on 415 colours. DESIGN §7.2 updated. |
| S1 | The serif business name depended on Apple's `ui-serif`. | "Classic" is now Fraunces, self-hosted (OFL, 37 KB Latin subset), loaded only by stores that pick it, with a Georgia fallback; the same on Android, Windows and Apple. |
| FAIL | Desktop marketplace looked like a template. | "Soonest" is the page: one column, ready times as headline figures. "Open near you" shows each business in its own colour and heading face, two to a row, no hearts. |
| S2 | Unstyled "See photo" buttons. | Outline pill buttons. |
| S2 | "Abierto" sat below its value. | The dot is inline; the label and value share a baseline. |
| S2 | Error-state table header too narrow. | Widths are pinned only while loading. |
| S2 | Cart pairings had no add control. | A short list of three with a round add button each, smaller than the order. |
| S2 | Import step mostly empty. | Larger photo thumbnails and a fuller live list grouped by category, with the missing price flagged as it is read. |
| S2 | Brand sheet product cards looked like wireframes. | A real marketplace header and a real storefront footer. |
| S3 | Assorted. | "Detalles" inline; storefront order column aligned to the logo; item sheet title in the business face; product header in the bakery's face; stylist availability on its own line; tip tiles fold instead of clipping; sand for bulk selection; ink radios in the dashboard; "+10 min"; the kitchen's pacing chip on phones and only the late ticket's Listo bright; no amber outline on one New card; offline hides the swipe hint; Show more rows without an add tile; index locale labels; blurrier doubtful price in the photo; brand sheet dark artboards and photo label. |

## Round 10: three-critic panel

From this round on, each round is judged by a panel of three fresh critics who work independently. Each sees only the screenshots and the pages. The gate is a panel mean of 8.5 or more. A page counts as "AI-generic" only when two of the three critics fail it. An earlier single-critic run of round 10 (8.0) was not kept, so this round replaces it.

**Panel: 8.2, 8.4, 8.1. Mean 8.23, below the gate.**
- "AI-generic" overall: no, no, no.
- FAIL pages: marketplace-1440 from one critic only, so it does not count. The other two named it as the closest to failing.
- Weakest screens on all three: marketplace (6.9 to 7.6), index, billing, cart, booking.
- Strongest: dash-orders, kitchen, store-taqueria, dash-menu, track.

### Fixed after round 10

| Sev | Finding (critics) | Fix |
|---|---|---|
| S2 | Desktop marketplace: one stretched list, 72 px thumbnails, and 28 px times outweighing the names (3 of 3). | "Soonest" is three photo columns ordered by ready time. Each has a 16:10 photo, then the name with the time at reading size on the same line, then the meta. |
| S2 | "Ready on time 60 of 64" with 8 orders still open (3 of 3). | Counted over finished orders: "95%, 53 of 56 done". |
| S2 | Import draft listed "Volcán de suadero", which is not on the photographed menu; "11 items so far" against 7 rows (3 of 3). | The draft reads the photo's lines (Costra 88, Quesadilla flor de calabaza 70); "8 items so far". |
| S2 | Card expiring 31 Dec said to update it "before your bill on 14 Dec" (2 of 3). | "before your 14 Jan bill". |
| S2 | The storefront order panel omitted the sold-out line that the cart shows; "3" meant units on one screen and lines on the other; "Salsa verde" against "Verde" (3 of 3). | The panel shows the sold-out Campechanos struck through ("Se agotó. No se te cobra."). The cart reads "3 productos y 1 agotado". One modifier string, "Verde". |
| S2 | Milk +0.75 on the printed menu, +0.60 in the editor; an uncharged "extra shot"; "3 groups" with two groups drawn; "options" against "groups" (2 of 3). | Printed menu +0.60. The editor has a third group (Extra shot, +CA$1.00). The extra shot is gone from #1043. "groups" in the app and the dashboard. |
| S2 | Order totals that did not match menu prices (#1042 Drip coffee ×2 at CA$12.40, #1036 at CA$14.40). | #1042 is CA$7.26 (6.00 + HST 0.78 + fee 0.48); #1036 is Flat white ×2, CA$13.31. Item counts match on Home. |
| S2 | Cart "Va bien con" rows indented twice (3 of 3). | One gutter; the rows share the cart lines' edge. |
| S2 | Orders skeleton columns did not match the loaded table; the Total bar was left-aligned; the nav badge vanished while loading (3 of 3). | Loading keeps the detail panel, so the pinned widths are the loaded ones. Number placeholders end-align. The navigation badge stays while a page loads. |
| S2 | Allergy missing on the Home live board next to Accept; the table tag was 9.5 px and did not name the allergen (1 of 3). | "ALLERGY Egg" on the Home row, at 12 px in the table, matching the app card. |
| S2 | Urgency colour reversed: the newer order was amber, the older grey (1 of 3). | Colour by waiting time: "waiting 4 min" is amber, "waiting 2 min" neutral. |
| S2 | #1042 card in the app showed no items (1 of 3). | "2 Drip coffee". |
| S2 | Selected and unavailable days shared one fill (1 of 3). | Unavailable days have no fill and a dashed border. |
| S2 | Kitchen header on a phone pushed the online state and clock off screen (2 of 3). | On phones the pacing chip takes its own row. |
| S2 | Order 4127: placed 14:01 against a 14:18–14:23 window quoted at 14:03; the kitchen showed it 1 min old at 14:07 (1 of 3). | Placed and paid 14:03, accepted 14:04; 3 min on the kitchen display at 14:07. |
| S2 | Business mode used inset rounded cards (2 of 3). | App order rows and "Add from a photo" run edge to edge; dashboard panels are full-bleed on phones. |
| S3 | Booking dividers ran 24 px outside the column, one was missing, "Next available" looked like bold text and ended short of the grid, and the summary spacing was uneven (3 of 3). | Dividers sit inside the column and every service has one. "Next available" is a text link on the grid edge. The summary rows are evenly spaced and closed with a hairline. "Your device is set to London time". |
| S3 | Billing chart: three thin bars in an empty plot, no projection for 5–13 Dec (3 of 3). | Wider bars, dotted gridlines with values, and a dashed projection for the last 9 days, labelled as 9 days. |
| S3 | Sidebar "Business" label and the plan "no" cells at 3.3:1 (3 of 3). | `--text-2`. |
| S3 | Tip tiles in the pseudo-locale wrapped and were cut (3 of 3). | Tiles measure each label on one line after translation and fonts load, and fold to two per row. |
| S3 | Storefront at 1440: a narrow menu column, a broken rule under "Tacos", and a gap above the order panel (2 of 3). | Category nav 168 px, so the menu gets 544 px. Item rows have no column gap, so each rule runs unbroken. The order panel sits under the pickup and time controls. |
| S3 | Dark-mode filled buttons had a lighter rim that read as a focus ring (1 of 3). | The edge shows only when the fill nearly vanishes into the page (under 1.5:1). `check-accents.mjs` checks it. DESIGN §7.2 is updated. |
| S3 | The orders toolbar ("+ Filter", "Columns", "Export") read as a stock data-table demo (1 of 3). | Quick filters a counter uses (Late, Allergy, Cash due, Delivery), each with its count. Columns and export move into one overflow button. The menu toolbar is the same. |
| S3 | Brand sheet: in dark mode the ink tile had no edge and matched "One colour" (2 of 3). | The ink tile has an edge on dark pages; the one-colour tile stays on paper. |
| S3 | Index: numerals sat low; the five-step row ended short of the page edge (3 of 3). | Numerals centred; the phone frames share the row width. |
| S3 | One café photo used for two businesses, one name used twice, the same card ending everywhere (1 of 3). | Kettle & Kiln has its own photo; the London tyre shop is "Kerbside Tyres"; card endings differ per business. |
| S3 | Kitchen due time 13 px grey (1 of 3). | Body size, semibold, red when late. |

**Not changed, with reasons.**
- **Tax on the service fee** (2 of 3). PRODUCT.md Q6 says the fee line shows no tax until counsel rules. This is a business rule, not a design choice.
- **Add-on prices "not ×1.08"** (2 of 3). The add-ons include the fee: +₦8,500 carries ₦630 of fee (`data-fee` in booking.html). Fee-inclusive prices are not required to be round multiples of 1.08 (D-Q1).
- **Business colour across the dashboard** (1 of 3). DESIGN §7.2 keeps the dashboard on the platform palette so that status colours keep one meaning. The business colour appears in its logo chip.
- **"Calle Ejemplo" and `.example` addresses** (1 of 3). GUARDRAILS §5.4 asks for clearly fictional contact details and reserved domains.
- **Kitchen "Saturado · 22–28 min" against the 15–20 min quote** (1 of 3). The quote was given before the kitchen became busy, and the busy state is what new customers see now.
- **Error state drops the detail panel.** This is the round 4 decision: there is no selected order to show.

## Round 11: three-critic panel, after the round 10 fixes

**Panel: 8.1, 8.2, 7.9. Mean 8.07, below the gate.**
- "AI-generic" overall: no, no, no.
- FAIL pages: marketplace-1440 from all three critics, so it counts. The three-column photo grid from round 10 read as a stock delivery directory. shop-product-1440 got a FAIL from one critic only (stock product template).
- Weakest screens: marketplace (7.2 to 7.4), index, booking, cart, checkout, track.
- Strongest: store-taqueria, dash-home, kitchen, dash-billing.

### Open findings (not yet fixed; the lane paused here)

| Sev | Finding (critics) | Direction |
|---|---|---|
| FAIL | Desktop marketplace is a generic photo grid (3 of 3). | Give it its own idea. One option is a dense time-ordered list, like a departures board, with a time column, the business mark and a single photo grade. Split "Book today" services from "Ready soon" food. |
| S1 | Fee-included mode exists only on checkout. The storefront, item sheet and cart show pre-fee prices, so the price rises at the pay step (1 of 3, plus S2 from 1). | Make the fee mode a store setting that sets every customer price, from the menu to the receipt. Counsel decides which countries require all-in prices; PRODUCT.md Q6 covers tax on the fee. |
| S1 | Billing says all-in countries always see the fee included, but Mexico and Canada are drawn with a separate line (1 of 3). | Counsel confirms the market list; then default those markets to included. |
| S2 | Filter chips keep stale counts in the empty, loading and error states (3 of 3). | Reset `.fchip .n` in admin.js along with `.views .n`. |
| S2 | "Open" is 7 on Home and 8 on Orders (3 of 3). | Use one definition everywhere. |
| S2 | Booking category chips are pressed but do not filter (3 of 3). | Filter the list, or make the chips scroll tabs over headed sections. |
| S2 | Pseudo-locale: Due cells clip with no ellipsis (3 of 3). | Ellipsis plus a min-width, or two lines. |
| S2 | The business colour is absent from the dashboard (2 of 3, the second round in a row). | Revisit the DESIGN §7.2 rule now that the owner wants business colours and premium vendor screens. Candidates: the active nav, the tab underline, the "Today" series. |
| S2 | Dark-mode accent buttons sink: Plum 1.9:1, Cocoa 2.4:1, Chile 2.7:1 (1 of 3). Round 10 had asked to remove the light rim. | Lift the dark-scale fill toward 3:1 in accent.js (D-Q7), keeping the label at 4.5:1. |
| S2 | Dashboard links open the taquería storefront and kitchen from the Toronto café (2 of 3). | Add a café storefront, or point the links at the right business. |
| S2 | No money failure states: declined card, provider timeout, store closed, slot lost, billing past due (1 of 3). | Add those screens. |
| S2 | Desktop cart, checkout and track lose the business identity and leave large empty areas (1 of 3). | Carry the editorial header (wordmark) through the flow. |
| S2 | Customer app: Discover does not show the live order and offers "Order again" for it (1 of 3). | Pin a live-order card. |
| S3 | Assorted. | Tip base in included mode; fixture totals #1038, #1040, #1041, #1045; 8 px jump in the bulk bar and an indeterminate select-all; dark segmented controls at 1.3:1; kitchen order by due time; signup review category count; tablet rail labels; menu price header 9 px off; track chevron; copy density and "·" chains; "Calle Ejemplo" and `.example`; a real photographed printed menu; no-photos hero; app-store scrim. |

## Resume here (lane paused for the product lead, 6 Dec)

**New owner direction (6 Dec), which outranks the round plan:**
1. **Customer side as premium editorial retail.** A minimal header (menu, the business's own name as a letter-spaced wordmark in its heading face, search, bag). A full-bleed photo hero with a spaced uppercase eyebrow, a big tight headline, a paper pill action and "From $x" beside it. A strip of four short facts. The collection as big-photo grids on a warm-neutral ground. It must work for food, retail and booking, in each business's colour, light and dark. This is a style direction only; never use a reference brand, product or photos.
2. **The same premium standard everywhere**, including the vendor side (dashboard, orders, catalogue, bookings, settings, signup).
3. **Vendor analytics, gated by plan:** sales and orders over time, average order, top items, new vs returning customers, a peak hours/days heatmap, channel (link/QR vs marketplace), booking fill rate, and a fee breakdown. Starter gets basic; Growth gets full; Pro adds cohorts and retention, CSV export, multi-location comparison and benchmarks. Upgrade states are honest, with no dead controls.
4. **Docs in the same PR:** DESIGN.md and STOREFRONT-STANDARD.md describe the standard. ROADMAP gets business-analytics items: a data model from orders and bookings via the outbox, aggregates only with no customer personal data, per-plan gating, dependencies and acceptance criteria.

**Done (work in progress, not yet critiqued):**
- `assets/editorial.css`: header, hero, facts strip, warm-ground grid, no-photos fallback, desktop layout, light and dark.
- `store-taqueria.html` landing rebuilt on it (food). A call action stays in the header.
- New `store-bakery.html` (retail, "Shop the collection") and `store-salon.html` (booking landing into `booking.html`).
- Honesty choices in the facts strip: no rating, because no verified reviews exist (STOREFRONT-STANDARD §8, GUARDRAILS §1.12 and §5.2), and no distance, because a link visit has no location. Each business shows four true facts instead.

**Not done:**
- Screenshots for the new pages: add `store-bakery` and `store-salon` to `shoot.mjs` SHOTS and to the `optimise.py` KEEP list.
- Dark-mode check of the editorial pages, and the index entries for them.
- The analytics screen (`dash-analytics.html`, `?plan=starter|growth|pro`) and an Analytics nav item on every dashboard page.
- The vendor-side premium pass.
- DESIGN.md §3.0 and STOREFRONT-STANDARD §3.0 text, and the ROADMAP analytics items.
- The round 11 open findings above, with marketplace-1440 first.
- A new panel round. The two-round cap is used (rounds 10 and 11), so the next round needs the product lead's go.

**Gate.** Not passed: 8.23, then 8.07, against 8.5. No UI code starts until the panel passes and the product lead approves the prototype.
