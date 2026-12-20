# RiskLife system architecture

## Baseline and boundaries

Node 24 runs npm workspaces `client` and `server` with one lockfile. The Next.js development preview runs independently on 3000. Express defaults to 4000. P03 implements configuration, MongoDB connectivity and probes. Authentication and business modules below remain planned.

`server/src/server.ts` validates settings, creates one native MongoClient and awaits a shared connection promise and initial ping before listening. The database module in `server/src/db/database.ts` exposes `getDb()` after initialization. Selection and connection timeouts are five seconds each. Pings use a three-second timeout. Startup failure closes the client and exits unsuccessfully. During service, `GET /api/health` tests Express and `GET /api/ready` pings the pool on each request. SIGINT and SIGTERM stop admission, allow five seconds for HTTP requests to drain and close the pool once. Collection and index creation and conflict tests belong with the modules that introduce them.


```mermaid
flowchart LR
  U[Browser] --> N[Next.js App Router]
  U -->|session cookie| B[Better Auth on Express]
  U -->|public reads or bearer| E[Express modules]
  B -->|MongoDB adapter| M[(Atlas)]
  E -->|native driver| M
  E --> I[ImgBB]
  E --> O[OpenAI]
  E -->|initiate and validate| S[SSLCommerz]
  S -->|IPN and return POST| E
  U -->|hosted checkout| S
```

## Route map

Under `client/src/app`, route groups do not change URLs. Keep the root layout for global theme, session provider and accessible toast region. Render public data in server components where feasible. Keep private pages behind a client session boundary and fetch their data only after authentication. Never embed private data in static output.

| Group | URL | Access and behavior |
|---|---|---|
| `(public)` | `/`, `/search`, `/donation-requests` | Shared navigation, footer, contact section on home, education chat. Search starts empty. |
| `(auth)` | `/login`, `/register` | Public, cross-linked. Active members return to their dashboard. |
| `(private)` | `/donation-requests/[id]` | Sign-in required. Pending detail for members, subsequent access scoped to participants or staff. |
| `(private)` | `/funding`, `/funding/result` | Members, receipt fetched by owner after the provider return. |
| `(private)/dashboard` | `/dashboard`, `/dashboard/profile` | Sidebar layout, role-specific home, shared profile. |
| Same dashboard | `/dashboard/my-donation-requests`, `/dashboard/create-donation-request`, `/dashboard/requests/[id]/edit` | Donor history with assigned tab, donor or admin create, authorized owner or admin edit. |
| Same dashboard | `/dashboard/all-blood-donation-request` | Admin and volunteer queue with different controls. |
| Same dashboard | `/dashboard/all-users`, `/dashboard/content` | Admin only. |

Put reusable primitives in `client/src/components/ui`, common forms, request rows and dialogs in `components`, domain-specific controls near their routes. Use `@/` imports. One typed fetch helper in `src/lib/api.ts` owns URL composition, bearer injection, aborts, no-store private reads and mapping safe error codes to fields. Prefer local form state, URL filters and page numbers, and one session provider. Invalidate affected lists and metrics after mutations. Never cache one account's results across logout.

Use labelled native constraints plus TypeScript field checks, repeat all checks in Express. Preserve valid values on failure, focus the first error and disable duplicate submission. Use the same reviewed [Bangladesh geocode](https://github.com/nuhil/bangladesh-geocode) revision to generate static district/upazila options for both workspaces, check license and parity, filter by parent and reset on district change. Accept only A+, A-, B+, B-, AB+, AB-, O+, O-. No third workspace.

## Authentication and reload

```mermaid
sequenceDiagram
  participant C as Next browser client
  participant B as Better Auth on Express
  participant A as Express private API
  participant M as Atlas
  C->>B: Sign in with credentials included
  B->>M: Verify account and create session
  B-->>C: HttpOnly session cookie
  C->>B: On load get-session then token using cookie
  B-->>C: Short signed JWT
  C->>A: Authorization Bearer JWT
  A->>B: Resolve cached public keys via fixed JWKS URL
  A->>M: Check session and current user
  A-->>C: Authorized data or safe error
```

Express hosts Better Auth. Derive the auth base from the public API URL plus `/auth`. Use its React client and JWT client plugin. Start in resolving state, wait for session, token and `/me` before showing protected content. Confirmed anonymous visitors go to login with a checked local return path. Show retry on outages, forbidden on wrong role and restricted access with sign-out on block. Refresh once on expiry using a shared in-flight promise, retry safe reads only. Clear memory and cached data on logout, notify other tabs. The cookie is for Better Auth. Business routes require a separately verified bearer. See [security](security-plan.md).

## Express organization

Keep `server/src/server.ts` responsible for validated config, database readiness, listener and shutdown. Keep `app.ts` importable without starting network services. Pass the shared database and auth handler into app construction when needed. Under `src/modules/` add users, requests, funding, content, dashboard and chat only as each phase needs them. Routes attach guards and validators. Controllers translate HTTP. Services enforce policy and coordinate providers. Repository functions own native queries and projections. Skip pass-through layers and avoid generic base classes. Keep auth configuration under `src/auth/`.

Order exact-origin CORS and preflight, request IDs and limits, Better Auth handler, narrowly scoped form/multipart parsers, bounded JSON, module routers, JSON 404 and the existing final error handler. Validate params, query and body before use. Keep health independent of private data. See [API contracts](api-specification.md), [storage](database-design.md) and [configuration](environment-variables.md).

## Decisions where specifications overlap

- Use active donor as the sole registration default. Bootstrap the first admin through a controlled database operation. Detailed volunteer restrictions override the broad role overview. Volunteers retain ordinary profile, funding, education and read access.
- An active donor or admin can volunteer personally on another person's pending request. An admin cannot invent an assignment. Volunteers can view and filter requests and resolve an in-progress assignment. They cannot claim, create, edit or delete requests, even after promotion from donor.
- The donor home requires requester controls and the approved flow grants the assigned donor completion rights. Allow either participant plus authorized staff to resolve an assigned request. Preserve participant resolution rights after promotion via details. Restrict volunteer actions to status changes. Show controls only for valid actions.
- Permit owner and admin edits/deletion on pending records only to preserve confirmed arrangements. If an arrangement falls through, cancel it and create a new request if still needed. Final records remain history. No new status for deletion.
- Use a single admin-editable home feature for the general content obligation. No blog workflow is specified. Contact prepares an email through the visitor's email app with a visible fallback address and phone. Never claim delivery. Confirm real public contacts and whether a hosted inbox is expected.
- Use SSLCommerz exclusively. Share contributor name, amount and date with signed-in members as required. Keep payment receipts private. Dashboard counts mean all donor-role users, all nondeleted requests and verified BDT only. Mandatory status visualization is separate from optional time-series charts.

```mermaid
stateDiagram-v2
  [*] --> pending: create
  pending --> inprogress: atomic personal confirmation
  inprogress --> done: authorized completion
  inprogress --> canceled: authorized cancellation
  done --> [*]
  canceled --> [*]
```

Only the three arrows between named states are updates. No direct pending cancellation, reopening, reassignment or arbitrary status patch. Reject stale actions with 409. See [write conditions](database-design.md).

## Visual and interaction plan

Use the existing droplet beside a compact RiskLife wordmark. Compose the homepage around a bold invitation and a simple illustrated district-to-hospital journey. Request cards pair a strong blood-group label with a calendar-like time block. Carry those same cues into compact dashboard rows. Review visual references such as [UIverse](https://uiverse.io/) for interaction ideas, document independent sketches and check originality against course work.

- Warm paper `#FFFAF8`, white surfaces, ink `#182433`, muted slate `#475569`, primary cranberry `#BE123C`, teal `#0F766E` for completed and dark amber `#92400E` for waiting. Pair labels and icons with color. Maintain consistent logo dimensions and an X icon for the current social link.
- Use system sans with Bengali fallback, 16/24 body, 14/20 metadata, consistent 32–48 page and 24–32 section headings, tabular numbers. Use a 4 px spacing unit, 16/24 gutters, 24 card padding and 48–80 section gaps.
- Shared solid primary, outlined secondary, quiet link and labelled destructive buttons. Clear hover, focus, disabled and saving states. Uniform 12 px card corners, thin borders, consistent grid heights and widths, fixed image ratios with object-fit cover.
- Persistent labels, inline hints, explicit read-only fields and keyboard-friendly selectors. Confirm destructive actions in a focus-trapped dialog with focus restoration. Captioned tables with scoped headers, status text, row menus and labelled paging. Stack rows as labelled cards on narrow screens.
- Mobile first. At 640 px introduce two-column forms, 768 px tablet grids, 1024 px persistent sidebar and three-column summaries, 1280 px wider gutters. Full-width dashboard with collapsible drawer on small screens, no marketing navbar. Check 360, 768 and 1440 px plus zoom and keyboard.
- Match skeletons to final card/table dimensions. Distinguish initial search, no results, unavailable service and no permission. Provide reset, retry or relevant next action. Use nonblocking live-region toasts for confirmations, persistent errors for recovery, text alternatives for charts, landmarks, skip link, 44 px targets, visible focus, reduced motion and WCAG AA contrast checks.
