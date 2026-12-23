# Environment variables

The API requires `MONGODB_URI`, `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` on the server at startup. Use an explicit 1–63 character database path with ASCII letters, digits, hyphens or underscores. The system databases admin, local and config are rejected. See [local setup](../README.md) and the [server example](../server/.env.example). `PORT` and `CLIENT_ORIGIN` default locally. Set the deployed origin and platform port when hosting. The [client example](../client/.env.example) contains the public API base used by the Next.js proxy and browser. It defaults to http://localhost:4000/api. Later-phase settings are inactive.

| Exact name | Application | Purpose | Exposure | Obtain from | First use |
|---|---|---|---|---|---|
| `NODE_ENV` | Server | Standard runtime mode; set `production` in hosted environments | Nonsecret server | Hosting runtime | P03 |
| `NEXT_PUBLIC_API_URL` | Client | Absolute API base including `/api`, locally `http://localhost:4000/api` | Public, build time | Express deployment URL | P04 |
| `PORT` | Server | Listening port, default 4000 | Nonsecret server | Host runtime or local default | Setup, retain |
| `CLIENT_ORIGIN` | Server | Exact Next origin, locally `http://localhost:3000`, trusted browser and return destination | Public, server config | Frontend host | Setup, extend P04 |
| `TRUST_PROXY_HOPS` | Server | Number of verified reverse-proxy hops used for client-IP rate limits; default `0` trusts no forwarded headers | Nonsecret server | Confirmed deployment network path only | P19 |
| `MONGODB_URI` | Server | Atlas driver URI including database name `risklife` or isolated test name in path | Secret | Atlas Connect → Drivers, scoped database user | P03 |
| `BETTER_AUTH_URL` | Server | Canonical external Express origin, locally `http://localhost:4000`. Derive `/api/auth`, issuer, API audience and callback base | Public, server config | API host | P04 |
| `BETTER_AUTH_SECRET` | Server | Protect Better Auth sessions and key material | Secret | Password manager, 32 random bytes encoded as hex | P04 |
| `JWT_SECRET` | Server | Existing reserved placeholder, leave unset. Asymmetric JWT plugin uses managed keys | Secret if ever used | None required | P04 decision only |
| `IMGBB_API_KEY` | Server | Optional for signup, required for avatar uploads | Secret | [ImgBB developer account](https://api.imgbb.com/) | P05 |
| `SSLCOMMERZ_STORE_ID` | Server | Active merchant account identifier for the selected deployment mode | Private merchant identifier | Matching Sandbox or Live merchant panel | P15 |
| `SSLCOMMERZ_STORE_PASSWORD` | Server | Active merchant initiation and validation credential for the selected deployment mode | Secret | Same merchant account as the active Store ID | P15 |
| `SSLCOMMERZ_IS_LIVE` | Server | Select Sandbox (`false`) or Live (`true`) API host | Nonsecret server | false by default, true requires production with HTTPS and paired credentials | P15 |
| `PAYMENT_DIAGNOSTIC_MODE` | Server | Enables isolated local Sandbox diagnostics only | Nonsecret server | Set only in ignored `server/.env.payment-test` | P16.7 |
| `GEMINI_API_KEY` | Server | Google Gemini Developer API education calls; required to enable provider responses | Secret | [Google AI Studio API keys](https://aistudio.google.com/app/apikey) | Original P17 / roadmap P18 |
| `GEMINI_MODEL` | Server | Gemini Interactions model; defaults to stable low-cost `gemini-3.5-flash-lite` | Nonsecret | Supported models in [Gemini API documentation](https://ai.google.dev/gemini-api/docs/models) | Original P17 / roadmap P18 |

See the [production deployment guide](production-deployment-guide.md) for
host-neutral provisioning, URL consistency, secret generation, backup,
monitoring, CI/release and launch checks.

## Provisioning sequence

- Locally use `client/.env.local` and `server/.env` if needed. In hosted environments use separate deployment settings and a secrets manager. Never commit values, print them in errors or put private settings under `NEXT_PUBLIC_`. Rebuild Next after public configuration changes.
- Use separate Atlas environments with scoped accounts, network rules for server egress, TLS and a named database in the URI. Validate the path, never silently choose a fallback database. P04 requires the canonical Express origin without a trailing slash. Use HTTPS outside localhost or loopback. The public API base is this origin plus `/api`, also the JWT audience. The verifier derives the JWKS URL from the issuer. No separate JWT variables are needed. Keep the same high-entropy secret across instances, at least 32 characters with 12 distinct characters. The Next.js server needs only the public API base. Set CLIENT_ORIGIN to the browser origin. P05 uses the ImgBB account API key only on Express. Set IMGBB_API_KEY in the ignored server file or secret manager, then restart. Missing or blank disables uploads with HTTP 503. See the [setup instructions](../README.md).
- Keep `TRUST_PROXY_HOPS=0` unless the exact reverse-proxy chain has been confirmed. A positive value must match the path to Express, and network controls must prevent clients from bypassing the trusted ingress and supplying their own forwarded headers. The default Express rate-limit memory store and Gemini daily ceiling are per process; multi-replica deployments require shared rate-limit/quota enforcement. Configure HSTS at the confirmed HTTPS-terminating ingress; the application does not assume a hostname or TLS topology.
- Use sandbox for development and verification. Original P17 (roadmap P18) uses a separate Google AI Studio project and spending limits.
- To enable the Original P17 (roadmap P18) donation-education assistant locally, create a key in [Google AI Studio](https://aistudio.google.com/app/apikey), then set `GEMINI_API_KEY` in the ignored `server/.env`. Optionally set `GEMINI_MODEL`; it defaults to the stable, cost-efficient `gemini-3.5-flash-lite` model. Restart Express after changing either value. Keep the key server-only; never use a `NEXT_PUBLIC_` name. The key is optional for API startup: without it, donation questions requiring a provider receive an explicit safe unavailable response and retry guidance; fixed local safety/out-of-scope responses remain available. Configure a separate production project, spend limit and alert, and provision the key through the hosting platform's secret manager. The application additionally caps provider calls at 500 per UTC day per process; this resets on restart and is not shared across replicas. Public chat is rate-limited per IP. Automated tests mock the SDK and do not require this key.
- P20 verify host-injected values without dumping them. Fail configuration checks on missing required settings at the owning phase. Provide a controlled unavailable state for optional provider outages. Rotate exposed keys, reissue affected sessions and retest. See [security plan](security-plan.md).

## Master data provisioning (P08.5)

No new variables. The server seed reads the existing secret MONGODB_URI including the database path, using server/.env locally. Grant the provisioning identity write and index creation access to the three master collections. Runtime master reads need only read access. The browser uses the existing public NEXT_PUBLIC_API_URL. Keep the seed folder out of the public web root.

### P15 sandbox setup

Register a [sandbox store](https://developer.sslcommerz.com/registration/) and use only its paired ID and password in the server secret environment. Leave both blank to disable initiation (503). Partial credentials or invalid mode stop startup. Never prefix credentials with NEXT_PUBLIC_. Use a dedicated test MongoDB database with index privileges.

The Express origin `BETTER_AUTH_URL` supplies `/api/funding/return/success`, `/fail` and `/cancel` under the same return prefix. The browser redirects to `CLIENT_ORIGIN/funding`. Set reachable HTTPS origins for deployed testing, keeping the JWT issuer and public client API base aligned. Local HTTP loopback is for development only. No separate callback variables are needed. Start the configured test deployment with `npm run dev`. Sign in, open Funding and use sandbox checkout only. Never enable live funding before verified settlement.

P16.2 verified direct Sandbox session initialization without a database write or payment. With `SSLCOMMERZ_IS_LIVE=false`, the configured paired Sandbox credentials initialized a session when the app sent empty `cus_add1`, `cus_city`, `cus_postcode` and `cus_country` parameter values. Omitting these keys returned a failed field response. This test used synthetic customer values and did not verify settlement, callbacks or Live credentials.

### P16 IPN setup

Expose the Express origin over public HTTPS for sandbox testing. Localhost alone cannot receive external notifications. Set BETTER_AUTH_URL to that origin, CLIENT_ORIGIN to the browser origin and align the public API base. In the [Sandbox Merchant Panel](https://developer.sslcommerz.com/index.html), select My Stores → IPN Settings for the corresponding store, enable the listener, enter the public Express origin followed by `/api/funding/ipn` and save. The session initiation form also supplies this ipn_url. Allow provider POSTs without browser authentication and keep query strings out of proxy logs.

`SSLCOMMERZ_IS_LIVE=false` uses `https://sandbox.sslcommerz.com`; explicit true uses `https://securepay.sslcommerz.com` and requires production HTTPS. The application uses the same two variable names in either mode, so each deployment must supply the matching Sandbox or Live Store ID/password pair. Changing the mode does not select or transform credentials; never enable Live while Sandbox credentials remain configured, or switch stores in place while payments are pending. Both modes use `/validator/api/validationserverAPI.php` and `/validator/api/merchantTransIDvalidationAPI.php`. Test the public callback and matching receipt on a dedicated Sandbox deployment before Live use.

### P16.7 isolated local payment diagnostics

Reuse the existing Atlas credentials locally in the ignored `server/.env.payment-test`. Change only the database path to `risklife_payment_test`, preserving the encoded authority and query options byte for byte. Keep the file owner-only. It must set `PAYMENT_DIAGNOSTIC_MODE=true`, `NODE_ENV=development`, `PORT=4100`, `CLIENT_ORIGIN=http://localhost:3100`, `BETTER_AUTH_URL=http://localhost:4100`, the explicitly named `risklife_payment_test` in `MONGODB_URI`, a new local `BETTER_AUTH_SECRET`, paired Sandbox credentials, and `SSLCOMMERZ_IS_LIVE=false`. Do not copy records or modify `server/.env` or deployment settings.

Diagnostic mode is rejected before MongoClient construction unless the database, non-production mode, explicit Sandbox credentials, backend port and local origins match. Run the server directly with `node --watch --env-file=.env.payment-test src/server.ts` from `server/`; do not use the normal `npm run dev` server configuration. To preserve an existing Next dev server and `.next` state, run the client from a separate source copy with its own dependency/output directory, set only the client process `NEXT_PUBLIC_API_URL=http://localhost:4100/api`, and bind it to port 3100. Never point the existing client instance at an existing shared payment. The startup guard does not itself verify Atlas user permissions; if Atlas denies access, stop and report the permission issue. Never fall back to another database, broaden permissions or disable the guard.
