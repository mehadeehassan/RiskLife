# Environment variables

The API requires server-only `MONGODB_URI` at startup. Use an explicit 1–63 character database path with ASCII letters, digits, hyphens or underscores. The system databases admin, local and config are rejected. See [local setup](../README.md) and the [server example](../server/.env.example). `PORT` and `CLIENT_ORIGIN` default locally. Set the deployed origin and platform port when hosting. The [client example](../client/.env.example) contains only a public reservation. Later-phase settings are inactive.

| Exact name | Application | Purpose | Exposure | Obtain from | First use |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | Client | Absolute API base including `/api`, locally `http://localhost:4000/api` | Public, build time | Express deployment URL | P04 |
| `PORT` | Server | Listening port, default 4000 | Nonsecret server | Host runtime or local default | Setup, retain |
| `CLIENT_ORIGIN` | Server | Exact Next origin, locally `http://localhost:3000`, trusted browser and return destination | Public, server config | Frontend host | Setup, extend P04 |
| `MONGODB_URI` | Server | Atlas driver URI including database name `risklife` or isolated test name in path | Secret | Atlas Connect → Drivers, scoped database user | P03 |
| `BETTER_AUTH_URL` | Server | Canonical external Express origin, locally `http://localhost:4000`. Derive `/api/auth`, issuer, API audience and callback base | Public, server config | API host | P04 |
| `BETTER_AUTH_SECRET` | Server | Protect Better Auth sessions and key material | Secret | Secure generator following pinned Better Auth guidance | P04 |
| `JWT_SECRET` | Server | Existing reserved placeholder, leave unset. Asymmetric JWT plugin uses managed keys | Secret if ever used | None required | P04 decision only |
| `IMGBB_API_KEY` | Server | Proxy validated avatar uploads | Secret | [ImgBB developer account](https://api.imgbb.com/) | P05 |
| `SSLCOMMERZ_STORE_ID` | Server | Select merchant account | Private merchant identifier | Matching sandbox or live merchant panel | P15 |
| `SSLCOMMERZ_STORE_PASSWORD` | Server | Initiation and validation credentials | Secret | Same merchant account | P15 |
| `SSLCOMMERZ_IS_LIVE` | Server | Select approved gateway host and credential set | Nonsecret server | Operator, literal false for sandbox or true after approval | P15 |
| `OPENAI_API_KEY` | Server | Project-scoped education calls | Secret | [OpenAI project keys](https://platform.openai.com/api-keys) | P18 |

## Provisioning sequence

- Locally use `client/.env.local` and `server/.env` if needed. In hosted environments use separate deployment settings and a secrets manager. Never commit values, print them in errors or put private settings under `NEXT_PUBLIC_`. Rebuild Next after public configuration changes.
- Use separate Atlas environments with scoped accounts, network rules for server egress, TLS and a named database in the URI. Validate the path, never silently choose a fallback database. P04 ensure the browser API URL and public server origin agree, configure HTTPS, trusted origins and the adapter. P05 register ImgBB access and restrict image sources.
- P15 obtain sandbox credentials, configure reachable HTTPS returns and IPN under the canonical server origin. Parse the mode explicitly, never by string truthiness. P16 verify settlement before requesting live access. Switch hosts, credentials and merchant callbacks together only after approval. P18 isolate OpenAI projects and spending limits.
- P20 verify host-injected values without dumping them. Fail configuration checks on missing required settings at the owning phase. Provide a controlled unavailable state for optional provider outages. Rotate exposed keys, reissue affected sessions and retest. See [security plan](security-plan.md).
