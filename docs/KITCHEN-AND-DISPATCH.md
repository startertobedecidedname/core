# Kitchen and dispatch

The kitchen display (KDS), smart quotes, order pacing, delivery by the business's own staff, live tracking and kitchen analytics. **Software only:** the platform employs no drivers or kitchen staff and runs no delivery network (PRODUCT §1, "Not in v1"). Businesses use their own staff, screens, printers and phones.

**Authority.** This file sits beside `PRODUCT.md`. `GUARDRAILS.md`, `ARCHITECTURE.md` and `QUALITY.md` win on conflict. The **order state machine (P1-09) stays the single source of order statuses**: the kitchen and dispatch modules *request* transitions through it and never write order status themselves.

---

## 1. What enterprise systems do (cited facts)

Research date: 3 Dec 2026. Vendor claims are the vendor's own and unverified.

| Capability | Benchmark fact | Source |
|---|---|---|
| End-to-end flow | One system runs prep, quality check, packing, dispatch, driver app and customer tracking ("kitchen to door"). | https://www.dragontail.com/ ; https://www.dragontail.com/platform/algo.html |
| Sequencing | "No more First-In, First-Out": the system chooses which order a cook sees next so orders are ready when drivers arrive; packing is timed against estimated dispatch. | https://www.dragontail.com/platform/algo.html |
| Prediction inputs | Prep time by cook skill; pack time by staff on shift; driving time by location, season/weather, vehicle, time of day and area; "transaction time" by drop-off type and payment type. Predictions feed quotes and staffing alerts ("one more driver will be needed at 6:00pm"). | https://www.dragontail.com/platform/true-ai.html |
| Dispatch inputs | Order arrival, items, active orders, hour and traffic, planned staffing, weather; re-plans as traffic changes. | https://www.dragontail.com/platform/algo.html |
| Camera QC | A camera over the make line checks toppings, sauce, cheese and crust against the order and alerts in real time; customers may get a photo of their order. | https://www.dragontail.com/platform/qt-camera.html ; https://foodondemand.com/06252020/taming-the-delivery-expo-line-dragons-with-cameras-and-ai/ |
| Prep vs expo | Each KDS screen is a prep station (only its routed items) or an expediter (whole order); the expo ticket turns green when every station has fulfilled; colours change with ticket age. | https://doc.toasttab.com/doc/platformguide/platformKDSOverview.html ; https://doc.toasttab.com/doc/platformguide/adminUsingExpo.html |
| Assembly lines | An item can be routed through several stations in sequence. | https://doc.toasttab.com/doc/platformguide/platformGridKDSWorkflow.html |
| All day | Totals of each item still to make, optionally grouped by modifier and including held items. | https://support.toasttab.com/en/article/KDS-All-Day-1493055871075 ; https://squareup.com/help/us/en/article/7944-get-started-with-square-kds-android |
| Timers | Yellow and red alert thresholds per business, custom alert sound. | https://squareup.com/help/us/en/article/7944-get-started-with-square-kds-android |
| Routing | Route by category, item, modifier, order source and dining option. | https://squareup.com/help/us/en/article/8170-filter-orders-by-category-with-square-kds ; https://squareup.com/help/gb/en/article/7959-route-orders-with-your-kds |
| Recall | Recall the last fulfilled ticket; recall to one device or to all. | https://doc.toasttab.com/doc/platformguide/platformKDSOverview.html ; https://square.com/help/us/en/article/7924-beta-kds-android |
| Fire by prep time | Items carry prep times so items in one order finish together (e.g. 720 s vs 1,200 s); blank fires immediately; expo can fire by hand. | https://support.toasttab.com/en/article/Item-Fire-by-Prep-Time |
| Quote strategies | Manual; ML from order history within a min–max range (needs KDS data); kitchen capacity (orders or items per 15-minute interval, full intervals removed from scheduling); order-price rules. | https://doc.toasttab.com/doc/platformguide/adminQuoteTimeStrategies.html |
| Throttling | Manual "delay" adds minutes to quotes; "snooze" pauses online ordering for 20/40 min or the rest of the day; guests get no indication that throttling is on. | https://support.toasttab.com/en/article/Managing-Online-Order-Volume-Throttling-Orders-1492627940253 |
| Firing throttled orders | Choose to fire throttled ASAP orders at once (delay added to prep) or hold until the delay passes. | https://doc.toasttab.com/doc/platformguide/adminFiringToastOnlineOrders.html |
| Printer fallback | In a KDS kitchen, a kitchen printer is the backup and prints tickets while the system is offline. | https://doc.toasttab.com/doc/platformguide/platformKitchenPrintersOffline.html ; https://doc.toasttab.com/doc/platformguide/platformOfflineMode.html |
| In-house dispatch | Unassigned → En route → Delivered tabs; only clocked-in drivers can be dispatched; tips follow the driver on the check. | https://support.toasttab.com/article/Delivery-Mode-1493048871021 |
| Proof of delivery | Local-delivery apps for own drivers offer route optimisation and photo/signature proof of delivery. | https://apps.shopify.com/easyroutes |
| Zones | Radius or postal-code zones, per-zone fee and minimum. | https://help.shopify.com/en/manual/fulfillment/setup/delivery-methods/local-delivery |

---

## 2. Decisions

| # | Decision |
|---|---|
| K1 | **The KDS is a web app** (`apps/web`, route `/kitchen`) that runs full-screen on any tablet, TV with a browser, or PC. No proprietary hardware. Phase 3 adds the same screens to the business app. |
| K2 | **Device pairing, not staff logins, on kitchen screens.** A manager creates a one-time pairing code (8 characters, 10-minute expiry, single use) in the dashboard; the screen exchanges it for a revocable **device token** scoped to one business and one station. This is a new auth kind ("kitchen device"), declared per route, and needs two reviews (P0-10 rules). |
| K3 | **Tickets are a projection of orders.** A ticket is created when an order is accepted (P1-13) or at its fire time for scheduled orders. Ticket lines snapshot the order lines; menu edits never change a live ticket. |
| K4 | **Kitchen events are append-only evidence** (`kitchen_events`). Ticket and item state are derived columns updated in the same transaction as the event. Every bump, recall, fire, 86 and throttle change is an event with device and (when known) staff member. |
| K5 | **Kitchen and order statuses connect at two points only:** first fire → order `preparing`; expo bump (or last station bump when the business has no expo screen) → order `ready`. Both go through the state machine. |
| K6 | **Quotes are explainable before they are clever.** v1 is a deterministic model from learned per-item prep times and live load (§4). An ML model (v3) must beat it on held-out data before it ships, and the deterministic model stays as the fallback. |
| K7 | **Throttling is honest.** Unlike the benchmark (§1, guests see no indication), our customers always see the real, longer ETA, and a "busy" note once the quote is extended by 50% or more over normal (setting, default on). |
| K8 | **Auto-throttle stays inside limits the business sets** (max extra minutes, whether auto-pause is allowed, max pause length). Every automatic change notifies the business and can be overridden in one tap. |
| K9 | **The kitchen works when the internet does not.** The screen queues actions offline with client event ids (idempotent replay). The server detects a dark station and sends its tickets to the fallback printer. |
| K10 | **Drivers are the business's own staff** with a `driver` role. Location is collected only during an active delivery run, shared with a customer only while that customer's order is en route, and deleted on a short retention schedule (§6.4). |
| K11 | **Cash collected by a driver is a business record, not platform money.** A driver marking cash collected is the audited "mark paid" action (GUARDRAILS §1.4) performed by an authenticated business user; the platform never holds or settles it. |
| K12 | **Staff speed is measured per station by default.** Per-person metrics are off by default, need an owner setting plus in-app notice to staff, and stay off in countries where counsel has not cleared employee monitoring (PRODUCT Q9). |

---

## 3. Kitchen display (v1, Phase 1b)

### 3.1 Screens

| Screen | Shows | Actions |
|---|---|---|
| **Prep station** | Only items routed to this station, grouped by ticket, oldest first (or by fire time when pacing is on). | Tap item = done; bump ticket (all its items here done); recall the last 10 bumped tickets; mark an item 86 (§3.5); toggle All day. |
| **Expo** | Whole tickets across stations, each item with its station's state; the ticket turns "ready to pack" when every station is done. | Bump ticket = order `ready`; recall; "fire now" for held items; mark priority (moves to the front at every station); print ticket. |
| **All day** | Count of each item (and modifier sub-group) still to make across fired tickets, optionally including held/scheduled within the next 30 minutes. | None (read-only), pinned as a side panel or full screen. |
| **Kitchen status** (manager) | Load per station, current quote, throttle state, dark stations, printer state. | Change throttle state, pause/resume ordering, extend quotes. |

### 3.2 Ticket anatomy
Order number (large), fulfilment (pickup / table N / delivery / scheduled for HH:MM), customer first name only, elapsed time since fire, promised ready time, items with quantity, options and special instructions highlighted, allergen flags from the item tags, and a station dot per item on expo. Large type readable at 2 m; dark theme by default for kitchens.

### 3.3 Colour by age
- Thresholds are relative to the ticket's own predicted prep, so a 4-minute coffee and a 25-minute pizza are judged fairly: **on time** until 80% of predicted prep, **watch** from 80% to 100%, **late** after the promised ready time.
- Businesses can switch to absolute thresholds (defaults: watch at 10 min, late at 15 min).
- Colour is never the only signal: each state also has an icon and the elapsed time as text (WCAG 1.4.1). A late ticket plays the business's alert sound once (setting).

### 3.4 Routing
- Rules: category → station, item → station (overrides category), option → station (e.g. "add fries" goes to fry), and fulfilment-type filters (e.g. a "delivery pack" station). One item can route to an ordered list of stations (assembly line); it shows at the next station when the previous one bumps it.
- An item with no matching rule goes to the business's default station, never nowhere. A census-style test asserts every active item resolves to at least one station.

### 3.5 86 from the line
Any station can mark an item or option sold out with the durations of `STOREFRONT-STANDARD.md` §4.1. It takes effect on the storefront within 5 s and writes an event.

### 3.6 Printer fallback
- Printers that pull jobs from an HTTPS endpoint (vendor cloud-print protocols) are supported through one adapter per vendor in a `printing` module; the adapter cites the vendor's own docs in its PR (CLAUDE.md rule 11). The browser's own print dialog is the last resort.
- Per station: **print always**, **print when dark** (default), or **never**.
- "Dark" = no paired screen for that station has sent a heartbeat for 20 s (setting). Tickets fired while dark print once; print jobs are idempotent per (ticket, printer, revision). When the screen returns, it shows the tickets marked "printed while offline".

### 3.7 Offline and reliability
- The screen holds its tickets in memory and IndexedDB, keeps the screen awake (Wake Lock API where available), and shows an "Offline · actions will sync" banner.
- Bumps made offline replay with their original client event ids and timestamps; the server accepts each once and orders them by device time within a 5-minute skew limit.
- New tickets arrive by SSE; on reconnect the screen fetches everything since its last event id.

### 3.8 Budgets (CI gates where lab-measurable)

| Gate | Budget |
|---|---|
| New ticket visible after acceptance | ≤ 2 s p95 on staging (matches P1-13). |
| Bump visual feedback | ≤ 100 ms on the device. |
| Bump reaches expo and other stations | ≤ 1 s p95. |
| Rendering | 60 fps with 40 open tickets on the low-end tablet profile; no layout shift when tickets arrive (new tickets append, never reflow the one under a finger). |
| Dark station → fallback print | Job created ≤ 25 s after the last heartbeat. |

---

## 4. Smart quotes (v1, Phase 1b)

### 4.1 Learned prep time
- Source: kitchen events. Per item × station, the time from fire (or from the station receiving the item) to the item's bump at that station.
- Stored as rolling stats per business: sample count, median (p50) and p80 over the last 28 days, with outliers above 4× median dropped (forgotten bumps).
- Cold start, in order: item prep time set by the business → category default → business base prep time (the Phase 1 setting). Learned values replace defaults after 20 samples (setting).
- Recomputed nightly and on demand; each version is kept so a quote can be explained later.

### 4.2 Quote model v1 (deterministic, explainable)
For an incoming order `O` at time `now`:

```
for each station s used by O:
  backlog_s   = sum of remaining p50 times of unfinished fired items at s / parallel_s
  work_s      = sum of p80 times of O's items at s / parallel_s
  finish_s    = backlog_s + work_s
kitchen     = max over s of finish_s + pack_buffer
ready_at    = now + clamp(kitchen, business.minPrep, business.maxPrep)
arrive_at   = ready_at + zone.extraMinutes            (Phase 1b: business delivery)
            = ready_at + dispatch_wait + travel        (Phase 3: driver mode)
shown range = [p50-based value, p80-based value], rounded up to 5 minutes
promise     = upper end of the range, frozen on the order
```

- `parallel_s` (cooks at the station) is a per-daypart setting, default 1.
- `pack_buffer` default 2 minutes.
- Scheduled orders do not count in the backlog until their fire time.
- The quote is computed on the server with the pricing quote (P1-07) and returned with its inputs (model version, stats version, backlog per station) for audit and support.

### 4.3 What the customer sees
- Storefront info strip and checkout: the range ("Ready in 20–25 min"); the promise on confirmation and tracking.
- As the kitchen progresses the tracking page updates the estimate; it may move later (with "running late" once the promise passes) and may move earlier only after the order is actually `ready`.

### 4.4 Accuracy targets
- Measured on every order: `ready_at_actual − promise`.
- Targets (field, per business, after 200 orders): ≥ 85% of orders ready by the promise; median absolute error of the p50 estimate ≤ 4 minutes.
- Lab gate: a kitchen simulator replays the seed businesses' synthetic order streams (lunch rush, quiet afternoon, one cook absent) and must meet the same targets.

---

## 5. Pacing and throttling (v1, Phase 1b)

### 5.1 Capacity
- Per business and fulfilment type: capacity per 15-minute slot, as **items** or **kitchen-minutes** (sum of p50 prep), default off.
- Full slots disappear from the scheduled-order picker; ASAP quotes move to the first slot with room.

### 5.2 Auto-throttle states

| State | Enters when (defaults, all settings) | Effect on customers | Effect in kitchen |
|---|---|---|---|
| Normal | load below the busy threshold | Normal quotes | — |
| Busy | the v1 quote exceeds normal by ≥ 50% | Longer honest quote and a "busy" note | Banner on expo |
| Very busy | the quote exceeds the business's max prep | ASAP off; scheduled only from the first slot with room | Manager alerted |
| Paused | only if auto-pause is allowed, and the quote exceeds max prep by 2× | "Not taking orders right now · back around HH:MM" | Manager alerted; auto-resume when the quote falls under max prep, or at the max pause length |

- Manual controls always win: extend quotes by +10/+20/+30 min, pause for 20/40 min or the rest of the day (benchmark parity, §1), resume.
- Every state change is a `kitchen_events` row and an audit row (GUARDRAILS §7.2: flag flips are audited).
- A pause stops new orders only; accepted orders continue (same rule as the billing pause, P1-22).

### 5.3 Fire timing
- **Scheduled orders** fire at `promise − predicted prep − pack_buffer`, never earlier than 60 minutes before the promise.
- **Item staggering** (optional, off by default): items in one ticket fire so they finish together, using learned prep times; items with no data fire at once. Expo can "fire now" by hand.
- **Throttled ASAP orders** fire at once with the longer promise (the benchmark's "fire immediately" option); holding is a setting.

---

## 6. Delivery by the business (v2, Phase 3)

### 6.1 Roles and shifts
- A `driver` business role (P0-10 permission map): sees only deliveries assigned to them, the minimum customer details for those deliveries (first name, phone, address, instructions), and only while assigned.
- Drivers go on and off duty in the business app; only on-duty drivers can be assigned (benchmark parity).

### 6.2 Dispatch board (web dashboard and business app)

| Column | Contents |
|---|---|
| Ready soon | Delivery orders with predicted ready time inside the next 15 min, and ready orders. |
| Assigned | Orders assigned to a driver, grouped into runs. |
| On the road | Runs in progress with live position and next stop ETA. |
| Done | Delivered or failed, with proof. |

- Assign by drag **or** by "Assign" buttons (WCAG 2.5.7); multi-select to batch.
- **Batch suggestions** (never automatic in v2): orders ready within 10 min of each other whose drop-offs are within 2 km of each other (settings), up to 3 per run, ordered by a nearest-neighbour route with 2-opt improvement on road distance from a routing provider behind a `routing` adapter (straight-line fallback). The suggestion shows the predicted lateness of every stop; a batch that would make any order later than its promise is flagged.
- Reassign and unassign are events; the customer's ETA updates.

### 6.3 Driver mode (business app)
- Run list with stops in order; one tap opens the device's own maps app for navigation (no in-app turn-by-turn).
- Per stop: "Picked up" (order → `out for delivery`), "Arriving" (optional customer notification), "Delivered" with proof, or "Couldn't deliver" with a reason (no answer, wrong address, refused, other) that returns the order to the dispatch board.
- **Proof of delivery**, set per business: photo (compressed, no faces required; the app shows a framing hint), a 4-digit PIN that the customer reads from the tracking page, or none. PINs are stored hashed and expire with the order.
- **Cash collected**: for unpaid cash orders, the driver confirms the amount received (money type); this marks the order paid (K11) and adds to the driver's shift cash total.
- Shift end: cash summary per driver (expected vs. entered), confirmed by a manager; differences are recorded, never edited.

### 6.4 Live customer tracking
- The tracking page (P1-40) shows a map only while the order is `out for delivery`: the driver's position for this run, at most every 10 s, rounded to ~50 m until the driver is within 500 m, plus the stops-ahead count ("2 stops before you") and the ETA.
- The driver's name shows as first name only; contact goes to the business's phone, never the driver's personal number.
- The map disappears the moment the order is delivered or the run moves to another driver.
- **Location retention:** raw driver positions are deleted after 72 hours (setting, may be shorter, never longer without counsel); only aggregates (distance, duration per delivery) are kept for analytics. Location collection stops when the driver goes off duty, and the app states this clearly.

### 6.5 Zones and fees
- P1-10 delivers radius and zones with the business's fee. Phase 3 adds a map polygon editor, per-zone minimum, per-zone extra minutes for the quote, per-zone hours, and "lowest fee wins" on overlaps (benchmark parity, §1).

---

## 7. Analytics

All figures come from `kitchen_events`, `delivery_events` and orders; no personal data; times in the business's time zone. Each metric has one definition, shared by the dashboard and the API.

| Metric | Definition | Phase |
|---|---|---|
| Ticket time | First fire → expo bump (or last station bump), p50/p90 by hour and daypart | v1 |
| Station time | Item received at station → bumped at station, p50/p90 per station | v1 |
| Late orders | Orders whose `ready` came after the promise; % and minutes late | v1 |
| Quote accuracy | Share ready by promise; median absolute error of p50 estimate | v1 |
| Item performance | Units, revenue (money type), p50 prep, share of late tickets containing the item, 86 minutes | v1 |
| Throttle time | Minutes per state per day; orders placed while busy | v1 |
| Staff speed | Per station by default; per person only per K12 | v1 (station) / v2 (person) |
| Delivery time | Ready → picked up → delivered, p50/p90; on-time % vs promise | v2 |
| Driver runs | Stops per run, km per run, failed deliveries by reason (aggregated) | v2 |
| Cash variance | Expected vs. confirmed cash per shift | v2 |

---

## 8. Camera quality check (v3, optional)

- **Photo at the pass** first: the expo screen's camera (or a USB/network camera through the browser) takes a photo when the ticket is bumped. Stored with the order for 30 days for dispute evidence; the business may choose to share it on the tracking page.
- **AI check** later: a vision model (model id is configuration, as in P1-04) compares the photo with the ticket lines (missing item, wrong count, visible missing component) and warns before packing. It must reach precision ≥ 95% on a labelled set before it can warn at all, and it never blocks a bump.
- Privacy: off by default; the camera frame is cropped to the pass area and faces are blurred on the device before upload; staff see an in-app notice; counsel clears each country before it can be switched on (PRODUCT Q9). No customer data is sent to the model (GUARDRAILS §3.2).

---

## 9. Data model sketch

Every table is tenant-owned (`business_id` + RLS + isolation kit) unless noted. Money columns use the money type. Times are `timestamptz`.

| Table | Key columns | Notes |
|---|---|---|
| `stations` | id, name, kind (`prep`/`expo`), parallel_by_daypart jsonb, print_mode, printer_id, sort | |
| `station_routes` | id, station_id, match_kind (`category`/`item`/`option`/`fulfilment`), match_id, step | `step` orders assembly lines |
| `kitchen_devices` | id, station_id, name, token_hash, paired_at, revoked_at, last_seen_at | Token stored hashed; pairing codes in a short-lived table |
| `kitchen_tickets` | id, order_id (unique), number, fulfilment, promise_at, fire_at, fired_at, ready_at, priority, state | Derived state; created by projection |
| `kitchen_ticket_items` | id, ticket_id, order_line_id, station_id, step, qty, snapshot jsonb, state, received_at, done_at | |
| `kitchen_events` | id, ticket_id?, item_id?, type, device_id?, membership_id?, client_event_id, occurred_at, payload | **Append-only** (trigger + no grants); unique (device_id, client_event_id) |
| `prep_stats` | item_id, station_id, version, n, p50_s, p80_s, computed_at | One row per version |
| `quotes` | id, pricing_quote_id, kind, issued_at, low_at, high_at, model_version, stats_version, inputs jsonb | Promise frozen on the order (`orders.promise_at`, `orders.quote_id`) |
| `capacity_rules` | fulfilment, unit (`items`/`kitchen_minutes`), per_slot, active | |
| `throttle_events` | id, from_state, to_state, cause (`auto`/`manual`), extend_min, until, membership_id? | **Append-only**; current state derived |
| `availability_events` | id, item_id or option_id, state, until, source (`dashboard`/`kds`/`stock`) | **Append-only**; current availability column on the item |
| `printers` | id, vendor, protocol, station_id, last_poll_at | Vendor credentials, if any, only in the vault |
| `print_jobs` | id, ticket_id, printer_id, revision, reason, state, attempts | Unique (ticket_id, printer_id, revision) |
| `driver_shifts` | id, membership_id, started_at, ended_at, vehicle | Phase 3 |
| `delivery_zones` | id, name, geometry (radius or polygon), fee, min_order, extra_min, hours | Extends P1-10 |
| `deliveries` | id, order_id (unique), zone_id, run_id?, state, dropoff snapshot, pin_hash?, eta_at, picked_up_at, delivered_at, failure_reason | |
| `delivery_runs` | id, shift_id, state, route jsonb, started_at, ended_at | |
| `delivery_events` | id, delivery_id, run_id?, type, membership_id, occurred_at, payload | **Append-only** |
| `driver_positions` | run_id, at, lat, lng, accuracy_m | Retention job deletes raw rows after 72 h; never in logs |
| `delivery_proofs` | id, delivery_id, kind (`photo`/`pin`), file_key?, captured_at | Photo retention 30 days |
| `cash_collections` | id, delivery_id, shift_id, amount, recorded_by, recorded_at | **Append-only**; drives the audited mark-paid |
| `pass_photos` | id, ticket_id, file_key, check_result jsonb?, captured_at | v3; 30-day retention |

New append-only tables join the list in GUARDRAILS §4 in the PR that creates them.

## 10. Events

Published through the outbox (pg-boss, same transaction as the write) and fanned out over SSE to screens, the dashboard and tracking pages. Each has an idempotency key.

| Event | Producer | Consumers |
|---|---|---|
| `order.accepted` | order state machine | ticket projection, quote freeze |
| `kitchen.ticket.created` / `.fired` | projection / fire scheduler | KDS, order → `preparing` (first fire) |
| `kitchen.item.bumped` / `.recalled` | KDS | KDS, expo, all-day, prep stats |
| `kitchen.ticket.ready` | expo bump | order → `ready`, notifications, dispatch board |
| `kitchen.station.dark` / `.back` | heartbeat monitor | printer fallback, manager alert |
| `availability.changed` | dashboard / KDS / stock | storefront SSE, carts, KDS |
| `throttle.changed` | auto-throttle / manager | quote engine, storefront banner, audit |
| `quote.issued` | quote engine | analytics (accuracy) |
| `delivery.assigned` / `.unassigned` | dispatch | driver app, tracking ETA |
| `delivery.picked_up` | driver app | order → `out for delivery`, tracking map on |
| `delivery.position` | driver app (ephemeral, not in the outbox) | tracking page for that order only |
| `delivery.delivered` / `.failed` | driver app | order → `completed` or back to board, tracking map off |
| `delivery.cash_collected` | driver app | audited mark-paid, shift cash total |

## 11. Phasing

| Version | Phase | Scope | Roadmap |
|---|---|---|---|
| **v1** | 1b (after Phase 1 ordering) | Stations and routing, KDS prep/expo/all-day, bump/recall, colour by age, 86 from the line, offline queue, printer fallback, learned prep times, deterministic smart quotes, capacity, auto-throttle, fire timing, kitchen analytics | P1B-01 … P1B-10 |
| **v2** | 3 (with the business app) | KDS in the app, driver role and shifts, dispatch board with batch suggestions, driver mode, proof of delivery, cash collected and shift summary, live tracking map, zone editor, delivery analytics, per-person speed (opt-in) | P3-08 … P3-15 |
| **v3** | 6 | Pass photo and AI quality check, ML quote model, multi-location dispatch and driver sharing between a business's own locations, staffing forecasts ("one more driver at 18:00"), automatic dispatch, customer arrival detection for pickup (opt-in) | P6-01 … P6-06 |
