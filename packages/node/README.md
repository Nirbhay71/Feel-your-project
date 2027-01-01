# @feel-dev/node

Backend half of Feel (setup guide: `@feel-dev/vite-plugin`, or `@feel-dev/next` for Next.js). Tells the browser, for every request:

- which **Express route and handler** answered it (file and line where it was registered) —
  or which **Next.js route handler** or **Server Action** (wrapped by `@feel-dev/next`'s loader)
- which **SQL queries** it ran through `pg`, and the line in your code that sent each one —
  also when an ORM sends them: **Prisma** (7, or 6 with `@prisma/adapter-pg`), **Drizzle**
  (`drizzle-orm/node-postgres`), and Knex, Sequelize, TypeORM, … on `pg`
- the same for **MySQL / MariaDB** through `mysql2` — callbacks or `mysql2/promise`, pools,
  `getConnection()`, transactions, `connection.prepare()` statements — and **Drizzle** (`drizzle-orm/mysql2`). `PoolCluster` is
  best effort: its queries show up, but the line may be missing
- the same for `mysql`, the older driver (2.x) — callbacks and events, pools, `getConnection()`, pool clusters,
  transactions, `.stream()`. Before 2.4, `pool.query()` shows up without
  its line, and BEGIN / COMMIT / ROLLBACK don't show
- the same for `mariadb`, MariaDB's own connector (3.0 and later, the promise API) — pools, `getConnection()`,
  `createConnection()`, pool clusters, `batch()`, `queryStream()`, transactions, prepared statements.
  `mariadb/callback` isn't covered
- the same for **SQLite** through `better-sqlite3` (`.all()`, `.get()`, `.run()`, `.iterate()`, `db.exec()`,
  transactions), `@libsql/client` (`execute()`, `batch()`, `executeMultiple()`, transactions without their
  BEGIN / COMMIT), and Node's built-in `node:sqlite` (opt-in via `FEEL_NODE_SQLITE=1` or `instrumentNodeSqlite`) — and **Drizzle** (`drizzle-orm/better-sqlite3`, `drizzle-orm/libsql`)
- a request id, which Postgres change tracking uses to link row changes back to the request
  (MySQL and SQLite connections aren't tagged — no extra SQL is sent, since change history is Postgres only)

## Use

First line of your server entry file:

```js
import '@feel-dev/node/register';        // ES modules
require('@feel-dev/node/register');      // CommonJS (Node 20.19+)
```

Express, `pg`, `mysql2`, `mysql`, `mariadb`, `better-sqlite3`, `@libsql/client` and Drizzle are patched only if they're installed. Does nothing when `NODE_ENV=production`.

## ORMs

Nothing to configure — ORMs that talk to Postgres through `pg`, or to MySQL through `mysql2`,
or Drizzle on SQLite, are picked up automatically.

- **Prisma** sends each query many awaits away from your code. Feel follows Node's async
  stack frames back to your `prisma.user.findMany()` line. Batch transactions
  (`prisma.$transaction([…])`) run on their own connection, so their queries show the SQL
  and tables, marked "ORM", without a line.
- **Drizzle** queries are lazy: `db.select().from(users)` builds the query, `await` sends it
  later from an empty stack. Feel notes the line when you call `db.select()` / `db.insert()` /
  `db.query.users.findMany()` / … and hands it to the query when it runs.
- **Other ORMs on `pg`** show their SQL and tables; the line is found when the ORM keeps your
  code on the async stack, otherwise the query is marked "ORM".

## How it reports

A response header, read by the Feel browser panel:

```
X-Feel-Route: {"id":"…","method":"GET","path":"/api/stats","handlers":[…],"queries":[…]}
```

`Access-Control-Expose-Headers` is set too, so it also works when the API is on another origin.
Very long query lists are trimmed to keep the header small (under 12 KB): each query's SQL is
shortened first, then the last queries are left out and the panel says how many.
