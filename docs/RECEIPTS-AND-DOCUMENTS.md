# Receipts and documents

Every document the product issues or prints: customer receipts, refund and booking documents, printed tickets, the platform's own invoices to businesses, business statements and exports, and how we meet e-invoicing and fiscal mandates. Roadmap items are `DOC-xx` (ROADMAP, "Documents track").

**Authority.** This file sits beside `PRODUCT.md`. `GUARDRAILS.md`, `ARCHITECTURE.md` and `QUALITY.md` win on conflict. Tax and fiscal statements here are research, not legal advice; items marked **counsel** stay off until counsel rules (GUARDRAILS §6.3).

---

## 1. Principles

| # | Decision |
|---|---|
| R1 | **The business is the seller.** Every customer document names the business (legal name, address, tax ID) as seller and says that the platform provides software and is not the seller. The platform issues documents in its own name only to businesses (its invoices and credit notes). |
| R2 | **Honest titles.** A customer document is titled "Receipt" (or the country template's equivalent) unless it was issued through a certified fiscal integration. We never call a document a "tax invoice", "factura", "nota fiscal" or any fiscal name it is not. Where the business's country has a fiscal mandate and no integration is connected, the receipt says it is not a fiscal document and shows the business's own instructions for getting one (§7). |
| R3 | **Issued means immutable.** Issued documents are append-only evidence (GUARDRAILS §4). Corrections are new documents: a refund receipt for a customer, a credit note for a business. Nothing is voided or edited. |
| R4 | **Numbers are stable and verifiable.** Each document has a human number from a gap-free series and a random public verify id. A QR code on every document opens the verify page. |
| R5 | **Money as frozen on the order.** Documents render the snapshot taken at order time (ARCHITECTURE §4): lines, options, tax rates and the fee rate. Nothing is recomputed from the live catalogue. |
| R6 | **Minimum personal data.** Customer documents carry the customer's name as given and nothing else personal unless the law or the delivery mode needs it (delivery address on a delivery receipt). Phone numbers and emails never appear on a document. The verify page shows no personal data at all. |
| R7 | **Card data stays with the provider.** Only the card brand and last 4 digits, as returned by the business's provider, ever appear (GUARDRAILS §1.5). |
| R8 | **Language and currency.** Rendered in the customer's locale at issue (stored), viewable in other UI locales (labels only; the business's item names stay as entered). Money in the business's currency (ARCHITECTURE §4), formatted for the locale. Times in the business's time zone. |

---

## 2. Document types

| Type | Code | Issued by → to | When | Channels |
|---|---|---|---|---|
| Order receipt | `RCT` | Business → customer | Order paid (card: on the provider's server confirmation; cash/transfer: when marked paid), or at completion for pay-later orders | Web page + PDF, email, WhatsApp, SMS link, thermal print |
| Refund receipt | `RFD` | Business → customer | Each full or partial refund (P1-27) | Same as receipt |
| Booking confirmation | `BKC` | Business → customer | Booking confirmed (after the deposit's server confirmation, if any) | Web page, email, WhatsApp, SMS link, `.ics` |
| Booking change / cancellation | `BKX` | Business → customer | Reschedule or cancel by either side, with the deposit outcome | Same |
| Deposit receipt | `DEP` | Business → customer | Deposit paid | Web page + PDF and the booking channels |
| Balance receipt | `RCT` | Business → customer | Balance paid by card link or marked paid at the visit | Same as receipt |
| Kitchen ticket | — | Business internal | Ticket fired (KITCHEN-AND-DISPATCH §3) | KDS, thermal print |
| Platform invoice | `INV` | Platform → business | Billing period close (P1-20) | Dashboard page + PDF, email |
| Monthly fee statement | `STM` | Platform → business | With each invoice (annex) and live during the month | Dashboard, PDF, CSV |
| Credit note | `CRN` | Platform → business | Any correction to an issued invoice | Dashboard page + PDF, email |
| Business statements | — | Platform software → business | Daily close and monthly | Dashboard, PDF, CSV |

Booking confirmations and change notices are not money documents; they are still numbered and verifiable so a customer can prove what was agreed.

---

## 3. Customer receipt content

| Block | Content |
|---|---|
| Header | Business logo, trading name; document title per R2; number; issue date and time (business time zone); order number; fulfilment (pickup / table N / delivery / shipping); scheduled slot if any. |
| Seller | Business legal name, address, tax ID(s) with the country's label (e.g. VAT, GST, RFC, KRA PIN, TIN), registration number if the business entered one. |
| Customer | Name as given; delivery or shipping address only for those modes. |
| Lines | Item name, each selected option indented with its price delta, quantity, unit price, line total; special instructions are not printed on the customer receipt. |
| Adjustments | Business discounts; the business's delivery or shipping charge. |
| Tax | One line per rate: name, rate, taxable base, amount. Tax-inclusive prices show "includes {tax} {amount}". Rounding per the business's mode (ARCHITECTURE §6). |
| Service fee | Per the country display mode (PRODUCT Q8): its own line, or "Prices include a service fee of {amount}". Never hidden. No tax on the fee line until counsel rules (PRODUCT Q6). The fee's label wording and who supplies it are pending Q6. |
| Tip | Amount, and "Tips go to the business" (PRODUCT §3). |
| Total | Grand total; amount paid; balance due (pay-later); refunded so far (when any). |
| Payment | Method (card via the business's provider, cash, bank transfer); card brand + last 4 from the provider; payment date; state (paid / unpaid / partially refunded / refunded). |
| Footer | "Sold by {business legal name}. {BRAND_NAME} provides the ordering software and is not the seller." (i18n + brand config); the business's returns/refund policy link; the fiscal note of R2 where applicable; verify QR and short link. |

**Refund receipt** adds: the original receipt number and date, refunded lines or amount (allocated across lines with `allocate()`), refunded tax per rate, refunded service fee (proportional, P1-19), refund method (always the original method, GUARDRAILS §1.10), and the remaining paid amount.

**Booking documents** carry: service(s), add-ons, staff ("Any available" resolved to the person only if the business allows showing names), start and end in the business time zone with a device-zone note, location, price, service fee, deposit paid, balance due, the cancellation policy text in force when booked (snapshotted), and reschedule/cancel links (tokenised, P2-07).

### 3.1 Rendering
- **Web page** at the verify URL for the document holder (the order's tracking token unlocks the full receipt; the public verify id alone shows only the verify summary, §5).
- **PDF** rendered on the server from the stored canonical document and a pinned template version; fonts embedded for every launch script. The same input always produces the same bytes (deterministic rendering test).
- **Print CSS** for A4 and US Letter; 58 mm and 80 mm thermal layouts (§6).
- Every rendering passes `en-XA` and a non-Latin locale without overflow.

### 3.2 Delivery channels
- **Email:** HTML summary with a link to the receipt; PDF attached only when the business turns on "attach PDF" (to keep messages light on weak data).
- **WhatsApp:** a utility template per locale with the link (P1-24 template registry and opt-in rules).
- **SMS:** a short link only (P1-25 cost caps apply; never the full receipt).
- Channel order and consent follow ARCHITECTURE §10. A receipt is always reachable from the tracking page even if every message fails.

---

## 4. Numbering and immutability

- **Series:** per business, per document type, per calendar year in the business's time zone: `{prefix}-{YYYY}-{seq}`, e.g. `R-2026-000123`. Prefixes are business settings (defaults from the type code). Platform invoices and credit notes use the platform's own series (P1-20).
- **Gap-free allocation:** the number is taken in the same transaction that issues the document, from a per-series counter row locked `FOR UPDATE`; a rolled-back transaction consumes no number. Tested under concurrency (same pattern as P1-20).
- **Verify id:** 128 random bits, base32, unique globally; never derived from the number, the order or the business.
- **Canonical document:** issued documents store a canonical JSON with two parts:
  - the **core** (seller, numbers, dates, lines, taxes, fee, totals, payment state; no customer personal data), hashed with SHA-256 into `content_hash`;
  - the **party block** (customer name, delivery address) stored separately so it can be erased without breaking the hash (§9).
- **Templates** are versioned and immutable once used; the document records the template version.
- **Append-only:** `documents`, `document_parties` (erasure writes a tombstone row, never an update in place) and `document_numbers` join the GUARDRAILS §4 list, enforced by triggers and missing grants.
- **State over time:** later events (a refund, a credit note) are separate documents linked by `related_document_id`; the verify page shows the chain.

## 5. Public verify page
- URL `/{locale}/d/{verifyId}` on the brand's domain; `noindex`; rate-limited.
- Shows: document type, number, issue date, seller (business legal name, tax ID), total and currency, current state (valid, partially refunded, refunded, credited), linked documents, and a hash check ("This document matches the issued original" when the presented PDF's embedded hash equals `content_hash`).
- Never shows customer names, addresses, lines or payment details. A guessed id returns the same 404 as a missing one.

---

## 6. Printed tickets (thermal)

- **Printers:** printers that pull jobs over HTTPS, through the `printing` module of P1B-05, with one adapter per vendor protocol. Sources: Star CloudPRNT protocol guide (HTTP polling, JSON/REST), https://star-m.jp/products/s_print/sdk/StarCloudPRNT/manual/en/protocol-reference/index.html ; Epson ePOS-Print XML reference, https://download4.epson.biz/sec_pubs/pos/reference_en/epos_print/index.html. Each adapter PR cites the vendor pages it relies on (CLAUDE.md rule 11).
- **Widths:** 58 mm (32 columns) and 80 mm (48 columns). Text mode for Latin scripts; **raster mode** (server-rendered image) for any script the printer's code pages cannot print, so every launch language prints correctly.
- **Kitchen ticket:** large order number, fulfilment and time, items with options and special instructions in bold, allergen flags, station name, ticket revision ("REPRINT" / "UPDATED"), and a QR to the order in the dashboard (opens only for a signed-in staff member).
- **Customer receipt:** the §3 content condensed; verify QR at the bottom.
- **Rules per business:** auto-print kitchen tickets per station (always / when the screen is dark / never, KITCHEN-AND-DISPATCH §3.6); auto-print customer receipts on completion (off by default); manual reprint from the dashboard or KDS. Print jobs are idempotent per (document or ticket, printer, revision).

---

## 7. Fiscal mandates and e-invoicing

Research date: 3 Dec 2026. Mandates change often; each country adapter re-verifies against the authority's current publications before build.

| Country / region | Regime (who must comply, as found) | Source |
|---|---|---|
| Mexico | CFDI 4.0 electronic invoices stamped by an authorised certification provider (PAC). Sales to the general public may be grouped in a daily, weekly or monthly **global CFDI** with the generic RFC; a customer who asks for a named CFDI gets one and the global one is adjusted. | SAT cancellation scheme, https://www.sat.gob.mx/minisitio/Factura/documentos/EsquemaCancelacionCFDI.pdf ; Anexo 29 RMF (PAC conditions), https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/documentos2024/rmf/anexos/Anexo_29_RMF2024-22012024.pdf |
| Brazil | NF-e (B2B) and **NFC-e** (model 65, retail to consumers) authorised by each state's tax authority (SEFAZ); needs a state registration and a digital certificate; rules vary by state; the tax reform changes the tax fields. | São Paulo SEFAZ, https://portal.fazenda.sp.gov.br/servicos/nfce/Paginas/Sobre.aspx ; Santa Catarina SEF, https://sef.sc.gov.br/nfce |
| India | GST e-invoicing through the Invoice Registration Portal for **B2B** supplies by taxpayers above ₹5 crore aggregate turnover (from 1 Aug 2023); **B2C** invoices of taxpayers above ₹500 crore must carry a dynamic QR code. | Notification 14/2020-CT, https://gstcouncil.gov.in/sites/default/files/2024-05/notfctn-14-central-tax-english-2020.pdf ; portal https://einvoice1.gst.gov.in/ (₹5 crore threshold per Notification 10/2023-CT; official text to be cited by the adapter PR) |
| Kenya | **eTIMS**: all persons in business must onboard and issue electronic tax invoices; integration routes include system-to-system (VSCU/OSCU) and web/eCitizen options for small traders. | KRA, https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/what-is-etims ; https://www.kra.go.ke/helping-tax-payers/faqs/learn-about-etims |
| Nigeria | National e-invoicing (Merchant-Buyer model) mandatory first for large taxpayers (turnover ≥ ₦5 billion) from 2025, phasing to others. **Official source not reached; secondary only.** | Deloitte Nigeria, https://www.deloitte.com/ng/en/services/tax/perspectives/FIRS-announces-e-invoicing-mandate-for-large-taxpayers-in-Nigeria.html |
| Ghana | **E-VAT**: certified invoicing system for VAT-registered businesses, free GRA system or integration with the business's own; guidelines GRA/AG/2024/005. | GRA, https://gra.gov.gh/e-vat/ ; https://gra.gov.gh/wp-content/uploads/2024/07/E-VAT-GUIDELINES_20240222.pdf |
| Dominican Republic | **e-CF** under Law 32-23, phased by taxpayer size; small taxpayers' deadline under revision. | DGII Guide No. 6, https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/GuiasContribuyente/Comprobantes%20Fiscales%20y%20Facturacin/Gu%C3%ADa%20No.%206%20Facturaci%C3%B3n%20Electr%C3%B3nica.pdf |
| Colombia | DIAN electronic invoice; retail POS tickets replaced by the **electronic POS equivalent document** (Resolution 165 of 2023, calendar changed by Resolution 008 of 2024). | DIAN, https://micrositios.dian.gov.co/sistema-de-facturacion-electronica/documento-equivalente-electronico |
| European Union | **ViDA** adopted 11 Mar 2025, rolled out to 2035; structured e-invoicing (EN 16931) and digital reporting for intra-EU B2B from 2030; member states may mandate domestic B2B e-invoicing earlier. | European Commission, https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en |
| United Kingdom | Mandatory e-invoicing for VAT-registered businesses announced for April 2029. **Official text not reached; secondary only.** | EY tax news, https://globaltaxnews.ey.com/news/2025-2407 |
| Others in launch regions | Chile, Peru, Ecuador, Argentina, Jamaica, Trinidad and Tobago, Barbados, the US states and Canadian provinces: **not researched in this pass**. Each needs research from the authority before its adapter is planned. | — |

### 7.1 What v1 does (exactly)
1. Issues the **non-fiscal** documents of §2 with honest titles (R2).
2. Holds a per-country data table (`fiscal_regimes`): regime name, whether consumer sales are in scope, and the note shown on receipts. A business in a listed country sees a one-time notice in onboarding and on the receipts settings page: "Your country requires fiscal invoices. {BRAND_NAME} does not issue them yet. Keep using your current fiscal invoicing system."
3. Lets the business enter **fiscal instructions** printed on every receipt (e.g. "Request your invoice at the counter" or a link to its own invoicing portal), up to 200 characters, through i18n placeholders.
4. Provides **exports** the business can import into its certified fiscal or accounting software (§8).
5. Reserves fields on `documents` (`fiscal_status`, `fiscal_provider`, `fiscal_ref`, `fiscal_qr`) that stay null.

v1 does **not** stamp, sign, transmit or register any fiscal document, and never stores fiscal certificates.

### 7.2 Integration model (later, per country)
- A `fiscal` package with a `FiscalProvider` interface, shaped like the payment plug (ARCHITECTURE §7): `issue(document)`, `cancel/credit(document)`, `status(ref)`, `capabilities(country)`. Only adapters may import partner SDKs.
- Each country uses a **certified partner** (a PAC in Mexico; authorised emitter software in Brazil; an IRP/GSP route in India; a KRA-integrated VSCU/OSCU provider in Kenya; equivalent certified providers elsewhere). The business connects its own account; its certificates and credentials live only in the vault (GUARDRAILS §2.2).
- Issuing is asynchronous and idempotent (outbox job keyed by document id); the fiscal reference and QR are added to the document as a **linked fiscal record**, not by editing the issued core. A failed or rejected stamp alerts the business and retries; it never blocks the sale.
- A shared contract suite (issue, duplicate submit is a no-op, cancel/credit, rejection handling, reconciliation of pending submissions) gates every adapter, as for payment adapters.
- Each adapter is **counsel**-gated per country and cites the authority's and the partner's official documentation.

---

## 8. Business statements and exports

### 8.1 Statements
- **Daily close** (business day in the business time zone): order and booking counts; gross sales; discounts; tax collected per rate; delivery charges; service fees (customer-paid vs absorbed, per PRODUCT Q8); tips; refunds; net; split by payment method (card per provider, cash, transfer) and by fulfilment; cash expected (for the till and, in Phase 3, per driver shift).
- **Monthly statement:** the same, per day and in total, plus the platform invoice reference for the period.
- Figures come from the frozen order snapshots and the ledgers; each has an API test against seed data (like P1-26). PDF and on-screen versions match exactly.

### 8.2 CSV exports
- Orders, order lines (with options), payments, refunds, bookings, deposits, service fees, tips, tax by rate, documents index (number, type, date, total, state, verify id).
- UTF-8 with BOM option for spreadsheet compatibility, ISO dates with offset, money as decimal strings at the currency's exponent plus a currency column (never floats), stable column names documented in the export.
- Personal data in exports: customer name only, and only when the exporting role has permission (owner/manager); a setting can drop it. Exports are audited.

### 8.3 Accounting mapping
- v1: **daily journal summary** CSV in the import formats of QuickBooks Online and Xero, with a mapping screen from our categories to the business's chart of accounts:

| Our category | Typical account (business chooses) |
|---|---|
| Net sales by tax rate | Sales / income |
| Tax collected per rate | Tax payable |
| Delivery and shipping charges | Delivery income |
| Tips | Tips payable or income (business decides) |
| Service fee collected from customers | Pending PRODUCT Q6 (pass-through liability vs income); default: a clearing account |
| Platform invoice (subscription + fee) | Software / platform fees expense |
| Refunds | Sales returns |
| Payments by method | Clearing account per provider; cash on hand; bank |

- Later: direct sync through each accounting product's official API (OAuth, tokens in the vault), citing its developer docs in the PR.

---

## 9. Platform invoices, fee statements and credit notes

- **Issuer:** the platform's legal entity (PRODUCT: a Delaware LLC) with its legal name, address and tax registrations from brand/legal config, never hard-coded.
- **Invoice content (extends P1-20):** number from the platform series; period (business time zone); business legal name, address and tax ID (asked at billing setup; required where the tax treatment depends on it); subscription line (plan, price-book version, regional level); one fee line per currency: order and booking count, fee base total, rate in bps, fees before cap, number of capped orders and the amount the cap removed, reversals; tax lines per §9.1; total; currency and, if different, the recorded rate (PRODUCT Q7); payment state.
- **Fee statement annex (`STM`):** one row per order or booking: date, order/booking number, base, rate, fee, cap applied (yes/no and amount), reversal references. PDF and CSV; totals reconcile to the invoice to the minor unit (test).
- **Credit notes:** the only way to correct an issued invoice: reference the invoice, list the corrected lines with reason codes, and carry their own number from a gap-free series. A refund of a platform charge pairs with a credit note.
- **Live view:** "fee so far" during the month (PRODUCT J5) uses the same query as the annex.

### 9.1 Tax on the platform's own fees (counsel)
The subscription and the service fee are the platform's own supplies of digital services to businesses in many countries. Rules differ, for example:
- **EU:** business-to-business services are generally taxed where the customer is established, with the customer accounting for VAT under the reverse charge (VAT Directive 2006/112/EC, Articles 44 and 196, https://eur-lex.europa.eu/eli/dir/2006/112/oj); supplies to non-taxable persons use the One Stop Shop (https://vat-one-stop-shop.ec.europa.eu/). VAT numbers are checked in VIES (https://ec.europa.eu/taxation_customs/vies/).
- **UK:** the reverse charge on services from overseas is being restricted to VAT-registered UK customers from 1 April 2027 (https://www.gov.uk/government/publications/reverse-charge-on-supplies-received-from-abroad/reform-of-the-business-to-business-reverse-charge-for-supplies-of-services-from-overseas).
- **India, Kenya, Nigeria, Ghana and other launch countries** tax digital services supplied by non-residents under their own rules.

**Decision:** tax on platform invoices is **counsel**-gated per country (PRODUCT Q6, Q11). The engine supports, as data per country: no tax, reverse-charge wording with the customer's tax ID, and a charged rate with a registration number. Until counsel rules for a country, that country's treatment is "unconfirmed": invoices carry no tax line (the same safe default as PRODUCT Q6), the billing dashboard lists the country as unconfirmed, and the platform-launch checklist for that country is blocked on the ruling. The engine never invents a rate.

---

## 10. Retention and privacy

| Data | Default retention | Notes |
|---|---|---|
| Customer receipts, refund receipts, deposit receipts (core) | 10 years | Longest common legal period across launch countries; per-country table may shorten or lengthen (counsel, PRODUCT Q12). |
| Party blocks (customer name, address) on customer documents | Until erasure, else with the core | Erasable on request unless a law requires the named party (§10.2). |
| Booking confirmations and change notices | 3 years after the visit | Not tax documents. |
| Platform invoices, credit notes, fee statements | 10 years | The platform's own accounting records. |
| Business statements and exports | Regenerated on demand from source data; generated files kept 90 days | |
| Kitchen tickets and print jobs | 90 days | Operational only. |
| Verify page | As long as the core document | Shows no personal data. |

### 10.1 Immutability
- Issued cores are never changed or deleted by any application role (R3, §4); retention expiry is the only deletion, run by an audited job under the platform role, which writes a `deletion_receipts` row.
- Corrections: refund receipts (customer side) and credit notes (platform side) only.

### 10.2 Erasure versus legal retention
- For customer data the business is the controller and the platform its processor (GUARDRAILS §3.4); an erasure request is executed on the business's instruction or routed to it.
- GDPR allows refusing erasure where processing is needed to comply with a legal obligation (Article 17(3)(b), Regulation (EU) 2016/679, https://eur-lex.europa.eu/eli/reg/2016/679/oj). We apply the narrowest form:
  - the party block is tombstoned (name replaced by "Erased", address removed) unless the country table marks the named buyer as legally required for that document type;
  - where it must stay, it is restricted (Article 18): excluded from search, exports and support views, available only to an audited legal-hold export;
  - the core and its hash are unaffected, so numbering, totals and verification still hold.
- Every erasure writes a `deletion_receipts` row (GUARDRAILS §4) listing what was erased and what was retained, and why.

---

## 11. Data model sketch

Tenant-owned (`business_id` + RLS) unless noted; money columns use the money type.

| Table | Key columns | Notes |
|---|---|---|
| `document_series` | id, doc_type, prefix, year, next_seq | Locked `FOR UPDATE` on issue |
| `documents` | id, doc_type, series_id, number, verify_id (unique, global), issued_at, locale, currency, template_version, core jsonb, content_hash, related_document_id, order_id?, booking_id?, fiscal_status, fiscal_provider, fiscal_ref, fiscal_qr | **Append-only**; fiscal columns null in v1 |
| `document_parties` | id, document_id, party jsonb, state (`active`/`tombstone`/`restricted`), created_at | **Append-only**; latest row wins |
| `document_deliveries` | id, document_id, channel, recipient_hash, status, sent_at | Like `notification_log` |
| `document_templates` | id, doc_type, version, country?, body | Global table (listed in `GLOBAL_TABLES`) — immutable once used |
| `fiscal_regimes` | country, regime, consumer_scope, note_key, researched_at, source_url | Global data table |
| `platform_invoices`, `platform_credit_notes`, `fee_statement_rows` | per P1-20 and §9 | Platform-owned; `app_platform` role; append-only once issued |
| `export_jobs` | id, kind, params, requested_by, file_key, expires_at | Audited |

---

## 12. Acceptance bar (all DOC items)
- Totals on every document equal the order's frozen snapshot to the minor unit for EUR, JPY and KWD seeds (property tests).
- Every document renders in `en`, `en-XA` and a non-Latin locale with no overflow, on screen, PDF and both thermal widths.
- No document, export, log or verify page leaks phone numbers or emails (logged-data census extended to document payloads).
- Issued rows cannot be updated or deleted (trigger + grant tests).
- The service fee appears per the display mode on every customer money document (test per mode).
