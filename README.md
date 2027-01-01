# Feel

**Alt + right-click any element in your React app and see the whole stack behind it** —
down to the line of code, the API route, the backend handler, the SQL and the tables.

[![CI](https://github.com/Nirbhay71/Feel-your-project/actions/workflows/ci.yml/badge.svg)](https://github.com/Nirbhay71/Feel-your-project/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@feel-dev/vite-plugin)](https://www.npmjs.com/package/@feel-dev/vite-plugin)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Works with **React on Vite or Next.js**, **Express**, **Postgres, MySQL, MariaDB or SQLite**, **Prisma**, **Drizzle** and **Supabase REST requests**.
Dev only, two-minute setup, nothing added to production.

![Feel demo: Alt + right-click a page, then follow the data flow from the component to the API and backend handler](docs/demo.gif)

## Why

More and more apps are generated or "vibe coded" — with Cursor, Claude Code, v0, Bolt.
They work, but nobody quite knows what happens under the hood. Feel answers
"where does *this* come from?" for any piece of UI, without reading the whole codebase:

```
The "Sales this week" chart (from the demo app)
  component   Dashboard › SalesChart                     SalesChart.jsx:11
  frontend    ⇢ @tanstack/react-query ⇢ fetchSales        api.js:13
  API         GET /api/sales
  backend     inline handler                             server/routes/sales.js:7
  SQL         SELECT … FROM orders …                     sales.js:8 · 10 ms · 7 rows
  tables      orders → users, products · ← notifications · changed 2m ago
```

Every step opens the actual code. Calls a component *could* make but hasn't yet
(buttons nobody clicked) show up too, found from the code alone.

## What you get

- **Component chain** from React's own tree, with the exact JSX line of each usage
- **Data flow** per component, as a list or a swimlane lineage graph: frontend functions → API route →
  backend handler → SQL queries → tables → related tables, with **live search**, **N+1 warnings**,
  **light / monochrome dark mode**, a **panel width slider**, and **Open in new tab ↗**
- **Code viewer** at every step, and "Open in editor"
- **Possible calls**: static analysis of calls not made yet (dashed in the graph)
- **ORMs**: Prisma and Drizzle queries show their SQL, tables and the line in your code
  that asked for them — also for calls not made yet
- **Database view** (Postgres, MySQL, MariaDB, SQLite): columns, defaults, keys, indexes, foreign keys both ways, and —
  opt-in, Postgres only — every change, linked to the request and component that caused it
- **Dev only**: nothing is added to production builds

## Quick start

### Automatic setup

From your app or workspace root:

```bash
npx @feel-dev/init
```

The command detects React + Vite, Next.js 16+ App Router and an optional Express backend. It previews edits and installs for `npm`, `pnpm`, `yarn`, or `bun`, preserves existing config and saves backups. Use `--dry-run` to preview only, `--app apps/web --backend apps/api` to select workspace packages, or `--no-install` to run installation yourself (on Windows, running `pnpm` or `yarn` through a different runner falls back to printing the manual command). [Setup command details](packages/init/README.md).

After restarting the dev server, Alt + right-click a component and expand **Setup checks**. It reports agent availability, frontend compatibility, observed backend instrumentation and SQL, and an optional read-only Postgres connection check. No database connection is needed for component/API tracing.

### React + Vite

```bash
npm install -D @feel-dev/vite-plugin     # in your frontend
npm install -D @feel-dev/node            # in your backend
```

```js
// vite.config.js
import feel from '@feel-dev/vite-plugin';
export default defineConfig({
  plugins: [feel({ database: process.env.DATABASE_URL }), react()], // database is optional
});
```

```js
// first line of your server entry
import '@feel-dev/node/register';      // or: require('@feel-dev/node/register')
```

Run your app as usual, then **hold Alt** (outlines) and **Alt + right-click** (panel).
Full setup guide: [packages/vite-plugin/README.md](packages/vite-plugin/README.md).

### Next.js

```bash
npm install -D @feel-dev/next
```

```js
// next.config.mjs
import { withFeel } from '@feel-dev/next';
export default withFeel({ /* your config */ }, { database: process.env.DATABASE_URL });
```

```js
// instrumentation.js — route handlers' SQL
export async function register() {
  if (process.env.NODE_ENV === 'development' && process.env.NEXT_RUNTIME === 'nodejs') {
    await import('@feel-dev/next/register');
  }
}

// instrumentation-client.js — the browser side
import '@feel-dev/next/client';

// app/%5F%5Ffeel/[...path]/route.js — Feel's agent (the folder name is "__feel", escaped)
export { GET, POST } from '@feel-dev/next/agent';
```

Works with Turbopack (`next dev` on 16+, `next dev --turbopack` on 15.3+) and webpack (`next dev --webpack` on 16+, `next dev` on 15.3+).
Full guide: [packages/next/README.md](packages/next/README.md).

## Supported

| | |
|---|---|
| Frontend | React 19 (dev mode) on Vite — tested with Vite 7 and 8 — or on **Next.js** App Router (15.3+; Turbopack or webpack) |
| Data fetching | `fetch`, axios, `axios.create` instances (incl. interceptors), wrapper functions, custom hooks, API objects (`userApi.getAll()`), React Query, SWR |
| Supabase | Hosted `*.supabase.co`, local CLI (`:54321`), and configurable custom hosts: `/rest/v1/<table>` (operations, columns, filters) and `/rest/v1/rpc/<fn>` calls in List and Graph; table details with a connection to the same Postgres database |
| Imports | relative, Vite `resolve.alias`, tsconfig/jsconfig `paths` + `baseUrl`, `package.json` `"imports"` |
| Backend | Express 4 and 5 — ES modules or CommonJS, routers, `app.use` mounts, controllers; Next.js Route Handlers (`app/**/route.ts`), Server Actions (`'use server'`) and Pages Router API routes (`pages/api/**`) |
| Database | Postgres: queries per request, tables, structure, defaults, indexes, change history — through `pg`, **Prisma** (7, or 6 with `@prisma/adapter-pg`) or **Drizzle** (`drizzle-orm/node-postgres`) |
| | **MySQL / MariaDB**: queries per request, tables, structure, defaults, indexes, timing and the line in your code — through `mysql2` (callbacks or `mysql2/promise`, pools, `getConnection`, transactions, prepared statements), `mysql` (callbacks and events, pools, `getConnection`, pool clusters, transactions), `mariadb` (its promise API: pools, `getConnection`, `batch`, `queryStream`, transactions, prepared statements) or **Drizzle** (`drizzle-orm/mysql2`) |
| | **SQLite**: queries per request, read-only table view (`file:` / `sqlite:` URLs with `better-sqlite3`), static `db.prepare()` / `db.exec()` detection, timing, rows and the line in your code — through `better-sqlite3` (`.all()`, `.get()`, `.run()`, `.iterate()`, `db.exec()`, transactions), `@libsql/client`, or **Drizzle** (`drizzle-orm/better-sqlite3`, `drizzle-orm/libsql`) |
| Other ORMs on `pg` | Knex, Sequelize, TypeORM, …: SQL and tables per request; the line in your code when the ORM keeps it on the stack |
| Layout | frontend and backend in one folder or side by side (`client/` + `server/`) |

## Not yet

- **Prisma's Rust engine** (Prisma 6 and older without a driver adapter) — its queries don't go through `pg`
- **MySQL change history** — the table view shows columns, keys and foreign keys, but recording changes is Postgres only
- **Other MySQL paths**: `mariadb/callback` and Prisma on MySQL; mysql2's `PoolCluster` is best effort (a query's line may be missing)
- **SQLite change history**, and other SQLite drivers (`sqlite3`, `bun:sqlite`; `node:sqlite` is opt-in via `FEEL_NODE_SQLITE=1`)
- **Next.js beyond Route Handlers and Server Actions**: data fetched inside Server Components, `middleware.ts` / `proxy.ts`, the edge runtime, `output: 'export'`, and Next before 15.3 (Server Components still get their DOM tags; a Server Component that renders a client one isn't in its chain)
- Create React App, Vue, Svelte — Feel needs React on Vite or Next.js today
- **Supabase static detection**: static `.from()` / `.rpc()` analysis without runtime requests
- React 18 and older show a simpler, DOM-based component chain

Want one of these? See [CONTRIBUTING.md](CONTRIBUTING.md) — PRs very welcome.

## How it works

| Package | Runs in | Does |
|---|---|---|
| [`@feel-dev/vite-plugin`](packages/vite-plugin) | Vite | tags every JSX element with its file:line, tags components, injects the client |
| [`@feel-dev/next`](packages/next) | Next.js | the same for Next (a loader for Turbopack and webpack), wraps route handlers and Server Actions, serves the agent from a route |
| [`@feel-dev/client`](packages/client) | browser | Alt + right-click, React fiber chain, captures fetch/XHR/axios with stack traces, the panel |
| [`@feel-dev/agent`](packages/agent) | Vite / Next dev server | maps stacks through sourcemaps, builds the call graph, static analysis, reads Postgres / MySQL / SQLite |
| [`@feel-dev/node`](packages/node) | your backend | reports the Express route, Next route handler or Server Action, the handler and SQL of each request (raw `pg`/`mysql2`/`mysql`/`mariadb`/`better-sqlite3`/`@libsql/client`, Prisma, Drizzle) in a response header |

## Try the demo

### Next.js, Drizzle and PostgreSQL

```bash
npm install
npm run db
npm run demo:next
```

Open http://localhost:3000. **Alt + right-click** a product row to follow the
component through the frontend fetch helper, Route Handler, Drizzle query and
`products` table. Select **Count products**, then **Alt + right-click** that
button to inspect the read-only Server Action and its SQL.

The Next.js demo uses the same seeded PostgreSQL database on port 5433 as the
Vite demo. Set `DATABASE_URL` in `demo-next/.env.local` to override the connection.
Run `npm run demo:next -- --webpack` to try webpack.

### React, Vite and Express

```bash
npm install
npm run db      # Postgres in Docker on :5433
npm run demo    # API :3001 + app :5173
```

## Troubleshooting

**Graph mode looks empty or incomplete.** Interact with the selected component, or select a parent in the component chain. Graph mode shows the component even when no calls are detected. Static analysis follows callbacks returned by a custom context hook when its module contains one clear provider with an object-literal value. Dynamic values, multiple providers and context/provider definitions split across modules may remain unresolved.

**The agent is unavailable or table details do not load.** Check the dev server and use **Retry** if analysis failed. Table details load separately from the graph; a slow or unreachable database does not hide the data flow. A database connection is optional for component, request, handler and SQL nodes.

**`npm install` reports `ERESOLVE` for Next.js.** `@feel-dev/next` needs Next.js 15.3 or newer.
Upgrade the app with `npx @next/codemod@canary upgrade latest`, then install again.

**Alt + right-click does nothing.** Feel runs in development with React 19. In Vite, put `feel()`
before `react()` in the plugins list. In Next.js, use `next dev` and include the `withFeel` config,
`instrumentation-client.js`, and the `app/%5F%5Ffeel/[...path]/route.js` route.

**The Next.js agent route returns 403.** Requests from another device need its IP in
`allowedAddresses`; a non-local host may also need `allowedHosts` or Next.js `allowedDevOrigins`.

**The Next.js agent route returns 404.** Feel only serves the route under `next dev`. Check that
`app/%5F%5Ffeel/[...path]/route.js` exports `GET` and `POST` from `@feel-dev/next/agent`.

**No SQL in the panel (Express backend).** Put `import '@feel-dev/node/register';`
(or `require('@feel-dev/node/register');` for CommonJS) as the first import in your server
entry file, before anything that loads `pg`, `mysql2`, `mysql`, `mariadb`, `better-sqlite3` or `@libsql/client`. Restart the dev server afterward.

**SQL is missing for Prisma.** Prisma 6 and older need a driver adapter for Feel to see Postgres
queries, such as `@prisma/adapter-pg`. Prisma's Rust engine does not send queries through `pg`.

## Tried it? Tell me

Feel is young, and every real app finds something new. If you tried it — whether it
worked or not — please [open an issue](https://github.com/Nirbhay71/Feel-your-project/issues/new)
with your stack (Vite or Next, Express version, database, ORM). A star helps others find it.

## Contributing & security

- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, code layout, tests
- [SECURITY.md](SECURITY.md) — what Feel can access, and how to report issues privately

## License

[MIT](LICENSE)
