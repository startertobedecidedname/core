# Security baseline

This is the security baseline every part of the platform is built and reviewed against. `docs/GUARDRAILS.md` wins where the two differ; this file says how its security rules are met, what is built today, and which roadmap item closes each gap. A control marked **Planned** is not in place yet and must not be described as available (GUARDRAILS §5.3).

Severity labels (S0 to S3) are the ones in GUARDRAILS. An S0 or S1 finding against anything below is fixed before any other work.

## 1. Target: OWASP ASVS Level 2

- The target is **OWASP Application Security Verification Standard, Level 2**, current version (5.0 at the time of writing), for the API, the web apps, the mobile app and the worker.
- Level 2 is the level for applications that handle personal data and payments. Where a Level 3 requirement is cheap and touches money, auth, tenancy or the vault, we meet it too.
- A verification matrix maps every Level 2 requirement to the test, census or control that meets it, or to the roadmap item that will (**SEC-01**). A requirement with neither is a gap and gets an item.
- The matrix is re-checked before the public launch and at least yearly after it.

## 2. Transport

| Control | Rule | Status |
|---|---|---|
| TLS everywhere | TLS 1.2 or newer on every public endpoint, TLS 1.3 preferred; TLS 1.0 and 1.1 and weak cipher suites refused. No plain HTTP except a redirect to HTTPS. | Planned: SEC-02 |
| HSTS | `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` on every HTTPS response of the platform's own domains, and the domains submitted to the browser preload lists. | Planned: SEC-02 |
| Security headers | A strict Content Security Policy with nonces, `frame-ancestors` limited to our own embeds, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a minimal `Permissions-Policy`. | Planned: SEC-02 |
| Database connections | Production refuses a database URL that does not verify the server certificate, and refuses `NODE_TLS_REJECT_UNAUTHORIZED` other than `1` (ARCHITECTURE §13). | Built (API boot guard) |
| Internal traffic | Service-to-service traffic inside the cloud network is encrypted too; no plaintext hop is accepted because it is "internal". | Planned: SEC-10 |

## 3. Data protection

### 3.1 Encryption at rest
- The database, its replicas and snapshots, object storage and every backup are encrypted at rest with keys held in the cloud KMS, never with keys stored next to the data. **Planned: SEC-03.**
- Keys are separate per environment: staging never holds a key that decrypts production data (ARCHITECTURE §13).

### 3.2 The credentials vault: envelope encryption with KMS
- Business provider credentials (pasted keys, OAuth tokens) are stored only through the vault (GUARDRAILS §2.2; ARCHITECTURE §8):
  - a fresh 256-bit data key per secret, AES-256-GCM, a random 96-bit nonce;
  - AAD bound to the business, provider, purpose and version, so a ciphertext moved to another business or purpose fails to decrypt;
  - the data key wrapped by a key-encryption key in the cloud KMS; the dev key provider refuses to start in production;
  - decrypts only inside the vault package, within one adapter call, gated by a `(caller, purpose)` allow-list, and each one audited;
  - rotation re-wraps data keys under a new key-encryption key, as an audited job;
  - after saving, a secret is never shown again in full.
- **Planned: P0-13.**

### 3.3 Field-level protection for sensitive personal data
- Personal data is minimised first (GUARDRAILS §3.1). What must be kept is classified, column by column, in a registry: a census fails on a column that holds personal data and is not classified. **Planned: SEC-04.**
- Sensitive classes (identity-document numbers, trader-traceability identifiers, tax ids of individuals, precise location if a feature ever needs it) are encrypted at the field level with vault data keys bound to the business and the field, so a database dump, a backup or a misrouted query exposes ciphertext only. Equality lookups use a keyed hash (blind index), never the plaintext. **Planned: SEC-04.**
- Contact data (phone numbers, emails) is hashed wherever it is needed only for correlation (logs, notification logs) (ARCHITECTURE §12).
- Erasure requests remove or anonymise personal fields; append-only evidence never holds personal data in the first place (the audit-log key registry, ARCHITECTURE §12).

### 3.4 Backups
- Backups are encrypted (§3.1), kept under a key and an account separate from the primary database, and copied to a second region.
- **A backup counts only once it has been restored.** An automated restore drill runs at least monthly into an isolated environment: it restores the latest backup, checks row counts and verifies every audit chain against its last published head. A failed drill is an alert.
- Recovery point and recovery time objectives are set by the product lead and recorded in ARCHITECTURE §13.
- **Planned: SEC-03.**

## 4. Identity and access

### 4.1 Authentication and MFA
- Sign-in is by email magic link, passkey, or Google or Apple sign-in, with sessions in Postgres that can be revoked (P0-10).
- **Business owners and platform staff must use multi-factor authentication.** A passkey counts as phishing-resistant MFA; otherwise a second factor (an authenticator-app code) is required, with single-use recovery codes. A magic link alone is one factor. Sensitive actions (connecting or changing a payment provider, the vault, billing, roles and staff, data export) also need a recent re-authentication (step-up). Whether managers need MFA too is an open question for the product lead. **Planned: SEC-05.**
- Platform staff accounts are separate from any business account, use MFA always, and reach a business's data only through role-gated, time-boxed and audited support access (GUARDRAILS §3.3).

### 4.2 Authorisation and tenancy
- Every route declares its auth: public, customer token, business role, or platform role (GUARDRAILS §2.4). Permission checks live server-side in one place. **Built in part:** route declarations and the permission map are P0-10.
- Every tenant table carries `business_id` with row-level security **enabled and forced**; the application's roles cannot bypass RLS, and the API refuses to boot as a role that could (ARCHITECTURE §3 and §13). A request for another business's resource returns 404. The tenant-coverage census and the isolation kit cover every table. **Built (P0-04).**
- Lookups before a business context exists each have their own narrow policy keyed on a transaction-local setting, are named exceptions in the tenancy registry, and need two reviews (ARCHITECTURE §3).

### 4.3 Rate limits, lockout and bot checks
- Rate limits on auth, OTP, checkout and webhook routes, per client address (an IPv6 client counted by its /64) and per account; counters in Redis, never a source of truth. **Built in part:** the rate-limit wiring and the webhook default are in the API skeleton (P0-09); sign-in and magic-link limits are P0-10.
- Repeated failed sign-ins or code checks for one account slow down, then lock the account for a time, without revealing whether the account exists. **Planned: SEC-06.**
- A privacy-preserving bot check on signup, magic-link requests and checkout, with no SMS OTP on open signup (GUARDRAILS §2.7). **Planned: SEC-06.**
- Messaging spend has per-country caps and a daily ceiling (P1-25).

## 5. Webhooks

- **Inbound:** each webhook's signature is verified on the raw request bytes with a constant-time comparison; the timestamp is checked against a tolerance; the event id is unique in the database, so a replay is a no-op; processing is idempotent and failures are retried and alerted, never swallowed (GUARDRAILS §1.3, §1.7 and §2.5). Webhook routes receive the raw bytes and are rate-limited by default. **Built in part:** raw bytes and the default limit (P0-09); a shared verification kit and a census that every webhook route uses it are **Planned: SEC-07**; each provider's checks are part of its payment item.
- **Outbound** (the public API's webhooks): signed with the Standard Webhooks scheme (id, timestamp and an HMAC over both and the body), delivered through the outbox, with secrets that rotate with an overlap. **Planned: API-03.**

## 6. Secrets and the software supply chain

| Control | Status |
|---|---|
| No secrets in the repo; secrets only in the cloud secret manager or the vault; a leaked secret is rotated first and cleaned up second (GUARDRAILS §2.1) | Built (rule and CI) |
| gitleaks in CI on every branch and in the pre-push hook; inline allows ignored; allow-list entries reviewed (CI.md §2) | Built |
| A committed, frozen lockfile; new dependencies justified in the PR | Built |
| Licence check against an allow-list; copyleft refused (CI.md §2) | Built |
| Vulnerability audit, failing on high or critical advisories (CI.md §2) | Built |
| Third-party CI actions pinned to a full commit SHA; the gitleaks binary pinned by version and checksum (CI.md §1) | Built |
| A software bill of materials and build provenance for every release; container base images pinned by digest and scanned; a dependency-update bot whose PRs go through the same gates | Planned: SEC-08 |

## 7. Edge and infrastructure

- **WAF and DDoS at the CDN.** All public traffic enters through the CDN, with managed web-application-firewall rules and network- and application-layer DDoS protection. The origin accepts traffic from the CDN only, so the edge cannot be bypassed. Rate rules at the edge back up the application's own limits. **Planned: SEC-09.**
- **Least privilege.** Infrastructure is code (P0-19). Each service runs under its own identity with only the permissions it needs; CI deploys with short-lived federated credentials, never long-lived cloud keys; staging and production live in separate accounts; KMS key policies separate who may encrypt from who may decrypt; human production access is just-in-time, time-boxed and audited, with a documented break-glass path. A policy check in CI refuses wildcard permissions. **Planned: SEC-10.**
- **Database roles.** The API, the worker and the marketplace each connect as their own role with no `BYPASSRLS`, owning nothing; migrations run as the owner role in the pipeline only (ARCHITECTURE §3 and §13). **Built.**
- **Boot guards.** Production refuses to start with dev keys, test provider keys, missing webhook secrets, a dev key provider, a missing brand config or an RLS-bypassing role. A guard is never relaxed silently (GUARDRAILS §2.6). **Built** for the API so far; each new item adds its guard.

## 8. Audit and tamper evidence

- Business and platform audit logs are append-only (triggers and missing grants), hash-chained, and hold no personal data (ARCHITECTURE §12). The verifier recomputes every hash in the application and checks the table's catalog. **Built (P0-11).**
- **Head anchoring:** at least hourly, every chain head and the entries since the last export are published to write-once storage with object lock, and a verifier job alerts on a rewrite, a cut tail or a changed table. Until it runs, the chain proves nothing against the table owner or a superuser. It must land before the first production deploy. **Planned: P0-22.**
- Security-relevant events (sign-ins, failed sign-ins, MFA changes, role changes, vault decrypts, support access, settings and flag changes) are audited, and alerts read them. **Built in part** (settings, vault and sign-in items each add theirs); alerting is SEC-11.

## 9. Incidents and breach notification

### 9.1 Incident response runbook
- One runbook covers detection, triage by severity (S0 to S3), containment, eradication, recovery and a blameless review, with named roles (incident lead, communications, scribe) and an on-call rota. **Planned: SEC-11.**
- Evidence is preserved before anything is changed: the exported audit chains, logs and the affected systems' state.
- A playbook per secret (database roles, KMS keys, provider webhook secrets, session signing keys, the CI and deploy credentials) says how to rotate it with no downtime, and each is rehearsed on staging.
- A tabletop drill runs before the public launch and at least yearly after it.

### 9.2 Breach-notification plan per region
- For a business's customer data the platform is the processor, and each business is the controller (GUARDRAILS §3.4): the platform tells the affected businesses without undue delay, with what they need to meet their own duties. For marketplace accounts the platform is the controller and notifies regulators and people itself.
- **EU and EEA (GDPR):** the controller notifies the supervisory authority without undue delay and, where feasible, within 72 hours of becoming aware of a personal-data breach, unless it is unlikely to result in a risk to people (Article 33); people are told without undue delay when the risk to them is high (Article 34). A processor notifies its controller without undue delay (Article 33(2)).
- **Every other launch country:** counsel records the regulator, the deadline, the threshold and the content before the platform launches there. Until counsel has recorded a country's rules, the plan applies the 72-hour clock there too.
- Notice templates are drafted in advance and are drafts until counsel approves them (GUARDRAILS §3.7). **Planned: SEC-12 (counsel).**

## 10. Testing and assurance

- Every change: tests first and proven red, mutation checks for guards, censuses (tenant coverage, raw card fields, logged personal data and others), and two independent reviews for money, auth, tenancy, vault and security changes (CLAUDE.md, QUALITY). **Built.**
- Phase 1 hardening includes a security review of money, auth and tenancy by two independent reviewers (P1-30).
- **External penetration test before the public launch.** An independent firm tests the web apps, the API, the mobile app, the infrastructure and tenant isolation. Every S0 and S1 is fixed and retested before launch, and no S2 is open without an owner and a date. **Planned: SEC-13.**
- **Vulnerability disclosure, then a bug bounty.** A `security.txt` (RFC 9116) and a disclosure policy with safe harbour at launch; a paid bug bounty after launch, once triage can meet its response times. **Planned: SEC-14.**
