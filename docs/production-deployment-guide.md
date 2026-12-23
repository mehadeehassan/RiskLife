# RiskLife production deployment preparation

This guide prepares the repository for a production release. It does not deploy
RiskLife, configure a provider, create credentials or modify production data.
The current repository is provider-neutral; do not infer a hosting provider,
TLS terminator, proxy chain or CDN from this document.

## 1. Current architecture

```mermaid
flowchart LR
  B[Browser] --> N[Next.js frontend]
  B -->|same-origin auth| N
  N -->|server-side auth and public reads| E[Express API]
  B -->|bearer API calls| E
  E --> M[(MongoDB)]
  E --> I[ImgBB]
  E --> G[Google Gemini]
  E -->|checkout and validation| S[SSLCommerz]
  S -->|IPN and browser return| E
```

- Next.js is the public browser origin and the same-origin Better Auth forwarding
  boundary.
- Express owns identity, JWT verification, authorization, MongoDB access,
  uploads, payment verification and Gemini requests.
- MongoDB is the only application database. Better Auth owns its adapter
  collections. RiskLife owns request, funding and master-data collections.
- The frontend must use one public HTTPS API base ending in `/api`.
- The API must use a canonical HTTPS origin for Better Auth, JWT issuer/audience
  and callback URLs.
- The frontend and API should be on the same site when possible to preserve
  host-only cookie behavior.

## 2. Readiness status

| Area | Local status | Production requirement |
|---|---|---|
| Frontend build | Ready locally | Set public HTTPS API URL and verify the selected host |
| Backend build | Ready locally | Set canonical HTTPS origins, port and proxy topology |
| Database | Local/test checks ready | Dedicated production Atlas database/user, network and backup policy |
| Authentication | Mock and isolated checks ready | Production HTTPS cookie/origin, secret, key recovery and session policy |
| SSLCommerz | Mock and isolated Sandbox checks ready | Separate Live credentials, callback URLs and settlement verification |
| Gemini | Mock tests ready | Production key, project spending limit and alerts |
| Security headers/CSP | Local checks ready | Ingress HSTS and actual proxy topology |
| Performance | Synthetic local checks only | Approved production load and cache-aware transfer baseline |
| CI | Workflow prepared | Repository branch protection and required checks |
| Monitoring/backup | Documentation only | Operator-owned logging, alerts, retention and restore procedure |

`READY` means the repository-local implementation and tests are available.
`NEEDS CONFIGURATION` means credentials or hosting facts are required.
`BLOCKED` means an infrastructure decision or external verification is missing.

## 3. Environment variables

Use a secrets manager or the hosting platform's environment settings. Never
commit real values or place server secrets in `NEXT_PUBLIC_` variables.

| Variable | Application | Required | Purpose and production rule |
|---|---|---|---|
| `NODE_ENV` | Server | Yes in production | Set `production`. The server rejects HTTP `CLIENT_ORIGIN` in that mode. |
| `PORT` | Server | Host-provided | Listen port. The host may inject it. |
| `CLIENT_ORIGIN` | Server | Yes | Exact HTTPS frontend origin, without path, query or trailing slash. |
| `TRUST_PROXY_HOPS` | Server | Yes, choose | Verified reverse-proxy hop count. Default `0`; never guess. |
| `MONGODB_URI` | Server | Yes | Atlas URI with an explicit database path and TLS options. |
| `BETTER_AUTH_URL` | Server | Yes | Canonical HTTPS Express origin. Used as issuer and callback base. |
| `BETTER_AUTH_SECRET` | Server | Yes | High-entropy secret shared by all API replicas. |
| `JWT_SECRET` | Server | No | Reserved placeholder only. Leave unset; Better Auth owns JWT keys. |
| `IMGBB_API_KEY` | Server | Optional | Enables avatar uploads. Keep server-only. |
| `SSLCOMMERZ_STORE_ID` | Server | Optional/Live | Active matching Sandbox or Live merchant identifier. |
| `SSLCOMMERZ_STORE_PASSWORD` | Server | Optional/Live | Active matching merchant credential. |
| `SSLCOMMERZ_IS_LIVE` | Server | Yes | `false` for Sandbox, `true` only for a verified production deployment. |
| `PAYMENT_DIAGNOSTIC_MODE` | Server | No | Leave `false` or unset in normal production. |
| `GEMINI_API_KEY` | Server | Optional | Enables Gemini answers; keep server-only. |
| `GEMINI_MODEL` | Server | Optional | Server model override; default is `gemini-3.5-flash-lite`. |
| `NEXT_PUBLIC_API_URL` | Client | Yes | Public HTTPS API base ending in `/api`; build-time value. |

### Secret generation

Generate `BETTER_AUTH_SECRET` locally with a password manager or:

```sh
openssl rand -hex 32
```

The secret must be stable across API replicas and recoverable by the operator.
Do not print or paste a generated value into a ticket, commit, log or document.

### URL consistency

The following values must describe the same deployed topology:

- `CLIENT_ORIGIN`: `https://frontend.example`
- `BETTER_AUTH_URL`: `https://api.example`
- `NEXT_PUBLIC_API_URL`: `https://api.example/api`

The frontend and API origins are separate values because they are separate
applications. The API base is the API origin plus `/api`. Do not use a localhost
URL in a production build.

The client build now fails when `NEXT_PUBLIC_API_URL` is missing or uses a
non-HTTPS public host in production, or when it does not end in `/api`.
Loopback HTTP is accepted only for isolated browser fixtures. The server
similarly rejects an HTTP `CLIENT_ORIGIN` when `NODE_ENV=production`.

## 4. Frontend deployment

Build from the repository root:

```sh
npm ci
NEXT_PUBLIC_API_URL=https://api.example/api npm run build --workspace=client
```

The production host must:

- serve the Next.js output with the selected Node runtime;
- preserve the configured public API URL at build time;
- support direct URL reloads for App Router routes;
- use HTTPS and a canonical frontend hostname;
- keep `/api/auth/*` same-origin to the Next.js host;
- serve static assets and images from the frontend host;
- not expose server-only secrets through `NEXT_PUBLIC_`.

The application has a per-request nonce CSP through `client/src/proxy.ts`.
Nonce CSP makes document HTML dynamic, so a CDN or static export must preserve
the per-request nonce and cannot cache the same HTML for all users. Do not
enable static export or shared HTML caching until the hosting strategy is
approved.

Next applies standard security headers. HSTS is intentionally not set by the
application; configure it only at the confirmed HTTPS-terminating edge.

### Vercel Services

The repository root contains `vercel.json` with two services:

- `client` at `client/`, framework `nextjs`;
- `server` at `server/`, framework `express`, entrypoint `src/vercel.ts`.

The Vercel Project itself must be connected to the repository root (`./`) and
use the Services framework preset. Do not set the Project Root Directory to
`client/` or `server/`; those are service roots declared by the root
`vercel.json`. To prepare the authoritative project without changing the two
existing projects:

1. In the Vercel Dashboard, select the intended team and choose **Add New →
   Project**. Import the complete `mehadeehassan/RiskLife` Git repository.
2. Before the first deployment, set **Root Directory** to `./` and **Framework
   Preset** to **Services**. Keep the production branch as `main`; do not use
   either existing separate project as the target.
3. Confirm the detected configuration is the root `vercel.json`. It must show
   the `client` and `server` services and the root rewrites. Do not enter a
   service-specific project root or replace the file settings with global
   build settings.
4. Configure the required environment variables on this new Project for
   Development, Preview and Production as appropriate. Copy secret values
   only from the approved secret source into the dashboard; never copy values
   into Git, chat or build logs. Enable Vercel system environment variables so
   the client build can derive `NEXT_PUBLIC_API_URL`.
5. Save the project without deploying yet. Verify its repository, `./` root,
   Services preset and two-service configuration in Project Settings. Then
   run the local CI/build checks and request deployment approval.

Vercel Services is the intended single-project model: each service has an
independent root and build configuration, while the Project root remains the
directory containing `vercel.json`. Existing standalone projects cannot be
converted by changing this repository file alone; importing the repository as
a new root-level Services Project is the safe route that leaves them intact.

Top-level rewrites send `/api/(.*)` to `server` first and every other path to
`client`. The server receives the original `/api/...` path, so its existing
route mounts remain unchanged. No service binding is required because the
browser and Next.js server-side code call the public API URL.

Both services' install command checks its current directory for the root
`package-lock.json`, then checks the parent. This handles Vercel running a
service install from either the repository root or that service's directory;
it fails clearly if neither location contains the monorepo lockfile. The
selected root install uses `npm ci --include=dev` so TypeScript, Tailwind and
other workspace build tooling remain available when `NODE_ENV=production`.

The client build command derives `NEXT_PUBLIC_API_URL` from Vercel system
variables:

- Production: `https://$VERCEL_PROJECT_PRODUCTION_URL/api`
- Preview: `https://$VERCEL_URL/api`

Enable access to system environment variables for the project. Do not set a
localhost API URL in a production or preview build.

### Frontend smoke tests

After deployment, verify:

- `/`, `/search`, `/donation-requests`, `/login`, `/register`;
- direct refresh of `/dashboard`, `/dashboard/profile`, `/funding`;
- guest redirects and safe `next` destinations;
- authenticated reload and logout;
- `/api/auth/get-session`, `/api/auth/token` and `/api/auth/me`;
- CSP nonce and standard headers;
- responsive widths 320, 375, 768, 1024 and 1440px;
- no console, hydration or mixed-content errors.

## 5. Backend deployment

Build and start:

```sh
npm ci
npm run build --workspace=server
NODE_ENV=production npm run start --workspace=server
```

The host must provide `PORT`, `MONGODB_URI`, `BETTER_AUTH_URL`,
`BETTER_AUTH_SECRET`, `CLIENT_ORIGIN` and the selected provider settings.
The server creates a MongoClient, pings the database, ensures required indexes,
constructs Better Auth and only then listens.

The explicit Vercel entrypoint is `server/src/vercel.ts`. Vercel's Express
framework can also discover the conventional `server/src/app.ts`; that module
re-exports the same default Express handler so both resolution paths load the
lazy serverless handler rather than the application factory. The handler
initializes MongoDB, indexes, Better Auth and routers lazily on the first
request. Concurrent cold-start requests share one initialization promise.
The local `server/src/server.ts` entrypoint remains the long-running Node
listener and preserves graceful SIGINT/SIGTERM shutdown.

### Health and readiness

- `GET /api/health` reports liveness only and must not expose configuration.
- `GET /api/ready` performs a fresh database ping and returns 503 when the
  database is unavailable.
- Configure load-balancer liveness on `/api/health`.
- Configure readiness or dependency checks on `/api/ready` only when the
  platform can distinguish a database outage from a process outage.

### Graceful shutdown

The server drains HTTP requests for a bounded period and closes the MongoClient
once. The host should send SIGTERM, allow the drain deadline and avoid killing
the process during a deployment.

### CORS and trusted proxy

Express accepts only the exact `CLIENT_ORIGIN`. Browser API calls must send the
configured origin and permitted headers. Do not set `TRUST_PROXY_HOPS` from a
guess.

Before setting a positive hop count:

1. Document every reverse proxy, CDN and load balancer in the request path.
2. Confirm the exact number of trusted hops.
3. Confirm the API cannot be reached directly around the trusted ingress.
4. Confirm the ingress removes or overwrites forwarded client-IP headers.
5. Re-run the proxy-spoofing and rate-limit tests.

Rate limits and the Gemini daily provider-call ceiling use atomic counters in
MongoDB, so instances connected to the same database share their counts. Store
errors fail closed. Multi-replica deployments still require the same database
configuration and a verified ingress strategy so all instances derive the same
client IP key.

On Vercel, set `TRUST_PROXY_HOPS=1` in the server service. Vercel overwrites
`X-Forwarded-For` with the public client IP and the server is one proxy hop
behind it. Do not set a larger value or trust arbitrary forwarded headers.

## 6. MongoDB

Use a dedicated production Atlas project or cluster, database and database user.
Do not reuse a development database. Restrict network access to the API host's
egress addresses and use TLS.

The server requires an explicit database path in `MONGODB_URI`. It does not
silently choose another database. Startup ensures auth, donor-directory,
request, admin-control and funding indexes as applicable.

### Data and index procedure

- Review `docs/database-design.md` before a release.
- Run all schema/index changes against a disposable database first.
- Never drop or rename an existing index to resolve a naming conflict.
- Confirm unique email, account/provider, session token, transaction and
  idempotency constraints.
- Re-run startup against the isolated database and verify existing index
  definitions before production.
- Never run the master-data seed against production without an operator review
  of the pinned snapshot and a tested rollback.

### Backup and recovery

The operator must choose backup frequency, retention and restore RPO/RTO.
Document the selected Atlas backup policy, restore owner and a restore rehearsal.
The repository cannot choose those values without an infrastructure decision.

For a restore rehearsal:

1. Restore to a separate isolated database.
2. Verify collection counts and critical unique indexes.
3. Start the application against that database with production-like settings.
4. Run read-only smoke checks.
5. Remove or retain the rehearsal database according to the operator policy.

Do not run destructive migrations or reset production data.

## 7. Authentication and authorization

The application uses Better Auth email/password sessions and short-lived
EdDSA JWTs. Express verifies the bearer, live session, current role and active
status on every private request.

Production requirements:

- HTTPS frontend and API origins;
- host-only Secure HttpOnly SameSite=Lax cookies;
- stable `BETTER_AUTH_SECRET` across replicas;
- exact `CLIENT_ORIGIN` and `BETTER_AUTH_URL`;
- no OAuth provider configured in this repository;
- no public admin signup or role injection;
- a controlled first-admin bootstrap using the existing runbook;
- session revocation on account block;
- last-admin protection for role/status changes.

No OAuth callback URL is required until an OAuth provider is intentionally
added. If one is added later, document the provider's exact callback and trusted
origin before enabling it.

Verify in production:

- anonymous/private route behavior;
- login, logout, session expiry and revocation;
- role and status boundaries;
- first-admin bootstrap and last-admin protection;
- direct URL and reload behavior;
- no bearer or session cookie is logged.

## 8. SSLCommerz

Use separate Sandbox and Live merchant accounts and credentials. The same
variable names select the active mode; never mix a Sandbox Store ID with Live
credentials.

For Live mode:

- set `NODE_ENV=production`;
- set `SSLCOMMERZ_IS_LIVE=true`;
- set the matching Live Store ID/password;
- use HTTPS API and frontend origins;
- register the public `BETTER_AUTH_URL/api/funding/ipn` listener;
- register the success/fail/cancel return URLs;
- verify callback delivery and transaction reconciliation.

No real payment should be initiated during repository preparation. The existing
application verifies provider evidence server-side and only credits matching,
verified BDT payments. Keep the current lifecycle unchanged unless a confirmed
defect and regression test require a fix.

Before Live activation:

1. Complete a dedicated Sandbox checkout, callback, validation and recheck.
2. Confirm the callback host is publicly reachable over HTTPS.
3. Confirm the merchant panel uses the correct IPN URL.
4. Confirm the Live Store ID/password pair and mode.
5. Test duplicate callbacks and one-time ledger credit.
6. Confirm refund and incident ownership with the operator.

## 9. Gemini

Set `GEMINI_API_KEY` only in the server secret environment. Never use a
`NEXT_PUBLIC_` name. `GEMINI_MODEL` may be set explicitly; the default is
`gemini-3.5-flash-lite`.

Create a separate production Google AI Studio project, spending limit and
alert. The application has a shared MongoDB-backed 500-call-per-UTC-day ceiling
and per-IP chat limit. All replicas must use the same database; provider project
spending limits and alerts remain necessary for a hard external cost boundary.

The current server:

- validates the exact request body;
- rejects or locally handles unsafe, unrelated, emergency and personal
  eligibility questions;
- redacts detected contact details before provider forwarding;
- uses `store: false`, no tools and a bounded output;
- applies a timeout and safe fallback;
- never persists chat history.

No real Gemini request is required for repository preparation. A production
smoke test must use an approved, nonpersonal question and a monitored key.

## 10. ImgBB and other external services

`IMGBB_API_KEY` is optional and server-only. Avatar uploads are decoded,
re-encoded, size-limited and proxied through Express.

Production requirements:

- configure the key in the server secret manager;
- allow only the verified ImgBB API and image hosts;
- verify outbound DNS/TLS/HTTPS from the API host;
- monitor upload failure categories;
- document the operator policy for public images left after failed signup.

The repository does not delete public ImgBB assets automatically.

## 11. Security completion

Local implementation includes:

- nonce CSP on Next document routes;
- restrictive API CSP and standard headers;
- exact CORS origin;
- JWT/live-session validation;
- role and active-status authorization;
- request/body/query validation;
- server-side payment verification;
- public callback rate limits;
- safe error responses and controlled logs;
- production URL fail-closed checks.

Deployment verification remains required for:

- HSTS at the confirmed HTTPS edge;
- actual trusted proxy hop count and direct-ingress bypass protection;
- all replicas use the same MongoDB shared-state database for rate limits and Gemini quota;
- deployed authorization and data-isolation checks;
- dependency and advisory review;
- production load and cache-aware transfer;
- external monitoring and log retention.

Do not disable CSP, CORS, authentication or authorization to make a deployment
work. If a hosting provider requires a change, document the exact provider
topology and test the change in an isolated deployment.

## 12. CI/CD

The repository CI workflow runs:

- `npm ci`;
- `npm run lint`;
- `npm run typecheck`;
- the full serial client/server unit and isolated fixture test suite;
- `npm run build`;
- route bundle analysis.

The workflow uses a synthetic HTTPS API URL for the production client build.
It does not deploy, read secrets or configure production infrastructure.

The repository also validates `vercel.json` through
`server/tests/vercel-config.test.mjs` and exercises the lazy Vercel Express
entrypoint through `server/tests/vercel-entrypoint.test.mjs`.

Browser tests that require a running Next server or a specific build-time API
origin remain separate, isolated test commands. Add them to CI only after the
selected build fixture and server lifecycle are documented.

Recommended release workflow:

1. Require CI and branch review.
2. Build with the target public API URL.
3. Run isolated browser and security tests.
4. Deploy once from the root Services Project; Vercel builds both services
   from that single repository commit.
5. Run post-deployment smoke tests against the shared deployment URL, checking
   both frontend routes and rewritten `/api/*` routes.
6. Keep the previous combined deployment available for rollback.
7. Record the deployed commit and configuration names, never values.

Do not configure automatic production deployment in this repository.

## 13. Monitoring, logging and incident response

Monitor:

- API liveness and database readiness;
- 5xx rates and request latency;
- authentication failures and account blocks;
- payment initiation, callback, reconciliation and verification failures;
- Gemini provider failures, quota responses and provider spend;
- ImgBB upload failures;
- database availability and index/create failures.

Logs must remain sanitized. Do not log:

- MongoDB URIs or passwords;
- Better Auth secrets or JWTs;
- SSLCommerz store credentials, session keys or raw payloads;
- Gemini prompts, raw provider responses or API keys;
- customer addresses, email bodies or complete payment forms;
- full request or response bodies.

Use an operator-approved log retention period and alert owner. The repository
does not select a paid monitoring service.

Incident checklist:

1. Stop further deploys and preserve the current release.
2. Identify affected service and deployment commit.
3. Check health/readiness and sanitized logs.
4. Revoke or rotate exposed credentials if a secret leak is confirmed.
5. Isolate database/payment/provider impacts.
6. Roll back only to the prior verified artifact.
7. Re-run smoke tests and document the incident.

## 14. Rollback

Keep the previous:

- frontend build artifact;
- server `dist` artifact;
- environment variable names and configuration revision;
- database index/seed review.

Rollback the frontend and API independently when possible. Do not revert a
database change without a tested migration or restore procedure. If a
deployment introduced an index or data change, confirm the prior application
version is compatible before rolling back.

## 15. Post-deployment launch checklist

### READY from repository-local work

- Client/server production builds;
- lint, typecheck and serial tests;
- isolated MongoDB and authorization tests;
- CSP and security-header tests;
- synthetic responsive browser tests;
- production URL validation;
- standard error/not-found pages;
- CI workflow.
- Vercel Services configuration and API-first routing.

### NEEDS CONFIGURATION

- public frontend/API hostnames;
- HTTPS certificates and canonical domains;
- Atlas production database/user/network rules;
- Better Auth secret and key recovery;
- ImgBB key;
- Sandbox/Live SSLCommerz credential pair and callback URLs;
- Gemini key, project spending limit and alert;
- trusted proxy hop count;
- monitoring, backup and restore policy.

### BLOCKED

- HSTS at the actual TLS edge;
- proxy bypass protection;
- verified same-database rate-limit and Gemini quota behavior across replicas;
- production load and cache-aware route baseline;
- deployed authorization/security verification;
- provider-specific hosting configuration;
- Vercel preview authentication origin strategy;
- release and evaluator credentials.

Do not mark P19 or P20 complete until the deployment-dependent items above are
verified with evidence. This guide is preparation only; it does not authorize a
production deployment.
