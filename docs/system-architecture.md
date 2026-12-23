# RiskLife system architecture

## Baseline and boundaries

Node 24 runs npm workspaces `client` and `server` with one lockfile. The Next.js frontend runs independently on 3000. Express defaults to 4000. P03 implements configuration, MongoDB connectivity and probes. P04 adds identity, token issuance and guards. P05 and P06 add registration, login, logout and the protected dashboard shell. P07 adds member profile editing. P08 adds the public homepage and a read-only request feed. P12 adds explicit public search of active donors. P13 adds admin-only account management and controlled first-admin bootstrap.

`server/src/server.ts` validates settings, creates one native MongoClient and awaits a shared connection promise and initial ping before listening. The database module in `server/src/db/database.ts` exposes `getDb()` after initialization. Selection and connection timeouts are five seconds each. Pings use a three-second timeout. Startup failure closes the client and exits unsuccessfully. During service, `GET /api/health` tests Express and `GET /api/ready` pings the pool on each request. SIGINT and SIGTERM stop admission, allow five seconds for HTTP requests to drain and close the pool once. Collection and index creation and conflict tests belong with the modules that introduce them.


```mermaid
flowchart LR
  U[Browser] --> N[Next.js App Router]
  U -->|session cookie| B[Better Auth on Express]
  U -->|public reads or bearer| E[Express modules]
  B -->|MongoDB adapter| M[(Atlas)]
  E -->|native driver| M
  E --> I[ImgBB]
  E --> O[Google Gemini Developer API]
  E -->|initiate and validate| S[SSLCommerz]
  S -->|IPN and return POST| E
  U -->|hosted checkout| S
```

## Route map

Under `client/src/app`, route groups do not change URLs. Keep the root layout for global theme, session provider and accessible toast region. Render public data in server components where feasible. Keep private pages behind a client session boundary and fetch their data only after authentication. Never embed private data in static output.

| Group | URL | Access and behavior |
|---|---|---|
| `(public)` | `/`, `/search`, `/donation-requests` | Shared navigation, footer, contact section on home. Search starts empty. |
| `(auth)` | `/login`, `/register` | Public, cross-linked. Active members return to their dashboard. |
| `(private)` | `/donation-requests/[id]` | Sign-in required. Pending detail for members, subsequent access scoped to participants or staff. |
| `funding` | `/funding` | Server-guarded dashboard shell for all active roles. Donors/volunteers read their own receipts; admins can read any authorized receipt in the active environment. Return states share this page. |
| `(private)/dashboard` | `/dashboard`, `/dashboard/profile` | Sidebar layout, role-specific home, shared profile. |
| Same dashboard | `/dashboard/my-donation-requests`, `/dashboard/create-donation-request`, `/dashboard/requests/[id]/edit` | Donor history and create/edit/cancel pending records owned by the donor. Admin may manage eligible pending requests. |
| Same dashboard | `/dashboard/all-blood-donation-request` | Admin and volunteer queue with different controls. |
| Same dashboard | `/dashboard/all-users`, `/dashboard/content` | Admin only. |

Put reusable primitives in `client/src/components/ui`, common forms, request rows and dialogs in `components`, domain-specific controls near their routes. Use `@/` imports. One typed fetch helper in `src/lib/api.ts` owns URL composition, bearer injection, aborts, no-store private reads and mapping safe error codes to fields. Prefer local form state, URL filters and page numbers, and one session provider. Invalidate affected lists and metrics after mutations. Never cache one account's results across logout.

Mount one accessible `Toaster` in the root layout and use the shared `toast` API for event-driven success, error, warning, info and long-running loading feedback. Stable operation IDs replace duplicate notices and let loading notices resolve in place. Keep field validation inline, background reads in their existing loading/error states, and use a one-time session-scoped notice only when a successful authentication flow must perform a full-page navigation. Show checkout errors through the existing toast. Return feedback uses the authenticated receipt for payment confirmation.

Use labelled native constraints plus TypeScript field checks, repeat all checks in Express. Preserve valid values on failure, focus the first error and disable duplicate submission. Use MongoDB-backed master-data endpoints, not frontend location arrays. Filter area options by district and reset dependent selection on district/type change. Keep 64 districts and 495 upazilas distinct from the 12 city corporations; do not model metropolitan areas as fake upazilas. Accept only A+, A-, B+, B-, AB+, AB-, O+, O-. No third workspace.

## Authentication and reload

```mermaid
sequenceDiagram
  participant C as Browser
  participant N as Next.js auth handler
  participant B as Better Auth on Express
  participant A as Express private API
  participant M as Atlas
  C->>N: Sign in
  N->>B: Forward request and origin
  B->>M: Verify account and create session
  B-->>N: HttpOnly session cookie
  N-->>C: Set cookie
  C->>N: Get session and request token
  N->>B: Forward cookie
  B-->>N: Signed JWT
  N-->>C: Short-lived bearer
  C->>A: GET /api/auth/me with bearer
  A->>B: Resolve public signing key via fixed JWKS
  A->>M: Validate session and read current user
  A-->>C: Safe identity or rejection
```

P04 keeps the only Better Auth instance on Express to reuse the existing MongoClient. The [Next.js handler](https://www.better-auth.com/docs/integrations/next) wraps a same-origin forwarding function at `client/src/app/api/auth/[...all]/route.ts`. It preserves cookies and the browser origin, disallows redirects and uses the configured API base. Both processes must reach the canonical API host. No auth secret or database configuration enters Next.js.

Next applies `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy` to all routes. Its Proxy generates a per-request nonce for document CSP and forwards that policy to Next.js so framework scripts carry the nonce. The production policy limits connections to the configured API origin, blocks objects/frames, and allows only the reviewed remote avatar host. Inline style attributes remain permitted for Recharts' calculated layout; inline script/style elements require a nonce. Since nonce CSP requires dynamic rendering, HTML is not statically prerendered or CDN-cacheable by default; measure hosting impact and use only a hosting strategy that preserves the per-request nonce. Express applies a separate restrictive CSP and the same standard headers to API responses. Neither application sets HSTS without a confirmed HTTPS edge; configure it at that ingress.

Use `authClient.signIn.email`, `getSession`, `token` and `signOut` from `client/src/lib/auth-client.ts`. The useAuth hook distinguishes loading, anonymous, authenticated, restricted and error states. These guide presentation only. The getCurrentUser utility obtains a token for each read, shares concurrent acquisition and sends only the bearer to Express. No token is persisted. See [verification rules](security-plan.md).

P06 uses the existing React client for email sign-in. The browser verifies the resulting session with a fresh bearer and /auth/me before navigation. The dashboard layout and page each call requireDashboardUser. React cache shares their check for one server request. Next reads the incoming session cookie, requests a token from Express and checks /auth/me without caching. Only a verified active actor reaches the shell. Future pages must guard their own reads because layouts can persist during navigation.

The proxy passes the current dashboard path and query to the server guard. Only explicitly allowed local dashboard routes, including `/dashboard/all-users`, are accepted as return destinations. Extend the allowlist with each new dashboard route. Anonymous, expired and blocked sessions go to login with appropriate feedback. Active members visiting login or registration return to the dashboard. Password reset is unavailable. One navigation list filters by verified role. The shell shows the hosted avatar with an initials fallback and a mobile dialog.

Express starts with `TRUST_PROXY_HOPS=0`, which ignores `X-Forwarded-For`. An operator may set the exact verified ingress hop count; the API must not be directly reachable around a trusted proxy. Rate limits and the Gemini daily ceiling use atomic MongoDB shared-state counters, so instances connected to the same database share their counts. Storage errors fail closed. Production TLS/header configuration, including HSTS, must be checked at the actual hosting edge.

The dashboard home uses the read-only, no-store `GET /api/dashboard/metrics` endpoint after verifying the current bearer. Donors see their own request totals, assigned-donation counts and 30 Bangladesh-calendar-day activity; admin and volunteer views share a welcome and three summary cards for active donors, total requests and verified BDT funding. The four request status counts remain visible in a text summary alongside responsive status bar/pie charts; a daily line chart retains the 30-day activity view and explicit empty state. Funding uses the configured Sandbox or Production environment and authoritative verified BDT ledger. If funding is not configured, the API returns an explicit unavailable state, never a Sandbox default or misleading zero. Dashboard and public request routes use dimension-matched skeletons, and recent dashboard rows reuse the request summary UI. No dashboard collection or database schema is introduced.

The visible dashboard rechecks identity every minute and on tab visibility changes. A changed account, changed role or failed check triggers server revalidation. Logout uses Better Auth and a full-page replacement to discard client state. BroadcastChannel signals other dashboard tabs. Restoring a cached page triggers a reload.

P13 guards `/dashboard/all-users` at the server page boundary and exposes a paged, no-store account list and role/status mutations under `/api/users`. The list includes the active-admin count so the UI can hide last-admin actions. Express rechecks the active admin inside transaction-serialized mutations. Any distinct role transition is supported for an active target, except changes that would demote or block the last active admin; self-targeting remains forbidden. Blocking removes all target sessions in the same transaction, so the existing live-session guard rejects prior tokens; unblocking requires a new sign-in. The responsive UI uses status-filter buttons, colored role/status badges, and confirmed direct row actions.

P07 extends the verified /auth/me projection for profile reads. The editor gets a fresh short-lived bearer for each save and reuses it for an optional /uploads/avatar request and PATCH /users/me through same-origin Next handlers. A successful save refreshes the server-rendered page and shell. The editor keeps temporary drafts only.

## Public homepage (P08)

Next renders shared public navigation from getIdentity on the homepage, request list and detail pages. Active members see an avatar disclosure with dashboard, profile and logout; guests see login and registration. The illustrated hero links to the requests section and registration or the member profile. P08.5 blood group buttons filter only the current public feed. Featured cards show public recipient/request fields and link using the feed's opaque request ID; no nested interactive controls are used. The browser requests the public feed without credentials, renders Bangladesh local time and distinguishes loading, empty, error with retry and populated cards.

P12 adds a public `/search` directory and homepage CTA. It loads the shared MongoDB-backed master data but does not request donors until the visitor submits all three filters: blood group, district and a dependent upazila. The public `GET /api/donors` route revalidates active master records and queries only active donor accounts. Its paged projection exposes name, nullable image, canonical blood group and area codes only. No account IDs, role/status, email, phone or auth fields are returned. Changing a filter clears stale results and never triggers a search.

The root layout mounts one accessible floating donation-education chat across public, authentication and dashboard routes. Its in-memory conversation survives client-side navigation but is not written to local storage or a database. The panel keeps only the clinician notice, conversation, question field, character count, send action and privacy notice; suggested-question buttons are intentionally omitted. Assistant responses are formatted with a small Markdown subset for emphasis, lists, paragraphs and line breaks using React text/elements only, never raw HTML. A reduced-motion-aware three-dot typing status appears during the existing request and is replaced by the response or error state. The conversation area retains enough height for the latest question and answer on supported compact layouts, follows new messages while the reader is near the bottom, and preserves the reader's position in older history. The widget calls public `POST /api/chat` through the configured API origin; no identity or database access is required. Express uses the official `@google/genai` SDK and Gemini Interactions API with a fixed model/instruction set, `store: false`, no tools or persisted history, and applies local safety responses, personal-contact redaction, request limits and a safe unavailable state. The model defaults to `gemini-3.5-flash-lite` and can be overridden with server-only `GEMINI_MODEL`. The clinician notice is fixed client/server copy, not model-generated advice. `GEMINI_API_KEY` stays in the server environment and is not required for API startup.

P09 adds `/donation-requests`, `/donation-requests/[id]`, `/dashboard/create-donation-request`, `/dashboard/my-donation-requests`, `/dashboard/requests/[id]/edit` and the staff queue under `/dashboard/all-blood-donation-request`. Donation requests require a validated Bangladesh contact number, but contact information is returned only to authorized private views and never to public list/featured responses. The request selector supports upazila and city-corporation locations independently. Public list and detail pages provide a visible Back to Home link with safe same-origin history behavior and `/` fallback. The original roadmap’s admin content controls remain planned separately.

Request dates and times are entered as Bangladesh local calendar values. The client converts them to an ISO UTC instant with the `Asia/Dhaka` timezone and sends that value with the local input; Express independently converts and checks the pair before persisting `neededAt` as a BSON date. Legacy clients may omit the instant and use the same server conversion. No fixed-offset arithmetic or historical timestamp migration is used. Shared displays format request schedules and activity events in `Asia/Dhaka` with a 12-hour clock, independent of the browser timezone.

## Express organization

Keep `server/src/server.ts` responsible for validated config, database readiness, listener and shutdown. Keep `app.ts` importable without starting network services. Pass the shared database and auth handler into app construction when needed. Under `src/modules/` add users, requests, funding, content, dashboard and chat only as each phase needs them. Routes attach guards and validators. Controllers translate HTTP. Services enforce policy and coordinate providers. Repository functions own native queries and projections. Skip pass-through layers and avoid generic base classes. Keep auth configuration under `src/auth/`.

Order exact-origin CORS and preflight, request IDs and limits, Better Auth handler, narrowly scoped form/multipart parsers, bounded JSON, module routers, JSON 404 and the existing final error handler. Validate params, query and body before use. Keep health independent of private data. See [API contracts](api-specification.md), [storage](database-design.md) and [configuration](environment-variables.md).

## Decisions where specifications overlap

- Use active donor as the sole registration default. Bootstrap the first admin through a controlled database operation. Detailed volunteer restrictions override the broad role overview. Volunteers retain ordinary profile, funding, education and read access.
- An active donor or admin can volunteer personally on another person's pending request. An admin cannot invent an assignment. Volunteers can view and filter requests and resolve an in-progress assignment. They cannot claim, create, edit or delete requests, even after promotion from donor.
- The donor home requires requester controls and the approved flow grants the assigned donor completion rights. Allow either participant plus authorized staff to resolve an assigned request. Preserve participant resolution rights after promotion via details. Restrict volunteer actions to status changes. Show controls only for valid actions.
- Permit owner and admin edits on pending records only to preserve confirmed arrangements. Owners or admins may cancel pending requests; admin can cancel in-progress requests. Preserve the existing assigned donor, requester, admin and volunteer permissions for in-progress resolution. Cancellation is terminal, keeps the full request and status history, and never invokes physical deletion. Public feeds remain pending-only; owner history includes canceled rows.
- Use a single admin-editable home feature for the general content obligation. No blog workflow is specified. Contact prepares an email through the visitor's email app with a visible fallback address and phone. Never claim delivery. Confirm real public contacts and whether a hosted inbox is expected.
- Use SSLCommerz exclusively. Share contributor name, amount and date with signed-in members as required. Keep payment receipts private. Dashboard counts mean all donor-role users, all nondeleted requests and verified BDT only. Mandatory status visualization is separate from optional time-series charts.

```mermaid
stateDiagram-v2
  [*] --> pending: create
  pending --> inprogress: atomic personal confirmation
  pending --> canceled: owner or admin cancellation
  inprogress --> done: authorized completion
  inprogress --> canceled: existing authorized cancellation
  done --> [*]
  canceled --> [*]
```

Only the four arrows between named states are updates. Canceled and done are terminal; no reopening, reassignment or arbitrary status patch. Reject stale actions with 409. See [write conditions](database-design.md).

## Master data and visual direction

MongoDB supplies 8 blood groups, 64 districts, 495 upazilas and 12 separately modeled city corporations through the read-only master router. The seed uses the existing database manager separately from startup. Server validation goes directly to indexed records. The client shares one in-flight GET /master-data across consumers, uses the HTTP cache for five minutes and reloads on retry. District and location-type selections filter the loaded children locally and clear stale child selections. Disable submission when options are unavailable. Profile and registration use district/upazila codes; request create/edit also supports city corporations without inventing upazilas. The homepage uses server-verified navigation and client-side filtering of public results only.

Use one visual language across public, auth and dashboard routes without repeating the same artwork everywhere. The homepage may use the locally stored AI-generated illustrative donor portrait as a single editorial hero; it is illustrative and does not represent a real member or testimonial. Login retains the approved 3D donation illustration, registration uses original inline vector artwork, and donor/admin/volunteer dashboards use distinct, role-appropriate vector scenes. Keep image dimensions explicit, maintain their intrinsic aspect ratio, and use CSS-only ambient movement with reduced-motion support. Visual variants do not change navigation, authentication, metrics or permissions.

- Ivory #FCF8F1, ink #281C22, muted #63575B, primary #B3183E, wine #401426 and blush #FFDBD8. Use white surfaces, fine borders, 24 px card corners, 12 px inputs and soft shadows. Preserve semantic status labels.
- Georgia display and italic emphasis, system sans with Bengali fallback for forms and body. Use a 4 px spacing scale, 16/24 px gutters, pill actions and at least 44 px primary touch targets. Provide visible focus, keyboard selection and reduced motion. Reserve strong wine surfaces for the filter band, CTA, sidebar and profile header.
- Persistent labels, inline hints, explicit read-only fields and keyboard-friendly selectors. Confirm destructive actions in a focus-trapped dialog with focus restoration. Captioned tables with scoped headers, status badges, direct row actions and labelled paging. Stack rows as labelled cards on narrow screens.
- Mobile first. At 640 px introduce two-column forms, 768 px tablet grids, 1024 px persistent sidebar and three-column summaries, 1280 px wider gutters. Full-width dashboard with collapsible drawer on small screens, no marketing navbar. Check 360, 768 and 1440 px plus zoom and keyboard.
- Match skeletons to final card/table dimensions. Distinguish initial search, no results, unavailable service and no permission. Provide reset, retry or relevant next action. Use nonblocking live-region toasts for confirmations, persistent errors for recovery, text alternatives for charts, landmarks, skip link, 44 px targets, visible focus, reduced motion and WCAG AA contrast checks.

### P15 hosted checkout boundary

The member menu and dashboard link to `/funding`. Express reserves a pending attempt using the current actor before sending form data to the [SSLCommerz v4 hosted endpoint](https://developer.sslcommerz.com/doc/v4/). It stores the session identifier privately before returning an HTTPS checkout URL for the selected environment. Browser returns lead back to the guarded page and refresh owner history. A return URL cannot authorize a state change. Use sandbox until end-to-end verification passes.

#### Funding form and history

Support RiskLife uses one compact form with a profile-prefilled, editable per-attempt receipt name, authenticated read-only email, editable profile phone, four quick BDT amounts or a custom amount, a wine checkout summary and a separate history with mobile transaction cards. Missing phone or name can be entered; a missing email is explained without asking for a second email. Validation stays inline. A global toast reports actionable API errors. Return notices distinguish browser outcomes from verified receipts. History badges read the authenticated API. The server always derives payer ID and email from the live actor; changing the receipt name does not change account identity.

The form creates an idempotency UUID in memory when submitted and reuses it only for a same-page retry of the same payload. It never stores attempt keys, payload digests, contact data, checkout URLs or credentials in browser storage. The server's unique payer/key index and normalized request fingerprint remain authoritative against duplicate POSTs; only the reservation winner contacts SSLCommerz. A reload does not restore or resume checkout. Pending rows offer Pay again and Check status; after an explicit confirmation that the original could still complete, the owner-only retry endpoint first reconciles the parent and starts a linked child only while the original and current record are pending. It derives amount/name from the parent and email from the live actor, and accepts only the phone. A ready child links via retryOf/retriedBy without replacing or canceling its parent. Rejected children can be retried with a new server-generated sequence key; ambiguous initiation does not trigger another provider request. Owner history hides retried parents only while pending/canceled/failed, and Admin payment follow-up retains all retry-linked states for duplicate-payment review. Each independently verified record counts once. The form pre-fills but permits editing the receipt name; payer identity and email remain server-derived. It omits address, city and postcode rather than inventing them. SSLCommerz's example payload is not by itself proof that every example field is mandatory; confirm the current merchant contract before changing the form.

The 15-minute checkout URL replay limit does not prove gateway cancellation; expired URLs are not reopened. Timeout, transport errors, malformed or contradictory responses and incomplete legacy records remain pending and require status checks or manual review. A gateway FAILED response or upstream authentication rejection without session evidence closes only checkout initialization; the payment record stays pending, and a new explicit submission uses a new idempotency key and transaction reference. Persist only an allowlisted failure category, HTTP status when available and attempt timestamp; never retain raw reasons or payloads. Return parameters never determine payment state.

### P16 payment flow

IPN and browser POSTs enter the same Express reconciliation service before the JWT guard. It reads existing reservations only. Owner Check payment and admin Recheck call that same service for both pending and unresolved review rows. For an existing payment record it queries the official `merchantTransIDvalidationAPI.php` by sessionkey first, then falls back to tran_id when that lookup fails or has no usable record. Both searches use the selected sandbox/live merchant credentials, `format=json`, checked HTTP status/content type/JSON/`APIConnect`, and bounded five-second connection and response waits. Accept one direct transaction or a counted envelope with exactly one record. Both require the same identity, amount, currency, environment and merchant checks. A direct BDT response with a primary amount may have empty conversion fields. Ignore only empty strings there and validate every populated amount and currency. A direct FAILED response without a usable bank or validation reference can precede checkout and remains pending for another check. Log `gateway_transaction_matched` only after those checks, not when a local funding row is found. A matching VALID/VALIDATED result is independently checked with the [Order Validation API](https://developer.sslcommerz.com/doc/v4/#order-validation-api) before any credit. Errors are categorized (including timeout, DNS, TLS, HTTP, malformed response, APIConnect and credential/configuration failures); diagnostics store only safe categories, HTTP status and check time. Never log or return the sensitive query URL, session key, password, raw gateway payload or billing details. [Atomic state rules](database-design.md#p16-funding-ledger) protect overlapping deliveries.

Success, failure and cancellation return URLs are not proof of their labels. Success and fail returns may invoke the shared server reconciliation; a cancel browser return only redirects and never changes a payment state. Submitted callback status and redirect outcome never directly change payment state. Only matching IPN, owner/admin reconciliation evidence can mark a record paid, canceled or failed. In particular, a parent remains pending and eligible for a late IPN after a retry starts. Ambiguous, empty, malformed or contradictory results move an unpaid attempt to review, which remains recheckable by its owner and the admin queue. A matching PENDING/UNATTEMPTED result may return review to pending. Network/API failures remain unpaid with retry diagnostics. The return page describes reported outcomes as unconfirmed until the stored receipt shows a verified result.

The return page reads the owner's receipt immediately and polls pending results after 2, 4 and 8 seconds. Review results stop automatic polling but retain an explicit Check payment action in the owner's history and the admin queue. Concurrent funding API reads share one in-flight Better Auth token request; later polling checks still obtain fresh tokens. Terminal results stop polling, refresh history and the member ledger, and use one global toast per outcome. Donors and volunteers can retrieve only their own receipts. An active admin can retrieve authorized receipts in the active environment and separately request a gateway recheck through the unresolved queue. In the shared directory, only the admin projection includes transaction IDs; non-admin projections remain name/amount/date/verified only. No automated batch reconciliation, settlement transfers or manual release tools.

### Investigating a pending payment

P16 previously required a paid row before accepting VALIDATED. If validation succeeded but the database write failed, every later attempt could remain pending. [SSLCommerz v4](https://developer.sslcommerz.com/doc/v4/#order-validation-api) describes VALIDATED as a successful transaction validated previously. P16.1 requires independent matching query evidence before recovering a pending record.

1. With authorized access, locate the exact RiskLife transaction reference in owner history or the admin unresolved queue. Record the environment, database state, creation time and gross BDT amount in poisha. Check that the deployment still uses the original store. Never copy credentials or payment payloads into tickets.
2. In the corresponding merchant panel check the exact reference, status, payment time, currency and gross amount. Check public HTTPS IPN delivery to /api/funding/ipn, proxy status and the configured return paths. Correlate server events by time and transaction suffix. A missing log alone cannot prove non-delivery.
3. Use Check payment as the owner or Recheck as an admin; both can recheck pending and review rows and may write a result. No new checkout is needed. The server queries by the saved sessionkey, then falls back to the same merchant transaction query by tran_id if the session lookup fails or returns no usable result. `APIConnect: DONE` and HTTP 200 alone are not transaction evidence. Require one matching direct record or a count of one and one matching element. Never infer a payment from a missing result. Compare the stored environment, merchant binding when present, exact tran_id/sessionkey when returned, BDT amount and currency, gateway status and risk. VALIDATED requires corroborating query data, validation ID and matching bank reference, plus the existing low-risk policy. No screenshot, redirect, report or manual status can authorize credit.
4. Record the resulting state and safe diagnostic category. A confirmed FAILED or CANCELLED/CANCELED response closes the attempt accordingly; PENDING stays pending; ambiguous, missing or contradictory evidence remains unpaid in review. For a still-pending owner record, the explicit Pay again flow performs a fresh reconciliation before creating a child and warns that the parent could still complete. Do not retry review/risk-hold, terminal, unresolved gateway, missing, conflicting or multiple-result records; wait for service recovery or escalate to the merchant. Credential/configuration errors need operator attention. Never release holds, edit the database or increment totals manually.
5. Reload the owner receipt. Confirm one verified contributor entry and the same environment’s dashboard sum using the paid filter. Verify existing indexes and logs if a validation succeeded without a write. Compare totals over a controlled interval accounting for other contributions. The ledger is member-only.
