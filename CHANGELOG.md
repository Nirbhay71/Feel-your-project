# Changelog

## Unreleased

- **Server Actions in Next.js**: a request that runs a `'use server'` function
  shows the action with its file and line, its SQL and its tables, under the
  component whose form sent it or that refers to the action. Actions that
  haven't run yet show as possible calls.
- **`mysql`**, the older callback driver (2.x): SQL, tables, timing, rows and
  the line in your code for connections, pools, `getConnection()`, pool
  clusters, transactions and `.stream()`.
- **`mariadb`**, MariaDB's own connector (3.0 and later, the promise API): SQL,
  tables, timing, rows and the line in your code for pools, `getConnection()`,
  `batch()`, `queryStream()`, transactions and prepared statements.

## 0.3.1 — 2027-01-01

- **`@feel-dev/init`**: normalize `bin` path (`bin/feel-init.js`) and enforce LF
  line endings on `bin/feel-init.js` via `.gitattributes` so `npx @feel-dev/init`
  works on Linux and macOS.

## 0.3.0 — 2027-01-01

A major release with a redesigned swimlane lineage UI, SQLite table view &
static/runtime additions, N+1 warnings, Data Flow search, expanded Supabase
support, and `@feel-dev/init`.

### Added

- **Redesigned UI**: airy light mode (default) with dotted canvas grid
  (`Dots` / `Plain` toggle), pure black/white monochrome dark mode toggle (no
  blue tint, persisted in `localStorage`, Shiki switches between `github-light`
  and `min-dark`), vertical swimlane columns with headers, floating category
  badges on rounded cards, orthogonal rounded step connectors, and capsule edge
  pill labels (`read`, `write`, `fk`, `static`).
- **Panel width slider**: resizable inspector (`420px` up to viewport width),
  persisted in `localStorage` (`feel:panelWidth`), re-fitting graph zoom live.
- **Working "New tab ↗" pop-out viewer**: opens a same-origin tab with live
  `/__feel/*` navigation, split height slider, Light/Dark monochrome toggle,
  List/Graph canvas, filter, zoom, code (via opener's Shiki bridge), and table
  schema/defaults/indexes.
- **SQLite table view & static analysis**: read-only inspection for `file:` /
  `sqlite:` URLs (via lazily loaded `better-sqlite3`), static detection for
  `db.prepare('SQL')`, `db.exec('SQL')`, and module-level prepared statements.
- **Opt-in `node:sqlite` instrumentation**: `instrumentNodeSqlite` for Node
  22.5+ built-in `DatabaseSync` / `StatementSync` (opt-in via
  `FEEL_NODE_SQLITE=1` in `@feel-dev/node/register`).
- **Table view defaults & indexes**: displays column `default` values and an
  `INDEXES` section (`PK` / `UNIQUE` badges) for Postgres and MySQL / MariaDB.
- **N+1 / duplicate SQL warnings**: flags SQL patterns repeated `>= 3` times in
  a single request with an `N+1 ×N` badge in List view and warning styling in
  Graph view.
- **Data Flow search filter**: live filter across methods, URLs, handlers, SQL,
  tables, frontend frames, and Supabase calls in both List and Graph views.
- **Supabase RPC, local CLI & custom hosts**: parses `/rest/v1/rpc/<fn>` calls,
  recognizes local Supabase (`:54321`), and accepts custom hosts via
  `globalThis.__FEEL_SUPABASE_HOSTS__`.
- **`@feel-dev/init` package managers & options**: supports `pnpm`, `yarn`,
  `bun`, and `npm` dev-dependency installs plus `--app=path` / `--backend=path`
  syntax, reading its own version dynamically.
- **SQLite at runtime**: `better-sqlite3`, `@libsql/client` and Drizzle on either show
  SQL, tables, timing, rows and the line in your code for every query a request runs.
- Tables are found in SQL with `@name` / `$name` placeholders and in
  `INSERT OR …` / `UPDATE OR …` statements.
- **MySQL / MariaDB table view**: `feel({ database: 'mysql://…' })` shows columns,
  primary key and foreign keys in both directions. Setup checks probe the
  connection. Change history stays Postgres-only.
- Exclude Feel's own client frames when Vite serves workspace packages through
  `/@fs/` URLs, keeping runtime requests connected to their component graphs on Linux.
- Added `@feel-dev/init`: stack/workspace detection, preview and confirmation,
  safe config/instrumentation edits, backups, dry runs and repeat-run protection.
- Added **Setup checks** to the panel: agent, React compatibility, observed
  backend metadata and SQL, Prisma engine limitations, and a read-only database probe.
- Vite pre-bundles the optional Axios integration to prevent a startup reload
  from discarding captured requests. Browser checks use a fresh cache and save
  screenshots and request/frame summaries for failed CI jobs.
- Graph mode renders immediately and loads optional table details afterward,
  with bounded agent and database waits. Analysis failures show a retry action.
- Supabase table requests (including count-only HEAD reads) and requests without
  backend instrumentation remain visible in Graph mode.
- Static analysis follows destructured callbacks from custom context hooks to
  a single provider defined in the same module, including renamed hooks and callbacks.
- Empty graphs retain the selected component and explain detection limits.
- CI runs Chromium checks for graph visibility, slow/offline table details,
  mode switching, retry recovery and Supabase table links without a database.
- Local HTTP tests avoid browser-style blocked-port restrictions. Compatible
  dependency updates address the findings reported by npm audit.
- MySQL prepared statements made with `connection.prepare()` now record SQL,
  caller location, timing and row counts through callback and promise APIs.
  Cached statements are patched once, including across pooled requests.

## 0.2.0 — "Sixth Sense"

Feel now sees through ORMs, and works in Next.js.

### Added

- **Prisma** (7, or 6 with `@prisma/adapter-pg`): SQL, tables, timing and the
  `prisma.user.findMany()` line in your code for every query a request runs.
- **Drizzle** (`drizzle-orm/node-postgres`): the same, including lazy queries
  (`await db.select().from(users)`), `Promise.all`, transactions and
  `db.query.users.findMany()`. CommonJS and ES modules.
- **Other ORMs on `pg`** (Knex, Sequelize, TypeORM, …): their SQL and tables now
  show up per request instead of being dropped. Queries without a line in your
  code are marked "ORM" and open the route's handler.
- **Possible calls for ORMs**: routes nobody has called yet show their Prisma
  and Drizzle queries and tables, found from code alone — Prisma models mapped
  to tables through `schema.prisma` (incl. `@@map`), Drizzle tables through
  `pgTable('name')` / `mysqlTable` / `sqliteTable`, re-exports and
  `drizzle(…, { schema })`.
- **MySQL / MariaDB** via `mysql2` (callbacks, `mysql2/promise`, pools,
  `getConnection()`, transactions) and `drizzle-orm/mysql2`: SQL, tables,
  timing, rows and the line in your code for every query a request runs.
  Tables are found in MySQL SQL too — backticks, `?` placeholders,
  `INSERT IGNORE`, `REPLACE`, `ON DUPLICATE KEY UPDATE`, `LIMIT 10, 20`,
  `STRAIGHT_JOIN`, multi-table `UPDATE` / `DELETE`.
  Possible calls list `pool.execute('SQL')` and `CALL …`. The table view
  stays Postgres-only; prepared statements made with `connection.prepare()`
  aren't recorded yet; `PoolCluster` is best effort (the line may be missing).

- **Next.js** (App Router, 16+; Turbopack and `next dev --webpack`) through the
  new `@feel-dev/next`: `withFeel(nextConfig)` plus `instrumentation.js`,
  `instrumentation-client.js` and a one-line agent route. DOM tags and the
  component chain for client and Server Components, browser requests mapped
  through Next's sourcemaps, Route Handlers (`app/**/route.ts`) and Pages
  Router API routes with their SQL and the line that sent it, and possible
  calls to route files (`[id]` → `:id`, `[...slug]` → `*`, `(group)` folders
  left out). Works with a `basePath` and with strict TypeScript (types
  included), and keeps its lines through hot reloads. The agent route
  answers only under `next dev`, only to connections from this machine
  (`next dev` listens on the whole network: another machine gets 403 whatever
  `Host` it sends, unless listed in `allowedAddresses`), only for this
  machine's host names (DNS rebinding) and only to the app's own page.
  With an older Next, `withFeel` warns and leaves the config alone.

### Changed

- The JSX tagging moved from the Vite plugin into `@feel-dev/agent`
  (`tagJsx`), shared with `@feel-dev/next`. Output for Vite is unchanged.
- Possible calls: a catch-all route (`app.get('*')`, the usual SPA
  fallback) no longer wins over a specific one, and a URL built on a base
  that may be empty (`${BASE}/api/x`) still finds its route.
- The agent never reads build output (`.next`, `dist`, `build`, `.vite`,
  `coverage`, `.svelte-kit`, `.turbo`) and refuses requests a browser marks
  `Sec-Fetch-Site: cross-site`.
- `.ts` files are parsed without JSX, so old-style casts (`<User>data`) work.

- `@feel-dev/node` follows async stack frames to find the line in your code
  that sent a query.
- The `X-Feel-Route` header stays under 12 KB: with many long queries, each
  query's SQL is shortened, then the last queries are left out ("N more
  queries not shown" in the panel). Before, a big header could exceed Node's
  16 KB limit and break the request behind Vite's proxy.
- Table detection only reads the first 10,000 characters of a statement and
  stays fast on huge or unusual SQL.

### Fixed

- Callback-style `pg` queries (`pool.query(sql, cb)`, `pool.connect(cb)`):
  queries sent from inside a callback were missing, or landed in another
  request, because `pg` runs callbacks in the context of whoever opened the
  connection. Callbacks now run in their own request.

## 0.1.0

First release: component chain, API route, Express handler, SQL and tables per
request, possible calls, Postgres table view and change history.
