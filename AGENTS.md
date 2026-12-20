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

**Latest completed prompt** P01 · Requirements analysis and architecture. **Overall** Planning complete against the reviewed brief, 1 of 20 prompts completed. Product development pending. P02–P20 remain pending. Setup P00 is outside the count.

### P01 — Requirements and system architecture

- **Completed tasks** Created the seven linked specifications under `docs/` and linked them in `README.md`. Verified 45 requirement assignments, 20 prompt milestones, 34 API entries, 12 environment names and four diagrams. Added this root guide. No business features, endpoints or database changes. The static page and `GET /api/health` predate P01.
- **Technical decisions** Preserved the approved stack and workspace layout. Documented separate session and JWT checks, conditional request updates and verified payment settlement. No dependencies changed. For the single-guide correction, disabled Next.js agent file generation and automatic agent upgrade reminders in `client/next.config.ts` and removed the obsolete client guide exception in `.gitignore`.
- **Verification results** P01 passed `npm run lint`, `npm run typecheck`, `git diff --check`, staged checks, documentation audits and Mermaid rendering. The guide correction also passed `npm run build`, lint and typecheck. A duplicate `npm run dev` conflicted with existing listeners on 3000/4000. Both existing endpoints responded. An isolated `npm run dev` on 3001/4100 served the RiskLife page and healthy JSON without generating a client guide. No outstanding failures. External integrations remain unimplemented and untested.
- **Environment configuration** No variables added or changed. Server PORT and CLIENT_ORIGIN use nonsecret defaults. Client NEXT_PUBLIC_API_URL is a public reservation. Server integration credentials remain unconfigured. See the environment plan for classifications.
- **Git history** Architecture milestone `4087fa0c6c9676c869a45900fe3c679f79fd8ef6` — `document RiskLife requirements and system architecture`. Guide correction — `maintain a single RiskLife project guide and prompt history`. Resolve its hash using step 5.
- **Remaining work** P02 starts visual foundations and Bangladesh location data after P01. Check source licensing and data parity. Confirm the public assignment transcription matches the issuer edition and whether separate workspace links satisfy submission rules. No known P02 blocker or unresolved setup bug.
