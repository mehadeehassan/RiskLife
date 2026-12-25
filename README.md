# RiskLife

RiskLife is a blood-donation coordination platform for Bangladesh. It connects donors and people who need blood while keeping private request and account information server-controlled.

## Live Demo

- **Live Website:** https://risk-life.vercel.app
- **Live Server:** https://risk-life-server.vercel.app
- **GitHub Repository:** https://github.com/mehadeehassan/RiskLife

RiskLife is a blood-donation coordination platform built to help people discover donors and coordinate donation requests across Bangladesh. The application includes public donor search, role-based dashboards, donation request management, funding workflows and blood-donation education guidance.

## Key Features
- **Repository:** https://github.com/mehadeehassan/RiskLife
- **Purpose:** public donor discovery, donation request coordination, role-based dashboards, verified funding and donation-education guidance.

## Key Features

- Public and member routes with responsive Next.js App Router UI
- Admin-managed homepage feature content
- Staff donor totals, active-donor totals and configurable request trends
- Print/save-PDF donor search results for public filtered matches
- Active-donor signup, login, sessions and profile management
- Public donor search by blood group, district and upazila
- Donor, admin and volunteer donation-request workflows
- Soft cancellation, soft deletion and versioned request updates
- Admin account role/status management and first-admin bootstrap
- Verified member funding history and SSLCommerz reconciliation
- Server-proxy Gemini donation education chat
- MongoDB-backed rate limiting and accessible toast notifications

## Installed npm packages

**Root:** TypeScript, ESLint, concurrent process runner and workspace tooling.

**Client:** Next.js, React, React DOM, Tailwind CSS, PostCSS, shadcn-style CVA/Radix-compatible UI primitives, Lucide React, Recharts and Framer Motion.

**Server:** Express, CORS, MongoDB native driver, Better Auth, jose, sharp, `express-rate-limit`, `@google/genai`, bcrypt-compatible auth dependencies and TypeScript.

## Public homepage

Run `npm run dev` and visit [RiskLife](http://localhost:3000). The page checks the current session and loads [featured requests](http://localhost:4000/api/donation-requests/featured) independently. An empty list is expected until public requests are published. A connection error offers a retry. The component [design preview](http://localhost:3000/?preview=design) remains development-only.

Use [semantic Tailwind tokens](client/src/app/globals.css) and the [shared controls](client/src/components/ui) for new screens. See the [Bangladesh data notes](server/data/README.md) for provenance and lookups. Run `node --test server/tests/master-data.test.mjs` from the root for the offline reference checks.

## Master data

After configuring Atlas, run `npm run seed:master-data --workspace=server` once per environment. The seed validates 8 blood groups, 64 districts, 495 upazilas and 12 city corporations before writing. Repeat after reviewing a snapshot update. It skips unchanged data, preserves disabled records and never deletes records or changes profiles. Do not run it on every server start. See [seed provenance](server/data/README.md) and [indexes](docs/database-design.md).

For local dashboard fixtures only, run this command from the repository root in zsh. It prompts without echoing the password and keeps it only in the seed process environment. The script refuses any database other than `risklife`, production/Vercel environments and non-local Better Auth origins. It uses Better Auth signup, does not change existing users, and inserts private requests labeled as synthetic test data:

```zsh
read -r -s 'SEED_INITIAL_PASSWORD?Enter fresh initial password (hidden): ' && SEED_INITIAL_PASSWORD="$SEED_INITIAL_PASSWORD" npm run seed:local-development --workspace=server; seed_status=$?; unset SEED_INITIAL_PASSWORD; exit "$seed_status"
```

Do not add the password to `.env`, a command argument or shell history. Re-running skips existing donor accounts and exact marked requests. Private seeded requests are excluded from public request feeds and no alert integrations are called.

The public [master data API](http://localhost:4000/api/master-data) supplies the homepage, registration, profile, request forms and design preview. It returns districts/upazilas and separately modeled city corporations. Request forms can use a city corporation in metropolitan districts without creating fake upazilas. The homepage blood group control filters the six featured results. Existing users retain blood labels and string location codes. Registration and profile updates accept either the canonical label or active blood-group code, then store the canonical label, so no account migration is needed.

With Express running against the same seeded development database, run `node --env-file=server/.env --test server/tests/master-data.live.mjs`. It compares all API rows and district filters with the snapshot and attempts duplicate inserts inside transactions that always abort. Use a development database supporting transactions.

## Implementation plan

Start with the [requirements matrix](docs/requirements-matrix.md) and [20-prompt roadmap](docs/development-roadmap.md). The [architecture](docs/system-architecture.md), [data model](docs/database-design.md), [API](docs/api-specification.md), [security controls](docs/security-plan.md) and [environment settings](docs/environment-variables.md) document implemented decisions and remaining phases.

For a provider-neutral production preparation checklist, environment
reference, CI/release workflow, backup/rollback and post-deployment smoke tests,
see the [production deployment guide](docs/production-deployment-guide.md).
It does not configure or deploy a provider.

## Vercel Services deployment

The repository root contains `vercel.json` for one Vercel project with two
services:

- `client`, rooted at `client/`, using Next.js;
- `server`, rooted at `server/`, using Express and `src/vercel.ts`.

Top-level rewrites route `/api/(.*)` to `server` first and every other path to
`client`. The backend receives the original `/api/...` path. No internal service
binding is required because browser and Next.js server-side code call the public
API URL.

For a first deployment:

1. Push the repository to GitHub without committing secrets.
2. Import the repository into Vercel, set Project Root Directory to `./`, and
   select the `Services` framework preset.
3. Confirm Vercel detects the root `vercel.json` and both `client`/`server`
   services; their individual roots stay `client/` and `server/`.
4. Enable access to Vercel system environment variables.
5. Configure the client service's public API URL through the build command;
   the repository derives production and preview URLs from Vercel system values.
6. Configure server service variables from
   [the environment plan](docs/environment-variables.md).
7. Set `TRUST_PROXY_HOPS=1` for the Vercel server service.
8. Configure MongoDB Atlas network access and the dedicated database user.
9. Set production `CLIENT_ORIGIN` and `BETTER_AUTH_URL` to the final HTTPS
   deployment origin. Preview origins are derived only from `VERCEL_URL`.
10. Configure SSLCommerz Sandbox callbacks first, then Live credentials only
    after authorized verification.
11. Deploy and check `https://<deployment-host>/api/health`; it returns
    `{"status":"ok"}`.

The detailed provider-neutral setup, preview behavior, rollback, monitoring and
post-deployment smoke tests are in
[the production deployment guide](docs/production-deployment-guide.md).

## Quick start

Use Node.js 24 and npm 11 or newer. If you use nvm, run `nvm use` in this directory to select the version in `.nvmrc`.

Run these commands from the repository root.

```sh
npm ci
cp -n server/.env.example server/.env
# Set MONGODB_URI and BETTER_AUTH_SECRET as described below.
npm run seed:master-data --workspace=server
npm run dev
```

Open [the client](http://localhost:3000). Start only the API with `npm run dev:server`. Check both endpoints from another terminal.

```sh
curl -i http://localhost:4000/api/health
curl -i http://localhost:4000/api/ready
```

Liveness returns HTTP 200 and `{"status":"ok"}`. Readiness pings MongoDB and returns HTTP 200 with `{"status":"ready"}` or HTTP 503 with `{"status":"unavailable"}`. If the initial connection or ping fails, the API exits before listening. Check the server settings and Atlas access, then restart. Ctrl+C drains requests and closes the pool.

Run `node --test server/tests/*.test.mjs` for offline configuration, lifecycle and endpoint tests. These use simulated database behavior and require no credentials.

### Donation education chat

The floating education chat is available across public, authentication and dashboard pages. Its conversation stays in memory during client-side route changes and is discarded on a full reload; it is not saved to local storage or a database. It shares general blood-donation preparation, process and aftercare information, is not a medical professional and cannot determine personal eligibility. For provider answers, create a key in [Google AI Studio](https://aistudio.google.com/app/apikey), set `GEMINI_API_KEY` only in the ignored `server/.env`, optionally set `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`), and restart Express. Without the key, the API still starts and returns safe local guidance or an unavailable message with retry instructions. Avoid entering personal or medical details.

The server sends only bounded, contact-redacted questions through the official `@google/genai` SDK and stateless Gemini Interactions API, with fixed education instructions, no tools, `store: false`, a 12-second timeout and a 300-token output limit. It limits clients to five requests per minute and applies a shared MongoDB-backed 500 provider-call daily ceiling. Configure Google AI Studio project spending limits and alerts separately; those remain necessary for a hard external cost boundary. Automated chat tests mock the SDK: run `node --test server/tests/chat.test.mjs`. The Chromium test uses a loopback mock API and must run against an isolated production client build compiled with `NEXT_PUBLIC_API_URL=http://127.0.0.1:43987/api`; run `node --test --test-concurrency=1 client/tests/chat.browser.mjs` from that isolated copy to avoid touching an active `.next` directory.

## Root commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the client and API together with automatic reloads |
| `npm run dev:client` | Start Next.js on port 3000 |
| `npm run dev:server` | Start Express on the configured port |
| `npm run lint` | Run ESLint in both workspaces |
| `npm run typecheck` | Generate Next.js route types and type-check both workspaces |
| `npm run build` | Build the client into `client/.next/` and compile the API into `server/dist/` |

To test the production builds locally, stop the development servers, run `npm run build`, then run each command below in a separate terminal.

```sh
npm run start --workspace ./client
npm run start --workspace ./server
```

## Environment

### MongoDB Atlas for local development

1. Create a development project and cluster in Atlas. Keep production separate.
2. Create a database user with access scoped to `risklife`. Allow the development machine's current public IP in Network Access. For hosting, allow the server's egress addresses. See [Atlas connection prerequisites](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/).
3. Choose Connect → Drivers → Node.js and copy the [driver connection string](https://www.mongodb.com/docs/atlas/driver-connection/) privately. Substitute the database user and percent-encoded password. Keep TLS and the supplied connection options.
4. Set `MONGODB_URI` in the ignored `server/.env`. Insert `/risklife` after the host list and before the query string. No separate database variable is needed. Complete the authentication settings below before starting both apps.

### Authentication setup

Set `BETTER_AUTH_URL=http://localhost:4000` in the server environment. Use a password manager to generate at least 32 random bytes encoded as hex for `BETTER_AUTH_SECRET`. Keep this secret stable across restarts and replicas. It protects session cookies and encrypted signing keys. Leave JWT_SECRET unset.

Grant the Atlas user permission to create the [auth indexes](docs/database-design.md). Run `npm run dev` and check [the same-origin session handler](http://localhost:3000/api/auth/get-session). An anonymous session returns null. Public donor signup is available at [Register](http://localhost:3000/register). The private [identity endpoint](http://localhost:4000/api/auth/me) returns 401 without a valid bearer. See the [auth flow](docs/system-architecture.md) for integration details.

Node loads the server file through the workspace scripts. The default port is 4000 and the allowed client origin is `http://localhost:3000`. The optional `client/.env.local` can be copied from [the client example](client/.env.example). Only the public API base `http://localhost:4000/api` belongs there. Never expose credentials through `NEXT_PUBLIC_`.

See the [environment plan](docs/environment-variables.md) for deployment overrides and later integrations. Keep real environment files out of Git.

### Donor registration and photos

After configuring Atlas and Better Auth, run `npm run dev` and visit `/register`. A photo is optional. To enable it, create an [ImgBB API key](https://api.imgbb.com/), set `IMGBB_API_KEY` in `server/.env` and restart Express. Use JPEG, PNG or WebP up to 2 MiB and 4096 pixels per side. Photos are publicly hosted. An upload may remain on ImgBB if signup fails.

For a failed upload, match the browser’s X-Request-ID with the server log. P08 traced the old generic 502 to a connection timeout before an HTTP response from ImgBB. A 504 with `AVATAR_CONNECT_TIMEOUT` means the API runtime could not connect. Check DNS and outbound TCP 443 to api.imgbb.com from the Express host, then verify TLS and retry with a disposable image. A 503 with `AVATAR_NOT_CONFIGURED` means the server key is missing. Do not put credentials in troubleshooting commands.

Registration signs the donor in and redirects to `/`. Visit [Log in](http://localhost:3000/login) or [Dashboard](http://localhost:3000/dashboard). Signed-in users visiting login or registration go to their dashboard.

Run `node --test client/tests/*.test.mjs server/tests/*.test.mjs` for offline checks. For the browser test, install Chromium once with `npx playwright install chromium`, start both apps with seeded master data, then run `node --test client/tests/registration.browser.mjs`. The browser test intercepts signup and upload requests. For live checks use a dedicated test identity and nonpersonal image in an isolated environment.

### Notifications

A single responsive, screen-reader-accessible toast region is mounted by the root layout. Client operations can use `toast.success`, `toast.error`, `toast.warning`, `toast.info` or `toast.loading` from `client/src/lib/toast-store.ts`; pass a stable `id` to update or deduplicate notices for one operation. Loading notices remain until updated or dismissed. Local field validation and background-fetch states stay inline. Funding actions use the same notices for checkout and reconciliation outcomes, while return-page feedback is based on the authenticated payment receipt. No persistent notification center or backend notification service is specified.

### Dashboard access and tests

The login form supports a browser-session cookie or persistent sign-in via Remember me. Active donors, volunteers and admins share the dashboard shell. Open [Profile](http://localhost:3000/dashboard/profile) to edit your name, photo, blood group and location. Email, role and status are read-only. Replacing a photo does not delete the old public image. Password reset is unavailable. Use Log out in the sidebar to end the session across dashboard tabs.

Admins can review and filter accounts at `/dashboard/all-users`. Eligible changes among donor, volunteer and admin roles, plus block/unblock actions, require confirmation and are revalidated by Express. The last active administrator cannot be demoted or blocked. Blocking removes active sessions immediately; unblocking requires a new sign-in. Follow the [first-admin bootstrap runbook](docs/runbooks/first-admin.md) to promote the first administrator. Never expose an admin-registration endpoint or use a client-supplied role.

Run `node --test client/tests/*.browser.mjs` with both apps running on ports 3000 and 4000, master data seeded and Playwright Chromium installed. Requests for form submission are intercepted. For a live check, run both apps against the same development Atlas database, then run `node --env-file=server/.env --test server/tests/session.live.mjs` from the root. This creates a unique temporary donor, tests login, reload, logout, expiry and revocation and removes its records. Never target production. Space repeated runs to respect the authentication rate limits.

Run `node --env-file=server/.env --test client/tests/profile.live.mjs` with the same development setup to exercise profile editing in Chromium. It changes only a temporary account across all three roles and cleans up its records. It uses the real upload router with a simulated ImgBB response and intercepts one failed save to check retry behavior.

### Dashboard analytics

The dashboard uses `GET /api/dashboard/metrics`, which requires the active JWT and returns `Cache-Control: no-store`. Donor metrics cover only that donor's requests plus requests assigned to them; admin and volunteer metrics share a welcome section and exactly three summary cards: active donors (with a total registered-donor detail), total requests, and verified BDT funding. Staff also see all four request-status counts in bar/pie charts and an accessible text summary, plus a 30-day activity line chart bucketed in `Asia/Dhaka`. Admins can optionally query `GET /api/dashboard/request-trends?period=day|week|month&from=YYYY-MM-DD&to=YYYY-MM-DD`; the server validates the range and groups filled buckets in `Asia/Dhaka`. Funding totals use the configured Sandbox or Production ledger; if funding is not configured, the API returns an explicit unavailable state rather than a zero. Dashboard, request list, and request detail loading use reusable responsive skeletons.

Run `node --test server/tests/dashboard.test.mjs` for offline scope and authorization checks. It uses a simulated database and does not require Atlas.

### Donation requests (P09)

Public visitors can search active donors at `/search` by blood group, district and dependent upazila. Results are fetched only after explicit submission and expose display name, avatar, group and area; contact and account details remain private.
After a search, `Print / Save PDF` fetches every filtered public result in bounded pages and opens the browser print dialog. The print view includes only name, blood group, district and upazila, and should be saved as PDF only where printable public information is needed.

Active donors and admins can create and manage requests at `/dashboard/create-donation-request` and `/dashboard/my-donation-requests`. Admin-created requester identity is always derived from the active admin session. Creation requires a valid Bangladesh contact number for the recipient, normalized on the server; it is private and omitted from public list/featured results and public detail for unrelated viewers. Request location supports an upazila or a city corporation as distinct data. Public pending records are listed at `/donation-requests`, with details at `/donation-requests/:id`; shared public navigation and visible Back to Home controls appear across these routes. Featured cards link to the matching detail page using its public request ID. Request history and staff queues provide status filters, responsive tables and pagination. Schedule inputs are interpreted in `Asia/Dhaka`, converted to UTC before submission, verified by the server, and stored as UTC BSON dates. Displays use Bangladesh-local 12-hour time regardless of the viewer's time zone. Existing stored instants are not migrated or shifted. Details pages show a directions link built from the saved hospital and location fields. Owners, assigned donors, requesters and admins may access request contact numbers as authorized; volunteer management responses omit them. Owners and admins can edit pending requests. Owners or admins can cancel pending requests; admins can also cancel in-progress requests. Assigned donors, requesters, admins and volunteers retain the existing in-progress resolution permissions. Cancellation preserves the request and its status history. Permanent deletion is not used: owners and admins can soft-delete any request, and deleted requests are excluded from all reads and dashboards. Canceled and deleted requests remain auditable in database history where internal records are retained, but deleted requests do not remain in normal request history. Admins can create requests; volunteers can view/filter and resolve in-progress requests but cannot create, edit, cancel pending requests, claim or delete requests.

Run `node --test server/tests/requests.test.mjs` for offline lifecycle checks. In an isolated development environment with both apps and Atlas running, `node --env-file=server/.env --test server/tests/requests.live.mjs` verifies backend transitions and cleanup of its disposable users and requests. `node --env-file=server/.env --test client/tests/p09-authenticated.live.mjs` exercises the authenticated donor, admin and volunteer browser flows and removes its unique test records. Do not run these live tests against production; signup throttling may require waiting for the configured retry window.

## Project layout

- [client/src/app](client/src/app) contains the App Router layout, page and Tailwind v4 theme. [components.json](client/components.json) configures shadcn/ui. The alias `@/` points to `client/src/`.
- [server/src/application.ts](server/src/application.ts) assembles Express middleware and routes. The conventional [server/src/app.ts](server/src/app.ts) re-exports the lazy Vercel handler for runtime discovery. [server.ts](server/src/server.ts) starts the local listener. The health router lives in [modules/health](server/src/modules/health).
- The server runs TypeScript directly during development. Use `.ts` extensions in relative imports and `import type` for types. The production compiler rewrites relative imports to `.js`.
- The root [package.json](package.json) defines the workspaces and shared tools. Use npm from the root to maintain one [lockfile](package-lock.json). For workspace-specific packages, use `npm install <package> --workspace ./client` or `npm install <package> --workspace ./server`.
