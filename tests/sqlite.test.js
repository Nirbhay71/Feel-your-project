// SQLite through @feel-dev/node: the real better-sqlite3 and @libsql/client on
// in-memory databases, raw and through Drizzle. Each query must land in
// X-Feel-Route once, with the line of *your* code that ran it.
import { test } from 'node:test';
import { localFetch as fetch } from './helpers/http.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import express from 'express';
import Database from 'better-sqlite3';
import { createClient } from '@libsql/client';
import * as libsqlFile from '@libsql/client/sqlite3';
import * as libsqlHttp from '@libsql/client/http';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core';
import * as sqliteCore from 'drizzle-orm/sqlite-core';
import * as sqliteRelational from 'drizzle-orm/sqlite-core/query-builders/query';
import { instrumentExpress, instrumentBetterSqlite3, instrumentLibsql, instrumentDrizzle } from '../packages/node/src/index.js';

instrumentExpress(express);
instrumentBetterSqlite3(Database);
instrumentBetterSqlite3(Database); // twice is harmless
instrumentLibsql([libsqlFile, libsqlHttp]);
instrumentLibsql([libsqlFile, libsqlHttp]);
instrumentDrizzle({ dialects: [sqliteCore], relational: [sqliteRelational] });

// --- The app --------------------------------------------------------------------

const SCHEMA = 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)';
const SEED = "INSERT INTO users (name) VALUES ('Ada'), ('Grace'), ('Edsger')";

const sqlite = new Database(':memory:');
sqlite.exec(SCHEMA);
sqlite.exec(SEED);
const allUsers = sqlite.prepare('SELECT * FROM users'); // prepared once, at startup

const libsql = createClient({ url: ':memory:' });
await libsql.execute(SCHEMA);
await libsql.execute(SEED);

const users = sqliteTable('users', { id: integer('id').primaryKey(), name: text('name') });
const db = drizzle(sqlite, { schema: { users } });
const ldb = drizzleLibsql(libsql, { schema: { users } });

const app = express();
const route = (url, handler) =>
  app.get(url, async (req, res) => {
    try {
      res.json((await handler(req)) ?? null);
    } catch (err) {
      res.json({ message: err.message });
    }
  });

route('/all', () => allUsers.all()); // ALL
route('/get', () => sqlite.prepare('SELECT * FROM users WHERE id = ?').get(1)); // GET_ONE
route('/get-none', () => sqlite.prepare('SELECT * FROM users WHERE id = ?').get(99));
route('/run', () => sqlite.prepare('UPDATE users SET name = name').run()); // RUN
route('/exec', () => void sqlite.exec('DELETE FROM users WHERE id = 98; DELETE FROM users WHERE id = 99')); // EXEC
route('/modes', () => {
  const names = sqlite.prepare('SELECT name FROM users').pluck();
  return names.all(); // PLUCK
});
route('/iterate', () => {
  const names = [];
  for (const user of allUsers.iterate()) names.push(user.name); // ITERATE
  return names;
});
route('/iterate-break', () => {
  for (const user of allUsers.iterate()) return user.name;
});
route('/pragma', () => sqlite.pragma('user_version')); // PRAGMA
route('/transaction', () => {
  sqlite.transaction(() => { // TX_DEFINE
    sqlite.prepare('UPDATE users SET name = ? WHERE id = ?').run('Ada', 1); // TX_UPDATE
  })();
});
route('/bad-prepare', () => sqlite.prepare('SELECT * FROM nope').all()); // BAD_PREPARE
route('/bad-run', () => sqlite.prepare("INSERT INTO users (id, name) VALUES (1, 'x')").run()); // BAD_RUN
route('/bad-exec', () => sqlite.exec('DROP TABLE nope')); // BAD_EXEC
route('/many', () => {
  for (let i = 0; i < 60; i++) allUsers.all();
});
route('/parallel', async (req) => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  return sqlite.prepare(`SELECT '${req.query.id}'`).get();
});

route('/drizzle', async () => {
  const rows = await db.select().from(users).where(eq(users.id, 1)); // DRIZZLE_SELECT
  return rows;
});
route('/drizzle-sync', () => db.select().from(users).all()); // DRIZZLE_SYNC
route('/drizzle-parallel', async () => {
  await Promise.all([
    db.insert(users).values({ id: 50, name: 'Alan' }), // DRIZZLE_INSERT
    db.delete(users).where(eq(users.id, 50)), // DRIZZLE_DELETE
  ]);
});
route('/drizzle-relational', async () => {
  const rows = await db.query.users.findMany(); // DRIZZLE_RELATIONAL
  return rows;
});
route('/drizzle-transaction', () => {
  db.transaction((tx) => {
    tx.update(users).set({ name: 'Ada' }).where(eq(users.id, 1)).run(); // DRIZZLE_TX_UPDATE
  });
});

route('/libsql', async () => (await libsql.execute('SELECT * FROM users')).rows); // LIBSQL
route('/libsql-args', async () => {
  await libsql.execute({ sql: 'UPDATE users SET name = ? WHERE id = ?', args: ['Ada', 1] }); // LIBSQL_ARGS
});
route('/libsql-batch', async () => {
  await libsql.batch(['SELECT * FROM users', { sql: 'DELETE FROM users WHERE id = ?', args: [99] }, ['SELECT ?', [1]]], 'write'); // LIBSQL_BATCH
});
route('/libsql-multiple', () => libsql.executeMultiple('SELECT 1; SELECT 2')); // LIBSQL_MULTIPLE
route('/libsql-transaction', async () => {
  const tx = await libsql.transaction('write');
  await tx.execute('SELECT * FROM users'); // LIBSQL_TX
  await tx.commit();
});
route('/libsql-bad', () => libsql.execute('SELECT * FROM nope')); // LIBSQL_BAD
route('/libsql-drizzle', async () => {
  const rows = await ldb.select().from(users).where(eq(users.id, 1)); // LIBSQL_DRIZZLE
  return rows;
});
route('/libsql-drizzle-transaction', async () => {
  await ldb.transaction(async (tx) => {
    await tx.update(users).set({ name: 'Ada' }).where(eq(users.id, 1)); // LIBSQL_DRIZZLE_TX
  });
});
route('/libsql-remote-transaction', async () => {
  // Nobody listens on this port: the query fails, but is still recorded.
  const remote = createClient({ url: 'http://127.0.0.1:1' });
  const tx = await remote.transaction('write');
  await tx.execute('SELECT 1').finally(() => remote.close()); // LIBSQL_REMOTE
});

const THIS_FILE = fileURLToPath(import.meta.url);
const SOURCE = fs.readFileSync(THIS_FILE, 'utf8').split(/\r?\n/);
const lineOf = (marker) => SOURCE.findIndex((l) => l.endsWith(`// ${marker}`)) + 1;

const listening = app.listen(0);
async function request(url) {
  const res = await fetch(`http://127.0.0.1:${listening.address().port}${url}`);
  const body = await res.json();
  const { queries, truncated = 0 } = JSON.parse(decodeURIComponent(res.headers.get('x-feel-route')));
  return { queries, truncated, body };
}

// The one query a request ran, checked for its line and timing.
async function only(url, marker) {
  const { queries, body } = await request(url);
  assert.equal(queries.length, 1, `${url} records one query`);
  const [q] = queries;
  assert.equal(q.file, THIS_FILE, url);
  assert.equal(q.line, lineOf(marker), url);
  assert.equal(typeof q.duration, 'number', url);
  return { q, body };
}

// --- better-sqlite3 ---------------------------------------------------------------

test('better-sqlite3 .all(): SQL, line, timing and rows — also for a statement prepared at startup', async () => {
  const { q, body } = await only('/all', 'ALL');
  assert.equal(q.sql, 'SELECT * FROM users');
  assert.equal(q.rowCount, 3);
  assert.equal(q.error, null);
  assert.equal(body.length, 3);
});

test('better-sqlite3 .get(): one row or none', async () => {
  const { q, body } = await only('/get', 'GET_ONE');
  assert.equal(q.rowCount, 1);
  assert.equal(body.name, 'Ada');
  assert.equal((await request('/get-none')).queries[0].rowCount, 0);
});

test('better-sqlite3 .run(): rowCount is the number of rows changed', async () => {
  const { q, body } = await only('/run', 'RUN');
  assert.equal(q.rowCount, 3);
  assert.equal(body.changes, 3);
});

test('better-sqlite3 db.exec(): recorded as one entry', async () => {
  const { q } = await only('/exec', 'EXEC');
  assert.equal(q.sql, 'DELETE FROM users WHERE id = 98; DELETE FROM users WHERE id = 99');
  assert.equal(q.rowCount, null);
});

test('better-sqlite3 .pluck() keeps working and is recorded', async () => {
  const { body } = await only('/modes', 'PLUCK');
  assert.deepEqual(body, ['Ada', 'Grace', 'Edsger']);
});

test('better-sqlite3 .iterate(): rows are counted as they are read, also when the loop stops early', async () => {
  const { q, body } = await only('/iterate', 'ITERATE');
  assert.equal(q.rowCount, 3);
  assert.deepEqual(body, ['Ada', 'Grace', 'Edsger']);

  const early = await request('/iterate-break');
  assert.equal(early.queries[0].rowCount, 1);
  assert.equal((await request('/run')).body.changes, 3, 'the statement was closed');
});

test('better-sqlite3 db.pragma()', async () => {
  const { q } = await only('/pragma', 'PRAGMA');
  assert.equal(q.sql, 'PRAGMA user_version');
});

test('better-sqlite3 transaction: begin, statement and commit once each', async () => {
  const { queries } = await request('/transaction');
  assert.deepEqual(
    queries.map((q) => q.sql.split(' ')[0]),
    ['BEGIN', 'UPDATE', 'COMMIT'],
  );
  assert.equal(queries[1].line, lineOf('TX_UPDATE'));
});

test('better-sqlite3: errors are recorded, and the app still gets them', async () => {
  for (const [url, marker, message] of [
    ['/bad-prepare', 'BAD_PREPARE', /no such table: nope/], // SQLite reports this one while preparing
    ['/bad-run', 'BAD_RUN', /UNIQUE constraint failed/],
    ['/bad-exec', 'BAD_EXEC', /no such table: nope/],
  ]) {
    const { q, body } = await only(url, marker);
    assert.match(q.error, message);
    assert.equal(body.message, q.error);
  }
});

test('better-sqlite3: at most 50 queries per request, and none outside one', async () => {
  const { queries, truncated } = await request('/many');
  assert.equal(queries.length + truncated, 50);
  assert.equal(allUsers.all().length, 3);
});

test('better-sqlite3: parallel requests each get only their own queries', async () => {
  const ids = ['r0', 'r1', 'r2', 'r3'];
  const results = await Promise.all(ids.map((id) => request(`/parallel?id=${id}`)));
  results.forEach(({ queries }, n) => assert.deepEqual(queries.map((q) => q.sql), [`SELECT '${ids[n]}'`]));
});

test('better-sqlite3: a transaction before any other query is recorded too', async () => {
  // Needs a process where nothing has been prepared yet — and goes through
  // register.js, as a real app does (ES module imports).
  const script = `
    import '@feel-dev/node/register';
    import express from 'express';
    import Database from 'better-sqlite3';
    import { createClient } from '@libsql/client';
    const db = new Database(':memory:');
    const libsql = createClient({ url: ':memory:' });
    const app = express();
    app.get('/', async (req, res) => {
      db.transaction(() => {})();
      await libsql.execute('SELECT 7');
      res.end();
    });
    const server = app.listen(0, '127.0.0.1', async () => {
      await new Promise((resolve) => setTimeout(resolve, 200)); // ES copies are patched asynchronously
      const res = await fetch('http://127.0.0.1:' + server.address().port);
      const { queries } = JSON.parse(decodeURIComponent(res.headers.get('x-feel-route')));
      console.log(JSON.stringify(queries.map((q) => q.sql)));
      process.exit();
    });`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.dirname(THIS_FILE),
    env: { ...process.env, NODE_ENV: 'development' },
  });
  assert.deepEqual(JSON.parse(stdout), ['BEGIN', 'COMMIT', 'SELECT 7']);
});

// --- Drizzle (drizzle-orm/better-sqlite3) -----------------------------------------

test('drizzle on better-sqlite3: a lazy query gets the line that built it', async () => {
  const { q, body } = await only('/drizzle', 'DRIZZLE_SELECT');
  assert.match(q.sql, /^select .* from "users" where "users"\."id" = \?$/);
  assert.equal(q.rowCount, 1);
  assert.deepEqual(body, [{ id: 1, name: 'Ada' }]);
});

test('drizzle on better-sqlite3: .all() without await', async () => {
  const { q } = await only('/drizzle-sync', 'DRIZZLE_SYNC');
  assert.equal(q.rowCount, 3);
});

test('drizzle on better-sqlite3: queries awaited together each keep their own line', async () => {
  const { queries } = await request('/drizzle-parallel');
  assert.deepEqual(
    queries.map((q) => [q.sql.split(' ')[0], q.line, q.rowCount]),
    [
      ['insert', lineOf('DRIZZLE_INSERT'), 1],
      ['delete', lineOf('DRIZZLE_DELETE'), 1],
    ],
  );
});

test('drizzle on better-sqlite3: db.query.<table>.findMany()', async () => {
  const { q } = await only('/drizzle-relational', 'DRIZZLE_RELATIONAL');
  assert.match(q.sql, /from "users"/);
});

test('drizzle on better-sqlite3: transaction', async () => {
  const { queries } = await request('/drizzle-transaction');
  assert.deepEqual(
    queries.map((q) => q.sql.split(' ')[0].toLowerCase()),
    ['begin', 'update', 'commit'],
  );
  assert.equal(queries[1].line, lineOf('DRIZZLE_TX_UPDATE'));
});

// --- libsql, raw and through Drizzle ----------------------------------------------

test('libsql execute(): rows read or changed', async () => {
  const { q, body } = await only('/libsql', 'LIBSQL');
  assert.equal(q.sql, 'SELECT * FROM users');
  assert.equal(q.rowCount, 3);
  assert.equal(body.length, 3);
  const { q: update } = await only('/libsql-args', 'LIBSQL_ARGS');
  assert.equal(update.sql, 'UPDATE users SET name = ? WHERE id = ?');
  assert.equal(update.rowCount, 1);
});

test('libsql batch(): one entry per statement', async () => {
  const { queries } = await request('/libsql-batch');
  assert.deepEqual(
    queries.map((q) => [q.sql, q.line, q.rowCount]),
    [
      ['SELECT * FROM users', lineOf('LIBSQL_BATCH'), 3],
      ['DELETE FROM users WHERE id = ?', lineOf('LIBSQL_BATCH'), 0],
      ['SELECT ?', lineOf('LIBSQL_BATCH'), 1],
    ],
  );
});

test('libsql executeMultiple(), transactions and errors', async () => {
  const { q: multiple } = await only('/libsql-multiple', 'LIBSQL_MULTIPLE');
  assert.equal(multiple.sql, 'SELECT 1; SELECT 2');
  await only('/libsql-transaction', 'LIBSQL_TX');
  const { q, body } = await only('/libsql-bad', 'LIBSQL_BAD');
  assert.match(q.error, /no such table: nope/);
  assert.equal(body.message, q.error);
});

test('libsql remote transaction: execute() runs through batch(), but is recorded once', async () => {
  const { q } = await only('/libsql-remote-transaction', 'LIBSQL_REMOTE');
  assert.equal(q.sql, 'SELECT 1');
  assert.ok(q.error);
});

test('libsql synchronous throw records error and rethrows', async () => {
  const { instrumentLibsql } = await import('../packages/node/src/sqlite.js');
  const { als } = await import('../packages/node/src/context.js');
  class FakeClient {
    execute() {
      throw new Error('sync boom');
    }
  }
  instrumentLibsql([{ FakeClient }]);
  const client = new FakeClient();
  const ctx = { queries: [] };
  assert.throws(() => als.run(ctx, () => client.execute('SELECT 1')), /sync boom/);
  assert.equal(ctx.queries.length, 1);
  assert.equal(ctx.queries[0].error, 'sync boom');
  assert.equal(typeof ctx.queries[0].duration, 'number');
});

test('drizzle on libsql: the line that built the query, also in a transaction', async () => {
  const { q } = await only('/libsql-drizzle', 'LIBSQL_DRIZZLE');
  assert.match(q.sql, /^select .* from "users"/);
  assert.equal(q.rowCount, 1);
  await only('/libsql-drizzle-transaction', 'LIBSQL_DRIZZLE_TX');
});

test.after(async () => {
  await new Promise((resolve) => listening.close(resolve));
  sqlite.close();
  libsql.close();
});
