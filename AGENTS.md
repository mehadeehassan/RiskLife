# RiskLife contributor instructions

Maintain this single root `AGENTS.md` for every development task in Prompts 01–20. Keep previous records. Update the same prompt entry for corrections and preserve its earlier evidence. Do not create workspace copies.

## Project and conventions

RiskLife connects blood donors and requesters. The approved design is a TypeScript npm monorepo on Node 24. See the [README](README.md) for setup and the [architecture](docs/system-architecture.md) for boundaries and UI conventions.

- Root `package.json` defines `client` and `server` workspaces. Keep one `package-lock.json`, `.nvmrc`, `.gitignore`, `README.md`, this guide and `docs/` at the root. Run npm from here. Scope dependencies to their consumer and avoid unnecessary packages.
- `client/src/app/` uses Next.js App Router, Tailwind CSS and shadcn/ui. Use `@/` for shared imports, accessible responsive controls and explicit loading, empty and error states. Read relevant installed guides in `node_modules/next/dist/docs/` before Next.js work. Check deprecations and upgrade advisories manually. Keep generated client instructions disabled.
- `server/src/app.ts` assembles Express. `server/src/server.ts` starts it. Keep features under `server/src/modules/`, with thin routes, controllers, services and native queries where needed. Use strict TypeScript, ESM, relative `.ts` imports, `import type` and erasable syntax. Keep errors centralized and validation server-side.
- Follow the [data model](docs/database-design.md) and [API contracts](docs/api-specification.md). Use the MongoDB native driver only, never Mongoose. Better Auth owns identity and sessions via its MongoDB adapter. Verify JWTs and live authorization for private APIs.
- Follow the [security plan](docs/security-plan.md). Enforce role, active status, ownership and atomic status transitions. New users are active donors. Only admins manage privileges. Volunteer request management permits listing, filtering and status changes only.
- Validate SSLCommerz payments server-side and deduplicate callbacks. Proxy ImgBB uploads and OpenAI education requests through Express. Keep secrets out of client bundles, logs, Git and this guide. Document only names and classifications in the [environment plan](docs/environment-variables.md). Only public values may use `NEXT_PUBLIC_`.

## Mandatory development workflow

1. Start each prompt by reading this file, the [roadmap](docs/development-roadmap.md), [requirements](docs/requirements-matrix.md) and relevant linked specifications. Inspect branch, history, working tree and current implementation. Preserve user changes, approved decisions and working features. Reuse existing functionality.
2. Work within the requested phase. Run `npm run lint`, `npm run typecheck`, `git diff --check` and applicable roadmap checks. Run `npm run build` for runtime changes and exercise affected APIs and integrations. Update supporting documentation when behavior changes.
3. **Before ending every prompt**, update the progress summary and its single record using all fields below. Record actual results, including skipped checks and reasons. On failure mark affected work partial or pending, record the failure and withhold the milestone commit until verified. Never mark plans as implemented.
4. Verify the record against the diff, test output and Git log. Check links, unique prompt entries, secret exclusion and absence of nested project guides. Include `AGENTS.md` in the relevant commit, inspect staged changes and run `git diff --cached --check`. After committing verify status and report exactly what was recorded, including the resulting hash.
5. Record known milestone hashes and exact messages. A commit cannot contain its own final hash. For a commit containing this update, record its exact subject and retrieve the hash with `git log -1 --format="%H %s" -- AGENTS.md` immediately afterward. Report it and backfill it in the same record at the next update. Never invent a hash or rewrite history for bookkeeping.

## Project progress

**Latest completed prompt** P04 · Better Auth and JWT authorization. **Overall** 4 of 20 prompts completed. Business features and P05–P20 remain pending. Setup P00 is outside the count.

**Partially verified** The assignment transcription has been reviewed. Issuer equivalence and acceptance of monorepo submission links remain unconfirmed. These are submission risks, not evidence of implemented product functionality.

### P00 — Initial setup and workspace correction (complete, outside the roadmap)

- **Completed tasks** Initialized RiskLife and moved both npm workspaces to the root without changing their source or dependency versions. Updated `package.json`, `package-lock.json`, `README.md` and `.gitignore`. Retained `.nvmrc`, workspace manifests, TypeScript and ESLint configs, and both environment examples.
- **Technical decisions and dependencies** Added TypeScript, ESLint and concurrently at the root. The client uses Next.js, React, Tailwind/PostCSS, shadcn/ui and Lucide. The server uses Express and cors with Node's native TypeScript development and environment loading. No packages removed by the move. See the manifests for supporting plugins and types.
- **Implemented scope** Static `client/src/app/page.tsx` and layout/theme. Separate Express app and listener, environment validation, CORS, JSON errors and `server/src/modules/health/health.routes.ts`. Only `GET /api/health` is implemented. No database collections or external integrations were created.
- **Verification at setup** `npm install`, clean `npm ci` from cache, `npm run dev`, `npm run build`, `npm run lint` and `npm run typecheck` passed. Browser and production checks returned HTTP 200 on the page and health endpoint, allowed preflight returned 204 and an unlisted origin received no allow-origin header. Git ignore checks passed. Initial installation and sandbox issues were resolved before the setup commits.
- **Environment and handoff** Added the examples summarized below. No real credentials required. The workspace correction closed the layout issue. P01 subsequently completed planning.
- **Git history** `38b3f3a8fc1d0d3189f2386dce9ac2a402c6a91c` — `initialize RiskLife monorepo and application foundations`
  - `fe487f8d0b5bf61c018b58b6fc8f3b82e7f307a8` — `correct RiskLife monorepo workspace structure`

### P01 — Requirements and system architecture

- **Completed tasks** Created the seven linked specifications under `docs/` and linked them in `README.md`. Verified 45 requirement assignments, 20 prompt milestones, 34 API entries, 12 environment names and four diagrams. Added this root guide. No business features, endpoints or database changes. The static page and `GET /api/health` predate P01.
- **Technical decisions** Preserved the approved stack and workspace layout. Documented separate session and JWT checks, conditional request updates and verified payment settlement. No dependencies changed. For the single-guide correction, disabled Next.js agent file generation and automatic agent upgrade reminders in `client/next.config.ts` and removed the obsolete client guide exception in `.gitignore`.
- **Verification results** P01 passed `npm run lint`, `npm run typecheck`, `git diff --check`, staged checks, documentation audits and Mermaid rendering. The guide correction also passed `npm run build`, lint and typecheck. A duplicate `npm run dev` conflicted with existing listeners on 3000/4000. Both existing endpoints responded. An isolated `npm run dev` on 3001/4100 served the RiskLife page and healthy JSON without generating a client guide. No outstanding failures. External integrations remain unimplemented and untested.
- **Environment configuration** No variables added or changed. Server PORT and CLIENT_ORIGIN use nonsecret defaults. Client NEXT_PUBLIC_API_URL is a public reservation. Server integration credentials remain unconfigured. See the environment plan for classifications.
- **Planning status** Of 34 API table rows, the health endpoint is the existing baseline. CORS preflight is middleware. The remaining contracts are planned. Better Auth will own `user`, `session`, `account`, `verification` and `jwks` through its MongoDB adapter. Planned native collections are `donationRequests`, `funding` and `siteContent`. No authentication, Atlas connection, payments, uploads, chat or business features have been implemented.
- **Audit decisions** Reviewed the pinned transcription and all seven documents. Clarified R18, R22 and R33 in `docs/requirements-matrix.md`, the role checks in `docs/system-architecture.md` and `docs/database-design.md`, and version preconditions in `docs/api-specification.md` to prevent broader writes than intended. Only another active donor or admin can claim a pending request. Only an assigned donor, requester, admin or volunteer can resolve `inprogress` to `done` or `canceled`. Volunteers can otherwise only view and filter requests. SSLCommerz remains the sole funding provider.
- **JWT clarification** Aligned `docs/security-plan.md` and comments in `server/.env.example` with the approved asymmetric key plan. A session permits short-lived token issuance. Express must verify the bearer via the fixed JWKS endpoint, issuer, audience and time claims, then check the live session, current role and active status. The old shared-secret instruction conflicted with this plan. No runtime settings or dependencies changed.
- **Final audit verification** Passed `npm run lint`, `npm run typecheck`, `git diff --check` and `git diff --cached --check`. Verified 45 unique mappings across P01–P20, P00 separate, 34 API entries, 12 environment names, 38 local links and all four prior Git hashes and subjects. No other payment provider dependency. No outstanding check failures. Build and live tests were not repeated for this documentation and comments-only audit.
- **Git history** `4087fa0c6c9676c869a45900fe3c679f79fd8ef6` — `document RiskLife requirements and system architecture`
  - `6fe531277882fec916c329b0ad327e04c583acc2` — `maintain a single RiskLife project guide and prompt history`
  - Final documentation audit `0e9cc69b70684a96829b7f8e8734e2015799b3e8` — `add RiskLife project progress and agent instructions`
- **Remaining work** P02 starts visual foundations and Bangladesh location data after P01. Check source licensing and data parity. Confirm the public assignment transcription matches the issuer edition and whether separate workspace links satisfy submission rules. No known P02 blocker or unresolved setup bug.

### P02 — Visual foundation and reference data (complete for client scope)

- **Completed tasks** Added semantic Tailwind tokens, system and Bangla font fallbacks, metadata and icon under `client/src/app/`. The development root renders `design-preview.tsx` with interactive swatches, button and badge variants, keyboard blood-group choices and linked selectors. Production retains the static root. Reuse Container, Button, Card, Badge, Input, Textarea and NativeSelect from `client/src/components/`. No business workflow, backend, API or database changes.
- **Reference data** [Source and transformation](client/src/data/README.md) and MIT notice accompany two local JSON files. The pinned source supplies 64 districts and 495 upazilas. `client/src/lib/locations.ts` exposes typed read-only lookups and pair validation. `blood-groups.ts` defines eight choices. The root README links usage and clarifies the independent server port change.
- **Technical decisions** Used existing shadcn styling, cn, CVA, Lucide and native controls. Declared ESM in `client/package.json` so Node 24 tests can import TypeScript without module detection warnings. No dependencies added or removed. P02's explicit frontend-only scope defers the roadmap's server-side location validation. Reuse the same snapshot when backend forms are authorized.
- **Verification results** Passed `npm run lint`, `npm run typecheck`, `npm run build`, `git diff --check` and `git diff --cached --check`. Fixed the initial palette effect lint error and tablet selector clipping. `node --test client/tests/locations.test.mjs` passed four tests covering every district, all 31,680 possible ID pairs, invalid IDs and blood groups. Compared all projected records against upstream. Checked contrast, keyboard focus, clipboard, reset, selector changes and overflow in Chromium at 320, 360, 768, 1024 and 1440 px without console errors. Verified `npm run dev:client` in isolation on 3101 and the production starter on 3100. The existing health and CORS preflight checks returned 200 and 204. No outstanding failures.
- **Environment configuration** No environment variables or secrets added. Separate commit `7f9dfc50e10d69e02a5eb067ac7b1db3ad756fda` — `update default port to 5000 and simplify log message in server startup` changed the API fallback. Existing examples still use 4000. Match the configured port before API integration.
- **Git history** `5277fef3805b463b44a616e9d33f8c6b043c5434` — `establish RiskLife frontend design foundation`
- **Remaining work** P03 covers Atlas and configuration. Recheck reference data and attribution on refresh, verify server parity before accepting location input and revisit the submission questions from P01. No P02 blocker.

### P03 — MongoDB Atlas and environment configuration (complete)

- **Completed tasks** Updated `server/src/config/env.ts`, `server.ts`, `app.ts`, health routes and error middleware. Added `server/src/db/database.ts` and `server/tests/database.test.mjs`. Preserved GET /api/health and added GET /api/ready. Updated README, API specification, architecture, environment plan and server example. No authentication, business features, indexes, collections or seed data created.
- **Technical decisions** Added only the native `mongodb` driver (^7.10.1) to server/package.json and refreshed the root lockfile. No removals. One pool and shared initialization promise per process. Connect and ping before listening. Use getDb() after startup. Ping each readiness request, drain HTTP on shutdown and close the pool once. Suppress internal errors in logs and responses.
- **Environment configuration** No new names. Restored server PORT to 4000 from 5000 to match P00 and both examples. Aligned ignored local PORT and public client NEXT_PUBLIC_API_URL and set the explicit risklife path in the existing secret server MONGODB_URI. CLIENT_ORIGIN defaults to the public localhost origin on 3000. No credentials tracked.
- **Verification results** Passed npm run lint, npm run typecheck, npm run build, git diff --check and git diff --cached --check. Fixed initial test lint errors. `node --test client/tests/*.test.mjs server/tests/*.test.mjs` passed 11 tests including mocked reuse, failures, 503 and recovery plus missing config in a child process. Unreachable loopback database stopped startup with exit 1 and a sanitized error. Client returned 200 on 3000. Checked static browser output for MongoDB settings and Git for secrets.
- **Live checks** Existing development process served 4000 with real Atlas readiness 200, health 200 and CORS preflight 204. A second listener hit the occupied port. Isolated source and compiled runs on temporary port 41337 passed repeated live Atlas pings, HTTP checks and clean SIGINT and SIGTERM shutdown respectively. No outstanding failures.
- **Git history** `e06ce85c60bd66842184c0609c33013460765789` — `configure MongoDB Atlas connection and environment`
- **Remaining work** Provision per-deployment credentials and network access. Defer roadmap index checks to the owning modules because P03 excludes creating collections. P04 covers identity and bearer enforcement. No database writes or Atlas outage simulation against the live service.

### P04 — Better Auth and JWT authorization foundation (complete)

- **Completed tasks** Added `server/src/auth/{auth,routes}.ts`, `server/src/middleware/auth.ts`, the Next.js catch-all auth route and `client/src/lib/{auth-client,api}.ts`. Updated Express startup, app and config, both examples and manifests, lockfile, README and the architecture, API, database, environment and security documents. Tests live in `client/tests/auth-client.test.mjs` and `server/tests/auth.test.mjs`.
- **Technical decisions** Added better-auth 1.7.31 to both workspaces and jose 6.3.1 to Express. Nothing removed. Next forwards same-origin auth requests to the single Express provider sharing the P03 Db and client. Added auth indexes for user, account and session. Better Auth manages signing keys. Protected additional fields default to donor and active. Signup, generic updates and email changes remain closed.
- **Endpoints** Under /api/auth, POST sign-in/email and sign-out, GET get-session, token and jwks, plus protected GET me. Five-minute EdDSA JWTs carry the plugin subject and explicit session ID. Verify fixed JWKS, issuer, audience, signature, time, session ownership and current account, then apply role guards. See [security plan](docs/security-plan.md).
- **Environment** Activated existing server BETTER_AUTH_URL (public Express origin and issuer), BETTER_AUTH_SECRET (private cookie and key protection) and client NEXT_PUBLIC_API_URL (public API base). JWT_SECRET remains unused. Restored browser origin 3000 and API 4000 after concurrent settings changes. No new variables.
- **Verification** npm run lint, npm run typecheck, npm run build, node --test client/tests/*.test.mjs server/tests/*.test.mjs (16 passed), git diff --check and git diff --cached --check passed. Offline tests used real signatures, two local keys, simulated DB actors and mocked client transport. Covered invalid/expired tokens, deleted or blocked accounts, revocation and role combinations. Scanned staged changes, browser assets and available Next logs for configured secrets and JWTs.
- **Live verification** Next 3000 and Express 4000 returned 200 on the page, health and readiness. Preflight returned 204. Real Atlas temporary identity passed default fields, cookie session, token issuance, public JWKS and projected me checks. Cookie alone and revoked JWT returned 401. Blocking denied login, issuance and me with 403. Removed fixture records. Closed provider routes returned 404. No outstanding failures.
- **Git history** Identity milestone — `implement Better Auth and JWT authorization foundation`. Retrieve and backfill its hash per step 5.
- **Remaining work** P05 registration and uploads remain pending. P06 covers navigation and session UI. Future administrative blocking must revoke sessions. Scheduled rotation was not observed live. Check proxy trust and shared throttling before deployment.

## Environment inventory through P04

P00 introduced the names below. P01–P04 added none. P04 activates the authentication settings below. See the [environment plan](docs/environment-variables.md) for provisioning and phases.

| Name | Owner | Classification | Purpose and status |
|---|---|---|---|
| `PORT` | Server | Nonsecret | Listener port, default available |
| `CLIENT_ORIGIN` | Server | Public | Allowed browser origin, default available |
| `NEXT_PUBLIC_API_URL` | Client | Public | API base URL for auth forwarding and bearer requests |
| `MONGODB_URI` | Server | Secret | Required Atlas connection and database name |
| `BETTER_AUTH_URL` | Server | Public | Required API origin and JWT issuer |
| `BETTER_AUTH_SECRET` | Server | Secret | Required auth session and key protection |
| `JWT_SECRET` | Server | Secret if used | Reserved only, leave unset |
| `IMGBB_API_KEY` | Server | Secret | Future avatar upload authorization |
| `SSLCOMMERZ_STORE_ID` | Server | Private | Future merchant account identifier |
| `SSLCOMMERZ_STORE_PASSWORD` | Server | Secret | Future checkout and payment validation |
| `SSLCOMMERZ_IS_LIVE` | Server | Nonsecret | Future sandbox or live gateway selection |
| `OPENAI_API_KEY` | Server | Secret | Future educational chat requests |
