# Engineering lessons

We have learned each of these the expensive way. Each one is a rule. The rule's enforcement point (a census, CI gate or checklist item) is named where one exists.

## Mistakes to avoid

1. **Building for one market first and "globalising later".**
   - Integer "whole unit" prices, a single hard-coded time zone with no DST, a single phone country code, English literals and one country's tax rate spread into hundreds of files. Each later became a deep rewrite.
   - Rule: money, time, i18n, phone, address and tax are global from the first commit (ARCHITECTURE §4–6).
2. **Letting the platform become the merchant.** A convenient "the platform sells, then pays the business" path wove itself into checkout. It inverted the money flow, created regulatory exposure, and was the hardest code to remove. Rule: GUARDRAILS §1.1. No code path may route order money through a platform account.
3. **Fee collection that depends on honesty.** A fee owed on cash orders leaks when businesses cancel after fulfilling or take repeat customers off-platform. Rule: accrue at a defined trigger in the same transaction, flag suspicious cancellations, and make the fee visible to the business all month.
4. **Open signup with SMS one-time codes.** SMS costs money in every country and invites SMS-pumping fraud. Rule: email, passkeys or OAuth for business signup. Phone codes only where unavoidable, with caps.
5. **Controls that look wired and are not.** A settings page edited many keys that nothing read, and dashboards showed numbers that differed from the constants the code actually used. Rule: the dead-settings census. No UI ships without a working backend.
6. **The same fact declared in many places.** Copies of "which statuses are terminal" and "is this business visible" drifted apart. Rule: one module owns each fact, and the single-source census fails on redeclarations.
7. **A mention is not a closure.** Status registers said "open" for fixed items and "done" for items that were only mentioned in a comment. A test file that *lists* a route name does not *call* it. Rule: measure the code at the site, and check coverage by real calls.
8. **Status lists written from memory.** Stale version numbers and invented items in "what's left" lists destroyed trust. Rule: verify every status line against the git log and the code before reporting it.
9. **Tests against a database that production does not have.** CI built its database with a schema push, so the policies, triggers and checks the migrations create were absent, and thousands of tests "passed" without them. Rule: tests run on a database built from the real migrations, as the least-privileged app role, with RLS on.
10. **RLS present but not bound.** Policies existed, but the per-request tenant context was switched off by default, so the safety net did nothing. Rule: `withBusiness()` is the only path, and a query without context returns zero rows (tested).
11. **Mutation tests that proved nothing.** We saw mutations that never applied, assertions that matched a decoy line, and races pre-arranged rather than injected. Rule: QUALITY §1, rule 3.
12. **Side-effect tests passing on a failed request.** A validation 400 skipped the hook being measured, and the counter moved for an unrelated reason. Rule: assert that the action succeeded first.
13. **Cleanup that deletes everything.** An `undefined` id in a delete filter means "no filter" and emptied a shared table. Fixture tenants left active broke unrelated suites. Rules: guard ids in cleanup, and create fixtures inactive.
14. **Random fixtures that flake.** Random ids containing `-` broke SQL identifiers and validators, a few percent of the time. Rule: draw random values from the validator's own alphabet.
15. **Mixing clocks.** A container clock drifting behind the host made tests comparing app time with database time fail at random. Rule: an injected `Clock`, and never mix the two in one comparison.
16. **"Green locally" is not the gate.** Test runners transpile but do not typecheck. `tsc` misses unused imports that lint catches. Linting only the touched files misses the new test file. Rule: run typecheck, lint for the whole package and tests before every push.
17. **Back-to-back merges turning main red.** Two PRs, each green alone, broke main together because each one's CI ran on an older main. Rule: same-area PRs merge one at a time, and main is watched after each merge.
18. **Dismissing a red as "flaky".** Reds called "environmental" without proof were real, and merges on top of them compounded the damage. Rule: reproduce under CI conditions or say "unexplained". If main is red, only fix main.
19. **Gates that read source as text.** Text-scanning gates broke on an apostrophe in a comment, and on a file being moved. Rule: censuses parse code (AST or schema) wherever possible, and every census has a planted-violation test.
20. **Acting on review findings without checking them.** About a third of automated review findings were false. "Fixing" them added dead code and tests for unreachable paths. Rule: reproduce each finding before you edit, and record each rejection with its evidence.
21. **A native module crashing an older app binary.** A JS bundle that imported a module the installed binary lacked froze the app at startup, and CI stayed green. Rule: guard native imports, gate bundles by app version, and run the release build.
22. **"Premium" UI that feels slow.** A beautiful redesign felt laggy: whole-screen re-renders from polling, animations on the JS thread, and unvirtualised lists. Rule: performance budgets are release gates, measured on cheap Android release builds.
23. **Dashboards that were re-skins, not tools.** Parity-ported pages felt empty and cheap next to real merchant consoles. Rule: every console has a real home page (KPIs with deltas, a "needs you" queue, live activity) built on real data. Judge it against the best products, side by side.
24. **Copying a benchmark's look.** "Best-in-class" means the quality bar (spacing, density, speed, polish), never cloning another product's style. Keep our own design.
25. **Inset card lists next to edge-to-edge pages.** The mix looked inconsistent. Rule: lists and sections run full width, with the gutter on content only.
26. **Long-lived evidence deleted by test cleanup.** Suites passed, then failed in teardown because they tried to delete audit, consent or status-log rows. Rule: evidence tables are DB-enforced append-only, and cleanup goes through the parent.
27. **New tables or money columns forgotten in registries.** CI went red several times for the same reason. Rule: before shipping a schema change, run the tenant-coverage and money censuses locally.
28. **Bulk cleanups by heuristic.** "Remove everything that looks idle" deleted live work. Rule: destructive operations take an explicit list, never a guess.
29. **A foreign key marked valid without checking a row.** Migrations run as the table owner, and FORCE row-level security applies to the owner too, so when a migration added a foreign key to a table with forced RLS, Postgres checked the existing rows through the policy, saw none, and marked the key valid while rows broke it. The same blindness hits any data step that reads rows through the policy (an `UPDATE`, an `INSERT … SELECT`) in a migration; a column type change (`ALTER COLUMN … TYPE … USING`) rewrites the table without RLS. Rule: a migration that adds a constraint to, or changes data in, a table with forced RLS lifts FORCE inside its own transaction (`NO FORCE` ... `FORCE`) and has a test that runs it on a database with rows.

## Patterns to keep

1. **One state machine module per lifecycle** (order, booking, payment attempt, subscription). It holds every edge, every derived set, and the recovery edges. Everything else imports it.
2. **Provider-neutral adapters bound to an account.** Every token and payment is bound to `{provider, environment, account}`, and an adapter refuses a binding that is not its own.
3. **Envelope encryption behind a swappable key provider**, with a dev provider that refuses to start in production.
4. **Reserve before you call.** Commit the intent or attempt row, with its idempotency key, *before* calling the provider. Then the compare-and-set moves it from pending to final exactly once.
5. **A unique `(provider, provider_txn_id)` key** on every confirmed payment, as the last line against double credit.
6. **Persistent, escalating alerts for new orders.** The unread record *is* the alert state. It re-alerts, then falls back to another channel until acknowledged.
7. **Censuses that are born strict and bidirectional**: they fail on missing registrations *and* on stale allow-list entries.
8. **Boot guards for production.** Refuse to start with dev keys, missing secrets or an unsafe configuration. Relax a guard only by a reviewed, documented exception.
9. **Hash-chained, DB-enforced audit log** for every money, auth and configuration action.
10. **Legal versioning:** a version bump plus in-product re-acceptance. Never rely on "continued use".
11. **Two independent reviews for money, auth and tenancy**, by reviewers who get the diff, not the author's conclusion.
12. **Severity triage with S0/S1 money and security fixed immediately.** Switch the feature off first if the fix will take time, and verify the claim that "nothing can be affected".
