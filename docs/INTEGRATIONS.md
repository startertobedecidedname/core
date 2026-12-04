# Partnerships and first-party integrations

This document ranks and specifies the first-party integrations, and lists the edge cases that cut across the marketplace, the apps platform and the integrations. Roadmap items are `INT-xx` in `docs/ROADMAP.md` (Phase E3). Payment plugs already planned are P5 items; they are ranked here too, so that one list covers everything.

Research date: **3 Dec 2026**. Every external fact cites its source. "Could not verify" means that the official page could not be read or did not say. "Third-party" means that only a secondary source was found. CLAUDE.md rule 11 still applies: **before building, re-read the provider's own docs and cite them in the PR.** This document is a starting point, not a substitute.

The rules in `docs/GUARDRAILS.md` win. For integrations, the important ones are: no platform handling of order money (§1.1), credit only on server confirmation (§1.3), partner credentials only in the vault (§2.2), personal data minimised (§3), and nothing regulated switched on without counsel (§6.3).

---

## 1. How integrations are built (INT-01)

- **One connector interface** in `packages/integrations/<partner>`: connect (OAuth or pasted keys), health check, disconnect, inbound webhook parsing (verified on raw bytes), and the partner-specific operations. Only connector code may import a partner SDK (the same boundary rule as payments, QUALITY §4).
- **Connections** are tenant rows (`integration_connections`, RLS) with state `active`, `needs_attention` or `disconnected`, shown in the dashboard. Partner tokens and keys live only in the **vault** (ARCHITECTURE §8).
- **Every outbound call** goes through the job queue with retries and a **circuit breaker per partner**. Every integration has a documented **fallback** for when the partner is down (§5.3).
- **Integrations use the public API** and the extension points in `docs/APPS-AND-API.md` wherever they can, so that first-party work proves the platform for third parties.
- **Data sent to a partner** is the minimum for the job, and listed in the PR. Customer data goes to a partner only when the business turned the integration on and the flow needs it.

## 2. Priorities: growth impact versus effort

Impact is the growth it brings to businesses in the launch regions (`docs/PRODUCT.md` §6). Effort includes the partner programme's approval time.

| Rank | Integration | Impact | Effort | Tier | Roadmap |
|---|---|---|---|---|---|
| 1 | **Regional payment plugs** (PayPal, Mercado Pago, Paystack, M-Pesa, PowerTranz, Flutterwave, Razorpay, Square) | Very high: Stripe does not serve the Caribbean or most of Africa (§3.8), so without them a large part of the launch regions has no card checkout | M each | 1 | P5-01 to P5-07, INT-15 |
| 2 | **WhatsApp Business Platform**: catalogue, order messages | Very high: customers in LatAm, Africa and the Caribbean already shop over WhatsApp | M | 1 | INT-03 (on P1-24) |
| 3 | **Google**: Business Profile links, Actions Center redirect | High: "Order" and "Book" buttons on Google Search and Maps, where customers already look | S (links) to L (Actions Center partner) | 1 / 2 | INT-02, INT-09, INT-21 |
| 4 | **On-demand delivery**: Uber Direct, DoorDash Drive | High where they operate: delivery without the business's own drivers | M | 1 | INT-04, INT-05 |
| 5 | **Kitchen and receipt printers**: Star, Epson | High for restaurants: a kitchen without a printer fallback cannot trust the system | S-M | 1 | P1B-05, DOC-06 (adapters); INT-06 (tested-models matrix) |
| 6 | **Maps and geocoding** | Enabling: delivery zones, marketplace distance | S | 1 | INT-16 |
| 7 | **Sanctions and business screening** | Enabling: required before scale (§5.1) | S | 1 | INT-17 |
| 8 | **Google Merchant Center** | Medium: free product listings for selling businesses | M | 2 | INT-07 |
| 9 | **Meta catalogue for Facebook and Instagram** | Medium: discovery on social, checkout on our storefront | M | 2 | INT-08 |
| 10 | **Accounting**: Xero, QuickBooks Online, Zoho Books | Medium: retention more than growth | M | 2 | DOC-13, DOC-23 (QuickBooks, Xero); INT-11 (Zoho Books, partner listings) |
| 11 | **Marketing**: Mailchimp, Klaviyo | Medium: repeat orders, mostly Growth and Pro businesses | M | 2 | INT-12 |
| 12 | **Automation**: Zapier, Make | Medium: covers the long tail of requests | S-M | 2 | INT-13 |
| 13 | **Regional delivery** (Lalamove and others) | Medium, market by market | M each | 2 | INT-10 |
| 14 | **Phone verification** (WhatsApp codes, SMS fallback) | Medium: consumer sign-in where email is rare | S | 2 | INT-18 |
| 15 | **Card terminals** via providers | Low-medium: in-person payments, few launch countries supported | M | 3 | INT-14 |
| 16 | **Tax engines** (Stripe Tax and others) | Low for launch regions (§3.11) | M | 3 | INT-19 |
| 17 | **Click-to-WhatsApp ads** attribution | Low-medium: later growth tool | M | 3 | INT-20 |

**Top five by impact:** regional payment plugs, WhatsApp, Google, on-demand delivery, kitchen printers.

---

## 3. Integrations

Each entry gives: **unlocks** (what the business gets), **programme** (the partner programme and its requirements), **docs** (the API docs URL), and **to qualify** (what the platform must do).

### 3.1 Google

**Business Profile order and booking links (INT-02, tier 1)**
- **Unlocks:** "Order", "Book" and "Shop" links on the business's Google profile in Search and Maps, pointing to its storefront.
- **Programme:** the Business Profile APIs, with the business connecting its own Google account. `placeActionLinks` supports the link types `APPOINTMENT`, `ONLINE_APPOINTMENT`, `FOOD_ORDERING`, `FOOD_DELIVERY`, `FOOD_TAKEOUT` and `SHOP_ONLINE` (the last added in Dec 2022). The API access approval process **could not be verified**.
- **Docs:** https://developers.google.com/my-business/reference/placeactions/rest/v1/locations.placeActionLinks ; change log: https://developers.google.com/my-business/content/placeactions/change-log
- **To qualify:** apply for Business Profile API access; OAuth consent screen verification for the business-management scope; links carry a source token (MKT-02). Profile ownership confirmed through this API is also a V2 verification signal (`docs/MARKETPLACE.md` §6.1).

**Actions Center: appointments and ordering redirect (INT-09 and INT-21, tier 2)**
- **Unlocks:** Google shows "Book" or "Order online" buttons for **all** of our eligible businesses at once, from feeds, without each business connecting Google.
- **Programme:** Actions Center. Partners fill in an interest form and Google decides. The landing page lists, for **Appointments**, Redirect and Offers only: there is **no end-to-end appointments booking** listed (end-to-end exists only under Dining Reservations). For **Food Ordering** it lists Redirect, UCP and Offers. https://developers.google.com/actions-center
  - **Appointments Redirect** rules: verticals include beauty, care, education, healthcare, home services, pet, professional services, vehicle and wellness. The merchant must match a Google Maps listing, services must be bookable by the public, and partner support must answer emergencies within 1 business day and other issues within 2. A merchant with no future availability cannot go live. https://developers.google.com/actions-center/verticals/appointments/redirect/policies/platform-policies ; https://developers.google.com/actions-center/verticals/appointments/redirect/overview
  - **Ordering Redirect** still takes partners through the interest form. It needs a physical location that matches Maps and links to merchant-specific ordering pages; integration takes about 6-8 weeks; countries are not stated. https://developers.google.com/actions-center/verticals/ordering/redirect/overview
  - **The old end-to-end ordering** ("Order with Google" checkout) has been moved to Redirect; the original shutdown date was 1 Jul 2024. https://developers.google.cn/actions-center/verticals/ordering/e2e/transitioning-to-redirect/frequently-asked-questions?hl=en
- **To qualify:** merchant and service feeds generated from `public_listings`, matching to Maps listings, a support process that meets the response times, and enough businesses to interest Google. Apply once the marketplace (Phase E1 v1) has real volume.

**Google Merchant Center (INT-07, tier 2)**
- **Unlocks:** free product listings and, if the business pays Google, Shopping and local inventory ads, for online-selling businesses.
- **Programme and status:** the **Content API for Shopping was sunset on 18 Aug 2026**, fails intermittently from 1 Sep 2026 without an extension, and shuts down fully in early 2027. Build only on **Merchant API v1**. https://developers.google.com/shopping-content/guides/sunset ; https://developers.google.com/merchant/api
- **Local inventory** needs store code, availability, quantity and price per store, a published Business Profile, and a supported country. https://support.google.com/merchants/answer/3271956 ; https://support.google.com/merchants/answer/14615117
- **To qualify:** product feed from the catalogue (prices in the business's currency, tax and shipping rules), the business's own Merchant Center account linked by OAuth, and verified website ownership of the storefront domain or custom domain.

### 3.2 Meta

**WhatsApp Business Platform: catalogue and order messages (INT-03, tier 1)**
- **Unlocks:** the business's catalogue inside WhatsApp; single- and multi-product messages; customers send a cart as an "order" message. We turn it into a draft order and send back a link to confirm and pay on the storefront.
- **Docs:** index https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt ; single- and multi-product messages under `/whatsapp/catalogs/`; the order webhook under `/whatsapp/webhooks/reference/messages/order`.
- **Programme:** **Tech Provider**: a Meta app with the WhatsApp use case and a business portfolio; business verification before App Review; App Review with two videos; advanced access to `whatsapp_business_messaging` and `whatsapp_business_management`. Businesses join through **Embedded Signup**, and **each business adds its own card for WhatsApp billing**, so the platform does not pay or rebill message costs. https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers
  - Upgrading to **Tech Partner** needs at least 10 active messaging accounts, an average of 2,500+ messages a day over 7 days across them, few low-quality days, and Meta Blueprint training. https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/upgrade-to-tech-partner.md
- **Payments inside WhatsApp** exist only in some countries: India (deep integration with Razorpay, PayU, Billdesk and Zaakpay; payment links through others) and Brazil (Pix, payment links, boleto, offsite card). In Brazil, "WhatsApp does no reconciliation"; the business reconciles with its provider. Mexico and Singapore **could not be verified**. https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/overview ; https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-br/overview.md
  - **Rule:** a WhatsApp payment status is never a credit. An order becomes paid only on the business's provider's confirmation (GUARDRAILS §1.3). In-chat payments are a later item, per country, through the matching payment plug.
- **Pricing note:** per-message pricing since 1 Jul 2025; since 1 Oct 2026, service and utility messages that were free are charged again, with 1,000 free service messages a month per number. https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing.md. This affects the per-country messaging caps (GUARDRAILS §2.7).
- **To qualify:** Tech Provider onboarding, business verification of the company, App Review, and the template and opt-in rules already required by P1-24.

**Facebook and Instagram Shops (INT-08, tier 2)**
- **Unlocks:** the catalogue on Facebook and Instagram; shoppers browse there and check out on our storefront.
- **Programme:** checkout happens on the business's website through a **checkout URL** that must pass Meta's validation tool in Commerce Manager. https://developers.facebook.com/documentation/ads-commerce/commerce-platform/setup-checkout-url. That on-platform checkout ended in the US on 4 Sep 2025 is **third-party** only.
- **To qualify:** a catalogue feed, a checkout URL format on the storefront that pre-fills the cart, and the Meta app permissions for catalogue management (shared with INT-03's Meta app).

**Click-to-WhatsApp ads (INT-20, tier 3)**
- **Unlocks:** a business runs a Facebook or Instagram ad that opens a WhatsApp chat; orders from those chats are attributed.
- **Programme:** Marketing API with `ads_management`, `pages_manage_ads`, `pages_read_engagement` and `pages_show_list`; a Page with a linked WhatsApp number; `destination_type=WHATSAPP`; Meta reviews each ad. https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/messaging-ads/click-to-whatsapp
- **To qualify:** Marketing API app review. Ad spend is paid by the business to Meta directly, never through the platform.

### 3.3 On-demand delivery

The platform runs no delivery network (`docs/PRODUCT.md` §1). These integrations let a business book a third-party courier for its own orders. Businesses with their own drivers use `docs/KITCHEN-AND-DISPATCH.md` §6. Both paths use the same order states.

| Partner | Unlocks | Programme and availability | Docs | Status |
|---|---|---|---|---|
| **Uber Direct** (INT-04, tier 1) | Courier delivery on demand, quoted at checkout | Self-serve account creation "in select regions" (no published country list). Starts in test mode; going live needs billing, approval, then a switch to production. | https://developer.uber.com/docs/deliveries/get-started | Available |
| **DoorDash Drive** (INT-05, tier 1) | Same | US, Canada, Australia and New Zealand (excerpt). Production access is described as "currently restricted" (excerpt). Germany and Japan could not be verified. | https://developer.doordash.com/docs/drive/overview/faqs | Restricted |
| **Lalamove** (INT-10, tier 2) | Same, in its markets | Japan, Brazil, Hong Kong, Indonesia, Malaysia, Mexico (Mexico City only), Philippines, Singapore, Taiwan, Thailand, Vietnam, UAE, Saudi Arabia. No African markets. Self-serve keys; production keys need a **wallet top-up**. | https://developers.lalamove.com/ | Available |
| **Glovo** delivery-only API | Africa and other markets | Docs URL exists but did not load. | https://logistics-docs.glovoapp.com/laas-partners/index.html | Could not verify |
| **PedidosYa** | LatAm | Partner portal is NDA-gated and covers order intake for POS systems; a public delivery-only API could not be verified. | https://integrar.pedidosya.com/es/documentation | Could not verify |
| **iFood**, **Kwik** (Nigeria) | Brazil, Nigeria | Third-party sources only. | n/a | Could not verify |

Not confirmed with a public API: Rappi, Cabify, 99, Bolt, Chowdeck, Sendy, Gozem, Pickup Mtaani, and any Caribbean provider. **In the Caribbean and most of Africa, the business's own drivers are the delivery answer for now.**

- **To qualify:** a platform account per partner and country, approval for production, the delivery-provider interface (`docs/APPS-AND-API.md` §5.6), and status webhooks verified on raw bytes.
- **Who holds the courier account** is owner decision **OD-2** (§6).

### 3.4 Accounting (DOC-13, DOC-23, INT-11, tier 2)
The journal model, the QuickBooks Online and Xero export files (DOC-13) and their direct API sync (DOC-23) belong to `docs/RECEIPTS-AND-DOCUMENTS.md`. INT-11 adds Zoho Books on the same journal model, plus the partner certifications and listings below. The programme facts here inform both.

| Partner | Unlocks | Programme and cost to the platform | Docs |
|---|---|---|---|
| **Xero** | Daily or per-order sales, tax, refunds, and the platform invoice as a bill | Since 2 Mar 2026 developers pay tiered API fees by connections: Starter free (5), Core A$35/month (50), Plus A$245 (1,000), Advanced A$1,445 (10,000), Enterprise on application; data over the allowance A$2.40/GB. **Certification is required from Plus up**; Advanced and Enterprise also need a yearly security assessment. Rate limits per organisation: 60 calls a minute, 5 concurrent, 5,000 a day; app-wide 10,000 a minute. | https://developer.xero.com/pricing ; https://developer.xero.com/faq/pricing-and-policy-updates ; https://developer.xero.com/faq/limits |
| **QuickBooks Online** | Same | Intuit App Partner Program tiers Builder, Silver, Gold, Platinum. **Core calls (creates and updates) are free**; "CorePlus" calls (mostly reads) are metered, 500k a month free on Builder and blocked above it. Tier prices are third-party only. A sync that mostly **writes** stays cheap. | https://developer.intuit.com/app/developer/qbo/docs/get-started/partner-faq ; https://static.developer.intuit.com/output_html/qbo/docs/get-started/partner-faq.html |
| **Zoho Books** | Same | OAuth 2.0 with a **separate API domain per data centre**; use the `api_domain` returned at sign-in. | https://www.zoho.com/books/api/v4/introduction/ ; https://www.zoho.com/developer/oauth/multi-dc-support.html |

- **To qualify:** Xero certification before 50 connections; QuickBooks App Store listing for discovery; respect each partner's rate limits per organisation in the job queue.
- **Cost note:** Xero now charges the developer per connection. At scale this is a real platform cost; decide whether the integration stays on every plan once the connection count grows (part of OD-4's plan gating).

### 3.5 Marketing (INT-12, tier 2)
- **Mailchimp:** audience sync and e-commerce events. The Integration Partner Program is free and needs the current Marketing API (3.0), OAuth 2 and **25+ active users in the last 90 days**; benefits are a marketplace listing and a badge. https://mailchimp.com/developer/integration-partner-program/
- **Klaviyo:** profiles and events for flows. Listing needs OAuth with the narrowest permissions, secure credential storage and a **security review**; Klaviyo may decline any app. https://developers.klaviyo.com/en/docs/klaviyo_app_listing_requirements
- **Rule:** only customers with marketing consent **for that business** are synced (GUARDRAILS §3.6). An unsubscribe at the partner comes back by webhook and writes a withdrawal row (`docs/MARKETPLACE.md` §11.3).

### 3.6 Automation (INT-13, tier 2)
- **Zapier:** a public integration built on our public API and webhooks. Partner tiers by active users and a health score, re-checked quarterly: Silver 50, Gold 350, Platinum 3,000. Publishing needs rights to the API and a publicly launched product. https://docs.zapier.com/platform/publish/partner-program ; https://docs.zapier.com/platform/publish/integration-publishing-requirements
- **Make:** a public app needs Make's review, and its components cannot be deleted once public. The Technology Partner programme is free for companies with a verified app. https://developers.make.com/custom-apps-documentation/app-review/overview ; https://www.make.com/en/technology-partners
- **To qualify:** API-06 OAuth apps and API-03 webhooks must exist first. These are the first "third-party style" apps we build on our own platform.

### 3.7 Hardware

**Receipt and kitchen printers (tier 1).** The `printing` module is P1B-05 (`docs/KITCHEN-AND-DISPATCH.md` §3.6). The Star CloudPRNT and Epson ePOS-Print adapters, layouts and raster printing are DOC-06 (`docs/RECEIPTS-AND-DOCUMENTS.md`). INT-06 adds only a tested-models matrix: real printers of each family run the P1B-05 and DOC-06 tests, and the published supported-models list names only models that passed.
- **Star Micronics CloudPRNT:** the printer polls our server over HTTP and JSON. https://star-m.jp/products/s_print/sdk/StarCloudPRNT/manual/en/protocol-reference/index.html. Also WebPRNT (browser printing) and the StarXpand SDK for Web.
- **Epson:** the ePOS SDK for JavaScript (https://download4.epson.biz/sec_pubs/pos/reference_en/epos_js/index.html) and Server Direct Print, a printer-side feature where the printer fetches jobs from a server (https://epson.com/s/SPT_C31CC74542).
- **To qualify:** no programme; buy test printers of each family (INT-06).

**Card terminals through providers (INT-14, tier 3).** In-person card payments run on the business's own provider account, like online payments.
- **Stripe Terminal:** the server-driven integration supports smart readers only (no mobile readers, no offline payments). https://stripe.com/docs/terminal/readers. Countries: US, Canada, Mexico, Singapore, UK, Ireland, Australia, New Zealand, Japan, Hong Kong, Malaysia, plus the EU, EEA and Switzerland; no Caribbean or African country. https://docs.stripe.com/terminal/payments/regional
- **Square Terminal API:** needs a Square Terminal device; Square takes payments in only 8 countries (US, CA, GB, IE, FR, ES, AU, JP). https://developer.squareup.com/docs/terminal-api/overview ; https://developer.squareup.com/docs/build-basics/international-development
- **To qualify:** the matching payment plug (P1-17, P5-02). The same credit rule applies: a terminal payment counts only on the provider's server confirmation.

### 3.8 Payments: partner and platform programmes
How a platform connects a business's **own** account. The platform takes no application fee in v1 (ARCHITECTURE §7: the fee is billed monthly), so fee mechanics are noted only for completeness.

| Provider | How the business connects | Countries | Programme and requirements | Fit with GUARDRAILS §1.1 | Docs |
|---|---|---|---|---|---|
| **Stripe Connect** (P1-16) | Stripe-hosted onboarding for new accounts. Stripe says connecting existing accounts by OAuth is "not recommended for new platforms", and since 2021 OAuth cannot connect accounts controlled by another platform. **P1-16 must follow Stripe's current recommended flow** (as ARCHITECTURE §7 already says). Direct charges are on the business's account. | 44 fully available countries, including US, CA, GB, MX, BR; India and Indonesia in preview. **No Caribbean countries.** Nigeria, Ghana, Kenya, South Africa and Côte d'Ivoire are served through Paystack. | Connect platform agreement. A platform based outside Brazil cannot take application fees from Brazilian accounts (irrelevant while we take none). | Direct charges: compliant | https://docs.stripe.com/connect/direct-charges ; https://docs.stripe.com/connect/oauth-standard-accounts ; https://stripe.com/global |
| **PayPal** (P5-01) | Partner Referrals API; the business needs a PayPal business account. | Platform-fee country list could not be verified. | **PayPal must approve the platform before live access.** | Compliant with direct payments to the business | https://developer.paypal.com/docs/multiparty/ |
| **Square** (P5-02) | OAuth | US, CA, GB, IE, FR, ES, AU, JP | Platform needs its own Square account per country if it takes app fees | Compliant | https://developer.squareup.com/docs/payments-api/take-payments-and-collect-fees ; https://developer.squareup.com/docs/build-basics/international-development |
| **Mercado Pago** (P5-03) | OAuth token per seller | Developer sites for MX, AR, BR, CL, CO, UY; one official country list could not be verified | Marketplace application setup | Compliant (payment lands on the seller's account) | https://www.mercadopago.com.mx/developers/en/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace |
| **Paystack** (P5-04) | **No OAuth found.** The business pastes its own API keys (vault), and charges run on its own account. | Businesses registered in Nigeria, Ghana, South Africa and Kenya. Côte d'Ivoire and Egypt unconfirmed. | None for own-keys use | **Own keys: compliant. Split payments are NOT:** they use subaccounts under the platform's main account, so the money would land on the platform's account first. Never use splits. | https://support.paystack.com/en/articles/2130562 ; https://paystack.com/docs/v2/payments/split-payments |
| **Flutterwave** (INT-15) | Pasted keys (vault), charges on the business's own account | Country list could not be verified (third parties say 34 African countries) | None for own-keys use | **Own keys: compliant. Subaccount splits are NOT**, for the same reason as Paystack. | https://developer.flutterwave.com/docs/collecting-payments/split-payments |
| **Razorpay** (P5-05) | Technology Partners must use Razorpay OAuth and complete KYC | India only | Technology Partner programme | Compliant | https://razorpay.com/docs/partners/technology-partners.md |
| **M-Pesa (Safaricom Daraja)** (P5-07) | The business's own Paybill or Till shortcode and its own Daraja app credentials (vault); STK Push to the customer's phone | Kenya | Go-live per shortcode with a business-administrator user; STK Push on a Till needs a separate shortcode (**third-party**; confirm on the portal) | Compliant: funds go to the business's shortcode | https://developer.safaricom.co.ke/ |
| **PowerTranz** (P5-06) | Pasted keys, hosted page (PRODUCT §5) | Caribbean (confirm in P5-06) | Research in P5-06 | Compliant with hosted page and own merchant account | Cite in P5-06 |

**Key finding for the launch regions:** Stripe and Square do not serve the Caribbean, and Stripe reaches West and East Africa only through Paystack. **Card checkout for Caribbean businesses depends on P5-06 (PowerTranz) and P5-01 (PayPal, where available)**, plus cash and bank transfer. Consider moving P5-06 and P5-04 earlier if the Caribbean and Africa launches come first. This is a sequencing call for the product lead, not a guardrail change.

### 3.9 Maps and geocoding (INT-16, tier 1)
- **Google Maps Platform:** since 1 Mar 2025 the $200 monthly credit is replaced by free usage per product (10,000 / 5,000 / 1,000 events for Essentials / Pro / Enterprise SKUs). https://developers.google.com/maps/billing-and-pricing/march-2025
  - **Storage limits:** Place IDs may be stored indefinitely, but **coordinates may be cached for at most 30 consecutive days**, business names, addresses and reviews must not be saved, and attribution is required off a Google map. https://developers.google.com/maps/documentation/places/web-service/policies. Directions content cannot be used with a non-Google map (excerpt of the 2026 terms): https://cloud.google.com/archive/maps-platform/terms/maps-service-terms-20260610
- **Mapbox:** default ("temporary") geocoding results cannot be stored; **permanent geocoding** (`permanent=true`) can be stored but returns no business names. https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/
- **HERE:** geocoding free up to 30k a month, then about $0.83 per 1,000; permanent storage is not in the Base plan. https://developers.here.com/plans
- **OpenStreetMap Nominatim** (public instance): at most 1 request per second, a real User-Agent, caching, and no autocomplete or bulk use. Not for production. https://operations.osmfoundation.org/policies/nominatim/
- **Decision for INT-16:**
  - The geo point stored on a business location (PostGIS, permanent) must come from a source whose terms **allow permanent storage**: a permanent-geocoding product, or a pin the business places and confirms. Never store Google geocodes permanently.
  - Customer address lookups at checkout use a temporary geocode per request and are not stored beyond the order's delivery check. They are never kept as a profile.
  - All geocoding is behind a `geo` provider interface so that the provider can change per region. The routing provider for dispatch (`docs/KITCHEN-AND-DISPATCH.md` §6.2) shares the same interface family.

### 3.10 Messaging and one-time codes (INT-18, tier 2)
- **WhatsApp authentication templates:** copy-code, one-tap autofill (Android) and zero-tap (Android only). https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates/. Higher "authentication-international" rates apply in up to 18 markets, including Nigeria and South Africa. https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/authentication-international-rates
- **Twilio Verify:** the WhatsApp channel needs **your own WhatsApp business number** since 1 Mar 2024; automatic fallback to SMS is only a limited pilot. **Fraud Guard blocks SMS pumping only for SMS.** https://www.twilio.com/docs/verify/whatsapp ; https://www.twilio.com/docs/verify/preventing-toll-fraud/sms-fraud-guard ; https://www.twilio.com/docs/verify/preventing-toll-fraud
- **Vonage Verify v2:** silent authentication, WhatsApp (own business account), SMS and others, tried in a fallback order. https://developer.vonage.com/en/verify/concepts/workflow
- **Infobip 2FA:** SMS, voice and email; WhatsApp codes are a separate product. https://www.infobip.com/docs/api/platform/2fa.md
- **Sinch:** could not verify.
- **Decision for INT-18:** send codes through our own WhatsApp number (we already need one for P1-24) with our own fallback to SMS, rather than relying on a vendor's pilot fallback. SMS only after WhatsApp fails, with per-phone, per-IP and per-country limits, a daily spend ceiling (GUARDRAILS §2.7), and a block list of high-fraud number ranges.

### 3.11 Tax (INT-19, tier 3)
- **Stripe Tax:** the business must be based in a supported country (US including Puerto Rico, CA, MX, GB, EU, CH, NO, AU, NZ, JP, SG, HK, AE). **Businesses in the Caribbean, Nigeria, Ghana, Kenya and South Africa cannot use it.** A standalone tax API works for payments processed outside Stripe, and returns zero tax wherever the business has no registration. With Connect, each connected account sets up its own tax settings. https://docs.stripe.com/tax/supported-countries ; https://docs.stripe.com/tax/custom ; https://docs.stripe.com/tax/tax-for-platforms
- **TaxJar:** still running, now the US filing partner inside Stripe Tax. https://www.taxjar.com/blog/how-taxjar-and-stripe-tax-work-together
- **Avalara AvaTax:** API-based, works with any payment provider, with a certified-integration programme. https://www.avalara.com/us/en/partners/welcome.html
- **Quaderno** (works with any provider; 150+ countries, vendor claim): https://support.quaderno.io/article/1315-supported-jurisdictions. **Fonoa** (API-first, vendor claims): https://fonoa.com/platform/tax. **Anrok:** https://www.anrok.com/integrations
- **Decision:** the default stays business-defined tax rates (ARCHITECTURE §6); the platform does not file taxes. A tax engine is an **optional per-business connector** for businesses in supported countries that ask for automatic rates. The computed rates are snapshotted on the order like manual ones, in ppm where the engine's rate fits exactly (ARCHITECTURE §4). INT-19 settles how an engine's own tax amounts and any rate finer than 1 ppm are kept (the engine's amounts snapshotted, or the rate refused), never rounded silently.

---

## 4. Requirements every integration must meet

1. Tokens and keys only in the vault. Disconnect revokes at the partner where possible and deletes our copy.
2. Health check, circuit breaker and a tested fallback (§5.3).
3. Inbound webhooks verified on raw bytes, deduplicated by event id, processed idempotently.
4. No money credited from a partner's word unless the partner **is** the business's payment provider and the credit passes `applyProviderState()` (ARCHITECTURE §7).
5. The data sent is the minimum, listed in the PR, and covered by the privacy notice.
6. The partner's docs are cited, and its terms (storage, attribution, display) are checked against how we use the data.
7. An owner for the partner relationship and a check of the partner's deprecation notices each quarter (§5.15).

---

## 5. Ecosystem edge cases

Each case gives the rule and the item that builds it. These apply across the marketplace, apps and integrations.

### 5.1 Businesses in sanctioned countries (MKT-01, INT-17)
- **Gate:** signup, marketplace access, payouts to app developers (if OD-3 adopts M2) and app installs are refused for comprehensively sanctioned countries and regions. The list is **data maintained with counsel**, not code.
- **Current US picture** (OFAC): active programmes include Cuba, Iran, North Korea and the Ukraine/Russia-related programmes. Crimea is covered by EO 13685, and the so-called DNR and LNR "Covered Regions" by EO 14065 (excerpt). **Syria is no longer comprehensively sanctioned:** EO 14312 took effect on 1 Jul 2025, the Syrian Sanctions Regulations were removed on 25 Aug 2025, and list-based sanctions remain. https://ofac.treasury.gov/sanctions-programs-and-country-information ; https://ofac.treasury.gov/sanctions-programs-and-country-information/syria-sanctions-inactive-and-archived ; https://ofac.treasury.gov/sanctions-programs-and-country-information/ukraine-russia-related-sanctions ; https://ofac.treasury.gov/faqs/1006
- **EU and UK** lists also apply where we serve those markets. The EU Sanctions Map (https://www.sanctionsmap.eu) is a guide, not the legal text.
- **Cuba is in the Caribbean launch region** but is excluded under US sanctions, because the company is a US entity. Marketing for the region must not imply otherwise.
- **Region-level sanctions** (Crimea and others) need address-level checks, not only the country code.
- **People screening:** business owners and developers with protected scopes are screened against sanctions lists at signup and when lists change (INT-17). A hit **holds** the account for human review; nothing is auto-deleted, and the decision is audited.
- **Countries with heavy but not comprehensive sanctions** (for example Russia and Belarus) are a policy decision for counsel; the gate supports them as data.
- **Providers screen too:** a payment provider may refuse a business that we allowed. Card checkout then stays off for it (J4).

### 5.2 Currency mismatch between a business and its provider (P1-16, P5)
- At connect, `getCapabilities()` returns the currencies the account can charge (ARCHITECTURE §7). **If the business's currency is not among them, the provider cannot be activated for card checkout.** We never convert currencies at checkout.
- **Settlement currency** (what the provider pays out in) is the provider's business; the order, fee and invoice stay in the business's currency.
- **Changing the business's currency** is blocked while orders or bookings are open, and requires every active provider to support the new one. Past orders keep their currency.
- **Provider minimums and quirks** (minimum charge amounts, zero-decimal handling, amounts that must be multiples of 100) are handled inside the adapter. An order below a provider's minimum hides that method and offers others.
- **Platform invoice** currency follows PRODUCT Q7 (USD at a recorded rate when the billing provider cannot charge the business's currency).

### 5.3 Partner outages
| Partner down | What happens |
|---|---|
| Payment provider | The circuit breaker hides that method at checkout; other methods remain. Pending attempts keep being reconciled (GUARDRAILS §1.7); nothing is credited without confirmation. The business sees "needs attention". |
| Delivery partner | Quotes fail fast; checkout offers pickup or the business's own delivery. Active deliveries move to a state the business must resolve, with an alert. |
| WhatsApp | Messages fall back to email or SMS (ARCHITECTURE §10). WhatsApp draft orders wait. |
| Maps or geocoding | An address is accepted without a geo point; the delivery check falls back to the business's zone list or postcode rules, or the business confirms the address manually. |
| Google, Meta, accounting, marketing, automation | Sync jobs queue and retry; nothing customer-facing breaks. |
| Our own outage seen by partners | Inbound webhooks are retried by partners; our ingress is idempotent, so replays are safe. |

Outages are on a status page; partner incidents are linked.

### 5.4 Webhook storm
- **Inbound** (a provider replays thousands of events): the ingress verifies, stores the raw event with a unique `(provider, event_id)` and acknowledges fast; processing runs from the queue with **per-business concurrency limits**. Verified events are never dropped; they wait.
- **Outbound** (an app's endpoint is slow, or a bulk change fans out): per-endpoint concurrency caps, coalescing of high-frequency topics, one `catalog/bulk_updated` for bulk imports instead of thousands of events, and auto-disable after the retry window (`docs/APPS-AND-API.md` §3.7).
- **Self-inflicted loops:** an app that writes a resource in response to that resource's webhook could loop. Webhooks carry the actor; a write by app X does not send X its own echo unless it subscribes to it explicitly; a loop detector alerts at a write-rate threshold.
- Load tests (QUALITY §1, k6) include a webhook burst at 10× peak, as already required.

### 5.5 An app that leaks data
1. **Contain:** the kill switch suspends the app globally (API-12). Tokens are revoked, webhooks stop, extensions disappear, and webhook signing secrets for that app are rotated.
2. **Scope:** the per-app audit log of reads shows which businesses and which resources the app read, and when (`docs/APPS-AND-API.md` §10.7).
3. **Notify:** affected businesses are told quickly with the scope, because they are the controllers and may have their own deadlines (for example, GDPR's 72 hours to notify a supervisory authority). Counsel decides on the platform's own notifications.
4. **Remediate:** the developer must show the fix, an independent test may be required, and re-listing goes through full review. Repeated or wilful leaks end the developer account.
5. **Learn:** a post-incident review checks whether the review checklist or protected-data levels missed something.

### 5.6 A business changes provider mid-order
- A payment attempt is bound to the **connected account it was created on** (ARCHITECTURE §7: the account must match on every state change).
- If the business disconnects that provider while attempts are pending, card checkout for it stops at once (J4), but **reconciliation continues** against the stored account reference. If the provider revoked our access and a lookup is no longer possible, the attempt raises an alert and the business resolves it from its provider dashboard; it is never silently dropped (GUARDRAILS §1.7).
- **Refunds** go to the original payment on the original provider (GUARDRAILS §1.10). If that provider is disconnected, the business must reconnect it to refund through us, or refund on the provider's own dashboard and record it here as an external refund (audited). The platform never refunds from its own funds.
- The disconnect screen warns about pending attempts and recent orders that may still need refunds.

### 5.7 Marketplace orders for a closed business
- The listing shows "Closed, opens at …" in the business's time zone; "open now" is computed server-side (`docs/MARKETPLACE.md` §4.4).
- **Race:** the business closes, pauses, or is put on hold between cart and checkout. The server refuses at order creation (P1-05) with a clear message and keeps the cart (P1-37). Scheduled orders for opening time are offered only if the business allows them (P1-39).
- **Paused for billing or busy** (dunning, kitchen pause P1B-08): the business drops out of marketplace results within a minute (P4-01) and the storefront shows the paused state.
- **Stale caches** never decide: CDN-cached listings may show "open" for seconds; the order API decides.
- **Google links** (INT-02, INT-09, INT-21) point to the storefront, which shows the same state.

### 5.8 Chargebacks on platform fees
- **The business disputes the platform's invoice charge** with its card issuer: the billing provider's dispute webhook marks the invoice `disputed`; we submit evidence (the invoice, the fee ledger lines and the order list with sources). Ordering is **not** paused at once for a first dispute; a lost dispute makes the amount outstanding and dunning follows (PRODUCT §3). Repeated lost disputes are a termination reason in the business agreement (counsel).
- **A customer charges back an order** on the business's own provider: the business loses the order money. **Whether the platform's service fee on that order is reversed** is owner decision **OD-5** (§6). Today PRODUCT §3 reverses the fee only on refunds.
  - Recommendation: reverse the fee in proportion when the provider reports the dispute as **lost** by the business (a verified provider event, not the business's word), and do not reverse it when the dispute is won or withdrawn. Track the business's dispute rate as a risk signal (`docs/MARKETPLACE.md` §6.2).

### 5.9 Minors and age-restricted goods
- Age-restricted categories stay off until counsel enables them per country (GUARDRAILS §6.2; `docs/MARKETPLACE.md` §6.3).
- When enabled: an age confirmation before the item goes in the cart, the business's check at handover, and a delivery partner's own ID check where its service supports it (not verified for any partner in §3.3; confirm per partner before enabling). Delivery partners that cannot check age are not offered for orders with restricted items.
- Consumer accounts have a minimum age per market. No ads based on profiling for users who are reasonably likely to be minors (DSA Art. 28), and no extra data is collected just to check age.
- Apps cannot add restricted categories or bypass the age gate (no scope reaches it).

### 5.10 Time-zone and DST edge cases in bookings
- **Slots** are generated in the business's zone (ARCHITECTURE §5, P2-03): no slot in a spring-forward gap, no duplicates in a fall-back overlap.
- **The customer is in another zone:** times show in the business's zone with a note (J2); reminders are sent at instants computed from the booking's instant, so "24 h before" is exactly 24 hours.
- **Future bookings and tz-database changes:** governments change DST rules with little notice. A future booking stores its **instant, the wall-clock time and the zone**. When a tz-data update changes the wall-clock meaning of stored instants, a job recomputes affected future bookings, keeps the wall-clock time the customer chose, and tells the business and customer if anything moved.
- **The business changes its time zone** (it moved, or the setting was wrong): future bookings keep their instants, staff schedules (wall-clock rules) are re-read in the new zone, and bookings that now fall outside hours are flagged to the business rather than moved silently.
- **Hours across midnight** (for example 18:00-02:00) belong to the day they start on. So a date marked closed blocks only the hours that start on it: Friday 20:00-02:00 still runs until 02:00 on a closed Saturday (product-lead ruling, 2026-12-03; ARCHITECTURE §5).
- **Integrations:** Google availability feeds (INT-09) and calendar exports send instants with offsets, never naive local times. The feed is tested across a DST change for each seed booking business.

### 5.11 Multi-location chains (P5-10)
- Each location has its own hours, zones, kitchen, reviews and marketplace listing (`docs/MARKETPLACE.md` §12.4).
- **One currency per business** (ARCHITECTURE §4): a chain spanning countries or currencies is several businesses linked by a brand, each with its own plan, providers and invoice.
- **Provider accounts** can be one per location or shared across locations of one business, as the provider allows. A location's orders always record which account was used.
- **Locations in different time zones** inside one business: each location has its own zone for hours and slots; billing periods use the business's zone (ARCHITECTURE §9).
- **Integrations per location:** Google profiles, printers, delivery partner pickup addresses and Merchant Center store codes are per location.
- **Ranking fairness:** the chain cap counts all locations of one owner.

### 5.12 Franchise ownership changes
- A location sold to a new owner is a **transfer**, never an edit of the owner field:
  1. The old owner starts the transfer; the new owner accepts and passes verification (V1 at least, and screening).
  2. A **cut-over instant** is set. Orders and bookings placed before it finish under the old owner; new ones after it go to the new owner.
  3. The old owner's provider connections are disconnected at cut-over; the new owner connects their own. No payment can land on the wrong owner's account.
  4. The old owner's billing period closes with a final invoice; the new owner's subscription and trial rules start fresh (whether a transferred business gets a trial is a price-book setting).
  5. **Customer data:** past orders are the old owner's records (they were the controller). They are not handed to the new owner unless the old owner and counsel confirm a lawful transfer. The new owner starts with the catalogue, settings, slug and marketplace listing.
  6. **Reviews** stay with the location and are labelled "under new ownership since <date>". The rating can be shown from the cut-over only, at the new owner's choice. Reviews are never deleted.
  7. Apps are re-consented by the new owner; old installations are uninstalled (with `business/redact`).
- **Franchisor and franchisee:** a franchisor brand can push catalogue templates to franchisee businesses, but cannot read their orders or customers or touch their payments unless a franchisee grants a scoped, revocable role.

### 5.13 More cases
- **Provider account in a different country from the business** (for example a US entity's account for a business abroad): allowed if the provider allows it; tax and legal settings follow the business's own address.
- **A courier cancels after pickup**, or the delivery fails: the order goes to a state the business must resolve (redeliver, refund through its provider, or mark complete with a note). The platform does not decide refunds.
- **Stale prices in partner catalogues** (WhatsApp, Meta, Google): the storefront's pricing engine is the only source at checkout. A customer arriving with an older price sees the current one before paying.
- **A business leaves the platform** with orders that may still need refunds: the dashboard stays read-only with refund actions for a period (setting), and provider connections stay until the business disconnects them.
- **Duplicate listings and claims:** a business that finds a listing of itself created by someone else can claim it through V2 evidence; the impostor's listing is held (`docs/MARKETPLACE.md` §6.2).
- **Platform tax reporting:** rules such as the EU's DAC7 may require platforms to report sellers' income even when the platform does not handle payments. **Counsel must confirm** whether the marketplace, and app billing under M2, fall in scope per market. Not verified here.

### 5.14 Partner deprecations
- Every connector records the partner API version it uses and the partner's sunset dates. A quarterly check (§4, item 7) reviews deprecation notices. Example: the Content API for Shopping sunset (§3.1).
- A partner's programme change (pricing, eligibility, closure) is recorded in this document with its date and source, and its roadmap item is updated.

---

## 6. Owner decisions raised here

| ID | Decision | Options | Recommendation | Blocks |
|---|---|---|---|---|
| **OD-2** | Who holds the account with an on-demand delivery partner? | (a) **The business's own account** with the partner; the partner bills the business directly. (b) **A platform master account**; the platform pays the partner and rebills the business on its platform invoice. | **(a) wherever the partner allows it.** (b) makes the platform pay couriers and carry the credit risk of rebilling, and Lalamove would need a platform wallet top-up. If a partner only supports (b), decide per partner with counsel. | INT-04, INT-05, INT-10 |
| **OD-5** | Is the platform's service fee reversed when a business **loses** a customer chargeback? | (a) Never (today's rule reverses only on refunds). (b) Reverse in proportion on a provider-confirmed **lost** dispute. (c) Reverse on any dispute. | **(b).** | P1-19 fee rules |

Owner decisions OD-1, OD-6 and OD-7 are in `docs/MARKETPLACE.md` §14; OD-3 and OD-4 are in `docs/APPS-AND-API.md` §12. All are listed together in `docs/PRODUCT.md` §7.
