# RiskLife development roadmap

Exactly 20 prompts including the current P01. Setup is complete and excluded. [Requirement IDs](requirements-matrix.md) have one delivery owner. Dependencies give prerequisites for work in the listed order. Only P01 is documentation work now. C means `client/src`, S means `server/src`, dashboard means `client/src/app/(private)/dashboard`. Paths are expected locations, not instructions to scaffold empty folders.

For each prompt run lint, typecheck and diff checks, plus the listed tests. Build both apps for runtime changes. Maintain README and add regression tests alongside features. Milestones describe the final commit of each completed phase, not a limit on substantive incremental work. Do not commit a failed gate or fabricate optional work.

## P01 — Requirements and architecture

- **Requirements** R01
- **Objective and scope** Reconcile the brief with existing workspaces and document decisions.
- **Dependencies** Approved setup
- **Expected files or modules** docs/*.md, README.md
- **Acceptance** Seven linked documents and single ownership of all requirements.
- **Verification** Audit IDs, links, Mermaid, lint, typecheck and diff.
- **Git milestone** `document RiskLife requirements and system architecture`

## P02 — Visual foundation and reference data

- **Requirements** R02 R03 R04
- **Objective and scope** Define original tokens and accessible controls. Prepare matching location and group choices.
- **Dependencies** P01
- **Expected files or modules** C/app/globals.css, C/components/ui, C/lib/locations.ts, S/config/locations.ts
- **Acceptance** Consistent responsive primitives and valid district pairs across both apps.
- **Verification** Review sketches, keyboard, contrast, 360/768/1440 widths, all eight groups and invalid district pairs.
- **Git milestone** `establish RiskLife visual language and location choices`

## P03 — Atlas and configuration

- **Requirements** R05
- **Objective and scope** Introduce native driver, bounded connection lifecycle, config gates, indexes and safe validation errors.
- **Dependencies** P01
- **Expected files or modules** S/config/env.ts, S/db, S/server.ts, S/middleware
- **Acceptance** One shared pool, correct named database, no accidental credential exposure.
- **Verification** Isolated Atlas startup, missing URI, duplicate index, shutdown, health and client bundle secret checks.
- **Git milestone** `prepare native MongoDB lifecycle and configuration`

## P04 — Identity and bearer enforcement

- **Requirements** R06 R07
- **Objective and scope** Verify official plugin contracts, wire Better Auth adapter, cookies, JWT, CORS and actor guards. Keep signup closed until P05.
- **Dependencies** P03
- **Expected files or modules** S/auth, S/app.ts, S/middleware, C/lib/auth-client.ts, C/lib/api.ts
- **Acceptance** Test identity gets short token, private routes require live active session plus bearer.
- **Verification** Adapter ID round trip, role injection, cookie alone, bad issuer/audience, expiry, key rotation, revoked and blocked actors.
- **Git milestone** `protect Express with Better Auth sessions and JWT verification`

## P05 — Registration and avatars

- **Requirements** R08 R09
- **Objective and scope** Enable guarded email signup, form, dependent selectors, image proxy and upload proof.
- **Dependencies** P02 P04
- **Expected files or modules** C/app/(auth)/register, C/components/avatar-upload, S/modules/uploads, S/auth
- **Acceptance** Complete registration produces only active donors, no examiner verification barrier.
- **Verification** Mismatch, duplicate email, spoofed fields, forged upload, oversized file, failed provider, valid signup.
- **Git milestone** `register donors with validated ImgBB avatars`

## P06 — Sign-in and private layouts

- **Requirements** R10 R11
- **Objective and scope** Implement login, sign-out, identity read, session restoration and responsive dashboard shell.
- **Dependencies** P05
- **Expected files or modules** C/app/(auth)/login, C/app/(private)/layout.tsx, dashboard/layout.tsx, C/components/session-provider, S/modules/users
- **Acceptance** Reload preserves valid access and guest return paths stay local.
- **Verification** Direct navigation, sign-out across tabs, outage, malicious next URL, blocked identity and role sidebar checks.
- **Git milestone** `restore authenticated navigation and role layouts`

## P07 — Editable profile

- **Requirements** R12
- **Objective and scope** Deliver self-service view, edit, avatar replacement and save.
- **Dependencies** P06
- **Expected files or modules** dashboard/profile, C/components/profile-form, S/modules/users
- **Acceptance** Every role can persist permitted fields. Email remains locked.
- **Verification** Save and reload each role, invalid pair, cross-user write, attempted role/email edits.
- **Git milestone** `support controlled member profile updates`

## P08 — Public home and featured content

- **Requirements** R13 R14 R15 R16
- **Objective and scope** Build guest/member navigation, hero, useful footer, contact handoff and admin-managed feature.
- **Dependencies** P06
- **Expected files or modules** C/app/(public), C/components/navigation, dashboard/content, S/modules/content
- **Acceptance** Both nav states and real phone/email actions work. Feature edits publish for admins only.
- **Verification** Check CTA destinations as routes land, menu keyboard, contact validation, content escaping and forbidden writes.
- **Git milestone** `publish the RiskLife home and featured content controls`

## P09 — Request creation and maintenance

- **Requirements** R17 R18
- **Objective and scope** Capture recipient, place, time and reason. Add pending-only edit and confirmed soft cancellation.
- **Dependencies** P07
- **Expected files or modules** dashboard/create-donation-request, dashboard/requests/[id]/edit, C/components/request-form, S/modules/requests
- **Acceptance** Derived requester and pending state. Only authorized pending records change.
- **Verification** Field and timezone tests, blocked actor, forged requester, stale versions, dismissed and confirmed cancellation, terminal-state history.
- **Git milestone** `manage pending blood requests with ownership checks`

P09 implementation status: request create/list/detail/my/history/edit/soft-cancel/soft-delete/claim/status and staff queue are implemented for the P09 scope. Active admins may create; volunteers may not.

## P10 — Discovery and donation lifecycle

- **Requirements** R19 R20 R21 R22
- **Objective and scope** Deliver pending feed, private details, donation confirmation and authorized resolution.
- **Dependencies** P09
- **Expected files or modules** C/app/donation-requests/[id], C/app/dashboard/my-donation-requests, S/modules/requests
- **Acceptance** Confirm the verified identity before assignment. Donors may confirm without a saved mobile number; the server stores null or the normalized profile phone in the atomic claim. One claim wins. Only participants and admins may read private contacts. Preserve existing resolution rules.
- **Verification** Use requests.test.mjs and requests.live.mjs for concurrent claims, permissions, privacy and lifecycle. Use donation-requests.browser.mjs for guest login links and conflicts, and p09-authenticated.live.mjs for real dialog cancellation, confirmation, dashboard access and unrelated-user denial.
- **Git milestone** `implement donor confirmation and mutual contact access`

## P11 — Donor workspace

- **Requirements** R23 R24 R25 R26
- **Objective and scope** Separate created and assigned totals, show six recent events and reuse request controls in recent and full history.
- **Dependencies** P10
- **Expected files or modules** C/app/dashboard, C/components/dashboard-analytics, C/components/donation-request-summary, S/modules/dashboard and S/modules/requests
- **Acceptance** Personal rows only, latest three created requests when present, four status filters and accessible paging. Keep participant contact details behind the authorized P10 detail link.
- **Verification** Test zero, one, four and multiple pages, stable order, hidden contact data and cross-account isolation.
- **Git milestone** `build donor dashboard and donation activity history`

## P12 — Public donor directory

- **Requirements** R27
- **Objective and scope** Add explicit three-filter search and limited public responses.
- **Dependencies** P07 P08
- **Expected files or modules** C/app/(public)/search, S/modules/users
- **Acceptance** No initial donor fetch, exact matches after submit and useful no-results state.
- **Verification** Invalid pair, blocked donor, missing filter, projection, search reset and home CTA.
- **Git milestone** `find active donors by group and location`

## P13 — Admin and account controls

- **Requirements** R28 R29 R30 R31
- **Objective and scope** Document first admin operation and implement filtered accounts, role changes among all three roles and blocking.
- **Dependencies** P07
- **Expected files or modules** dashboard/all-users, S/modules/users, operator runbook
- **Acceptance** Only another admin can make permitted changes. Sessions become unusable upon block.
- **Verification** Test bootstrap in isolated DB, all six role transitions, invalid/current-role and self-target rejection, concurrent last-admin demotion/blocking and unblock.
- **Git milestone** `control account roles and status from the admin dashboard`

## P14 — Staff request management

- **Requirements** R32 R33
- **Objective and scope** Reuse the queue for all owners with separate staff controls and authorization.
- **Dependencies** P11 P13
- **Expected files or modules** dashboard/all-blood-donation-request, C/components/request-table, S/modules/requests
- **Acceptance** Admin manages eligible requests across owners. Volunteer can only read/filter and resolve.
- **Verification** Direct volunteer mutation denials, admin edits, all status filters, paging and resolution conflicts.
- **Git milestone** `enforce distinct admin and volunteer queue permissions`

## P15 — Hosted funding initiation

- **Requirements** R34
- **Objective and scope** Define funding storage, collect amount and mandatory payer data, initiate hosted sandbox checkout.
- **Dependencies** P06
- **Expected files or modules** C/app/(private)/funding, S/modules/funding, S/config/env.ts
- **Acceptance** One attempt per payer retry key, no credit at initiation. Keep checkout unreleased until P16.
- **Verification** Sandbox session, invalid amounts, retry key conflict, timeout and redirect host validation.
- **Git milestone** `initiate idempotent SSLCommerz sandbox checkout`

## P16 — Settlement and ledger

- **Requirements** R35 R36
- **Objective and scope** Handle IPN and returns, validation, reconciliation, member ledger and payer-only receipt.
- **Dependencies** P15
- **Expected files or modules** S/modules/funding, C/app/(private)/funding/result, C/components/funding-table
- **Acceptance** Only matching verified payments count. One paid row per transaction.
- **Verification** Sandbox end-to-end, tampered and duplicate events, reversed delivery, risk hold, cancellation, amount mismatch, unauthorized receipt.
- **Git milestone** `verify SSLCommerz payments and show confirmed funding`

## P17 — Staff metrics

- **Requirements** R37 R38
- **Objective and scope** Build shared staff welcome, three summary cards and request-status graph.
- **Progress note** Implemented and verified P17 using the existing role-scoped `GET /api/dashboard/metrics`: a shared Admin/Volunteer welcome, exactly three staff cards, all four request-status counts with text alternative, and the preserved 30-day activity chart. Verified BDT totals use the configured ledger environment; missing configuration is explicitly unavailable, not Sandbox or zero. Mocked unit and isolated production-browser coverage passed; no shared database or live gateway was used.
- **Dependencies** P14 P16
- **Expected files or modules** dashboard/page.tsx, C/components/staff-summary, S/modules/dashboard
- **Acceptance** Admin and volunteer totals match independent records. Zero values render correctly.
- **Verification** Mocked dashboard/funding tests cover role scope, Sandbox/Production selection, unavailable versus configured zero, verified BDT filtering and non-BDT exclusion. Isolated Chromium checks both staff roles, summary values, status counts, empty/activity states and responsive bounds. No live database or provider test was run.
- **Git milestone** `report verified funding and donation activity to staff`

## P18 — Donation education

- **Requirements** R39
- **Objective and scope** Add accessible educational chat, server-only Gemini client and usage restrictions.
- **Progress note** Implemented as Original P17. The public homepage chat uses stateless Express `POST /api/chat`, the official Gemini Interactions API SDK and a fixed professional referral. See the Original P17 record in `AGENTS.md` for exact verification and remaining production constraints.
- **Dependencies** P08
- **Expected files or modules** C/components/donation-chat, S/modules/chat
- **Acceptance** Plain guidance covers all four topics and includes a fixed professional referral.
- **Verification** Mock API, test unsafe prompts, personal data, timeouts, keyboard access, quotas and approved staging smoke test. Automated checks must not call a live provider.
- **Git milestone** `provide bounded donation education through Gemini`

## P19 — Optional enhancements

- **Requirements** R40 R41 R42
- **Objective and scope** If core passes, add motion, printable search and admin trends. Record each deferral independently.
- **Progress note** Local P19 security, CSP/header, regression, responsive, synthetic profiling and route-bundle checks are recorded in `AGENTS.md`. The chatbot's required education/privacy notices and the idle Next.js development indicator are corrected and locally verified. Optional R40–R42 remain deferred. P19 is still **partial** until the deployed ingress/HSTS and proxy topology, multi-replica limits, deployed authorization, production load and cache-aware transfer behavior are verified.
- **Dependencies** P12 P17 P18
- **Expected files or modules** C/components, C/app/(public)/search, dashboard/page.tsx, S/modules/dashboard
- **Acceptance** Each chosen enhancement is independently usable and safe. Core works without all three.
- **Verification** Reduced motion, print preview and data scope, period boundaries, empty buckets and volunteer denial.
- **Git milestone** `enhance discovery and reporting with accessible optional tools`

## P20 — Production and handoff

- **Requirements** R43 R44 R45
- **Objective and scope** Verify real deployments, audit repository and package documentation, assemble private submission.
- **Preparation note** The provider-neutral [production deployment guide](production-deployment-guide.md) records environment, architecture, security, database, CI, monitoring, rollback and launch checks. Repository-local production URL validation, standard error pages and CI workflow are prepared. Actual hosting, TLS/HSTS, proxy topology, production credentials, data, monitoring and deployment execution remain pending and must not be inferred.
- **Dependencies** P19 decision and all required work
- **Expected files or modules** README.md, deployment settings, release checklist
- **Acceptance** Live routes and authentication survive reload. Evidence and submission fields meet the confirmed rubric.
- **Verification** Run release checks below, capture production evidence and commit counts.
- **Git milestone** `verify deployment and prepare RiskLife submission`

## Delivery checks

- Before feature work confirm the grading rules for monorepo URLs and path-specific history. Track `git log --oneline -- client/` and `git log --oneline -- server/` after each phase. Aim for at least 20 substantive client commits and 12 server commits independently of setup. Separate coherent UI, behavior and test increments, for example signup and upload, shell and session restoration, and request forms and history controls. Avoid padding, history rewriting or squashing away required evidence.
- P19 motion is low effort with CSS or Motion if needed. Honor reduced motion. Browser print styles can offer Save as PDF for displayed public results with filters and page noted. Configurable admin time-series reporting remains separate from the P09.5 30-day dashboard activity chart; gate it on validated request dates, index plans and an accessible tabular alternative. Defer any enhancement that threatens core verification. Keep the P17 graph regardless.
- P20 deploy the client and long-running Express service on compatible HTTPS hosts. Configure runtime secrets, origins, Atlas network rules and gateway return/IPN addresses. Test production landing and every route via direct URL and refresh on phone, tablet and desktop. Check valid private sessions never bounce to login, anonymous redirects, preflight, 401/403, intended 404s, no unexpected 404/504, health, checkout reconciliation and safe chat failure. Review sanitized logs and retain the previous working release for rollback.
- Confirm the README has project name, purpose, live frontend URL, delivered features, installed npm packages and reproducible setup. Submit the working frontend link, separate client and server directory links at the reviewed revision if accepted, and evaluator admin email and password through the private grading channel only. Use a dedicated temporary account, rotate after grading. If separate repositories are mandatory, obtain evaluator guidance before changing delivery. Preserve the approved monorepo.
