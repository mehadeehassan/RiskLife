# RiskLife

RiskLife is a blood donation management platform. This initial workspace contains a static Next.js page and an Express health endpoint. Both run locally without a database, accounts or API keys.

## Quick start

Use Node.js 24 and npm 11 or newer. If you use nvm, run `nvm use` in this directory to select the version in `.nvmrc`.

Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open [the client](http://localhost:3000) to see the RiskLife page. Check [the API](http://localhost:4000/api/health) in a browser or a second terminal.

```sh
curl -i http://localhost:4000/api/health
```

Expect HTTP 200 and `{"status":"ok"}`. This verifies that Express can answer requests. Press Ctrl+C in the development terminal to stop both apps.

## Root commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the client and API together with automatic reloads |
| `npm run dev:client` | Start Next.js on port 3000 |
| `npm run dev:server` | Start Express on port 4000 |
| `npm run lint` | Run ESLint in both workspaces |
| `npm run typecheck` | Generate Next.js route types and type-check both workspaces |
| `npm run build` | Build the client into `apps/client/.next/` and compile the API into `apps/server/dist/` |

To test the production builds locally, stop the development servers, run `npm run build`, then run each command below in a separate terminal.

```sh
npm run start --workspace @risklife/client
npm run start --workspace @risklife/server
```

## Environment

The defaults work without local files. To customize them, copy the examples once and restart the apps after editing.

```sh
cp -n apps/client/.env.example apps/client/.env.local
cp -n apps/server/.env.example apps/server/.env
```

| Variable | Default or example | Use |
| --- | --- | --- |
| `PORT` | `4000` | Express listening port in the server environment |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Browser origin allowed by CORS. Match the scheme, host and port of the client. |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api` | Public base URL reserved for future browser requests. Update it if the API port changes. |

Next.js loads `apps/client/.env.local`. Values prefixed with `NEXT_PUBLIC_` are visible to browsers and must never contain secrets. Node loads `apps/server/.env` when you run the API through npm. Keep credentials in the server environment and commit only the examples.

The [server example](apps/server/.env.example) reserves commented settings for the native MongoDB driver, Better Auth, JWT, ImgBB, SSLCommerz and OpenAI. These services are inactive and require no setup.

## Project layout

- [apps/client/src/app](apps/client/src/app) contains the App Router layout, page and Tailwind v4 theme. [components.json](apps/client/components.json) configures shadcn/ui. The alias `@/` points to `apps/client/src/`.
- [apps/server/src/app.ts](apps/server/src/app.ts) assembles Express middleware and routes. [server.ts](apps/server/src/server.ts) starts the listener. The health router lives in [modules/health](apps/server/src/modules/health).
- The server runs TypeScript directly during development. Use `.ts` extensions in relative imports and `import type` for types. The production compiler rewrites relative imports to `.js`.
- The root [package.json](package.json) defines the workspaces and shared tools. Use npm from the root to maintain one [lockfile](package-lock.json). For workspace-specific packages, use `npm install <package> --workspace @risklife/client` or `npm install <package> --workspace @risklife/server`.
