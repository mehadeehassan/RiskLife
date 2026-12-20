# RiskLife

RiskLife is a blood donation management platform. The frontend preview and Express health endpoint run locally without a database, accounts or API keys.

## Frontend preview

Run `npm run dev:client` and open [the development root](http://localhost:3000). Try the copyable color tokens, button variants, status badges, blood groups and linked Bangladesh selectors. Reset clears the local examples. The production root retains the static RiskLife page.

Use [semantic Tailwind tokens](client/src/app/globals.css) and the [shared controls](client/src/components/ui) for new screens. See the [Bangladesh data notes](client/src/data/README.md) for provenance and lookups. Run `node --test client/tests/locations.test.mjs` from the root for the offline reference checks.

## Implementation plan

Start with the [requirements matrix](docs/requirements-matrix.md) and [20-prompt roadmap](docs/development-roadmap.md). The proposed [architecture](docs/system-architecture.md), [data model](docs/database-design.md), [API](docs/api-specification.md), [security controls](docs/security-plan.md) and [environment settings](docs/environment-variables.md) describe future work.

## Quick start

Use Node.js 24 and npm 11 or newer. If you use nvm, run `nvm use` in this directory to select the version in `.nvmrc`.

Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open [the client](http://localhost:3000). Check [the API](http://localhost:5000/api/health) in a browser or a second terminal. The server defaults to 5000 when no port is configured. The existing example files select 4000 if copied.

```sh
curl -i http://localhost:5000/api/health
```

Expect HTTP 200 and `{"status":"ok"}`. This verifies that Express can answer requests. Press Ctrl+C in the development terminal to stop both apps.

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

The defaults work without local files. To customize them, copy the examples once and restart the apps after editing.

```sh
cp -n client/.env.example client/.env.local
cp -n server/.env.example server/.env
```

| Variable | Default or example | Use |
| --- | --- | --- |
| `PORT` | `5000` | Express listening port, overridden by the server example |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Browser origin allowed by CORS. Match the scheme, host and port of the client. |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api` | Public base URL reserved for future browser requests. Update it if the API port changes. |

Next.js loads `client/.env.local`. Values prefixed with `NEXT_PUBLIC_` are visible to browsers and must never contain secrets. Node loads `server/.env` when you run the API through npm. Keep credentials in the server environment and commit only the examples.

The [server example](server/.env.example) reserves commented settings for the native MongoDB driver, Better Auth, JWT, ImgBB, SSLCommerz and OpenAI. These services are inactive and require no setup.

## Project layout

- [client/src/app](client/src/app) contains the App Router layout, page and Tailwind v4 theme. [components.json](client/components.json) configures shadcn/ui. The alias `@/` points to `client/src/`.
- [server/src/app.ts](server/src/app.ts) assembles Express middleware and routes. [server.ts](server/src/server.ts) starts the listener. The health router lives in [modules/health](server/src/modules/health).
- The server runs TypeScript directly during development. Use `.ts` extensions in relative imports and `import type` for types. The production compiler rewrites relative imports to `.js`.
- The root [package.json](package.json) defines the workspaces and shared tools. Use npm from the root to maintain one [lockfile](package-lock.json). For workspace-specific packages, use `npm install <package> --workspace ./client` or `npm install <package> --workspace ./server`.
