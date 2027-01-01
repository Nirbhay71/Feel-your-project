// mariadb through @feel-dev/node, without a database: the real client talks to
// a tiny MySQL server on a free local port. mariadb 3.5+ ships two copies, one
// for import and one for require(); register.js, loaded first as in a real
// app, has to patch both. Each query must land in X-Feel-Route once, with the
// line of *your* code that asked for it.
import '../packages/node/src/register.js';
import { test } from 'node:test';
import { localFetch as fetch } from './helpers/http.js';
import { server, serverLog, config } from './helpers/mysql-server.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as imported from 'mariadb';
import { als } from '../packages/node/src/context.js';
import { instrumentMariadb, rowCountOf } from '../packages/node/src/mariadb.js';

const required = createRequire(import.meta.url)('mariadb');

const THIS_FILE = fileURLToPath(import.meta.url);
const SOURCE = fs.readFileSync(THIS_FILE, 'utf8').split('\n');
const lineOf = (marker) => SOURCE.findIndex((l) => l.includes(`// ${marker}`)) + 1;

// --- The app --------------------------------------------------------------------

function appFor(mariadb, pool) {
  const app = express();
  app.get('/query', async (req, res) => {
    res.json(await pool.query('SELECT * FROM `users`')); // POOL_QUERY
  });
  app.get('/pool', async (req, res) => {
    await pool.query({ sql: 'UPDATE users SET a = ?' }, [1]); // POOL_UPDATE
    await pool.execute('DELETE FROM users WHERE id = ?', [1]); // POOL_EXECUTE
    await pool.batch('INSERT INTO users VALUES (?)', [[1], [2]]); // POOL_BATCH
    await pool.batch('INSERT INTO users VALUES (?)', []); // no rows: nothing is sent
    res.end();
  });
  app.get('/connection', async (req, res) => {
    const conn = await pool.getConnection();
    await conn.rollback(); // no transaction: nothing is sent
    await conn.beginTransaction(); // BEGIN
    await conn.query('UPDATE users SET a = 1'); // CONN_QUERY
    await conn.execute('UPDATE users SET a = ?', [2]); // CONN_EXECUTE
    await conn.batch('INSERT INTO users VALUES (?)', [[1], [2]]); // CONN_BATCH
    await conn.query('UPDATE users SET a = 3'); // CONN_AGAIN
    await conn.commit(); // COMMIT
    await conn.release();
    res.end();
  });
  app.get('/single', async (req, res) => {
    const conn = await mariadb.createConnection(config);
    await conn.query('SELECT 1'); // SINGLE
    const statement = await conn.prepare('SELECT 2');
    await statement.execute(); // PREPARED
    await statement.execute(); // PREPARED_AGAIN
    statement.close();
    await conn.end();
    res.end();
  });
  app.get('/cluster', async (req, res) => {
    const cluster = mariadb.createPoolCluster();
    cluster.add('one', { ...config, connectionLimit: 1 });
    const conn = await cluster.getConnection('one');
    await conn.query('SELECT 1'); // CLUSTER_CONN
    await conn.release();
    await cluster.of('one').query('SELECT 2'); // CLUSTER_QUERY
    await cluster.end();
    res.end();
  });
  app.get('/error', async (req, res) => {
    try {
      await pool.query('SELECT * FROM nope'); // FAILING
    } catch (err) {
      res.json({ code: err.errno });
    }
  });
  app.get('/stream-error', async (req, res) => {
    const conn = await pool.getConnection();
    conn
      .queryStream('SELECT * FROM nope')
      .on('data', () => {})
      .on('error', () => {})
      .on('close', async () => {
        await conn.release();
        res.end();
      });
  });
  // Two queries, the second from a listener of the first.
  app.get('/nested', async (req, res) => {
    const { id } = req.query;
    const conn = await pool.getConnection();
    conn
      .queryStream(`SELECT '${id}-stream'`) // STREAM
      .on('data', () => {})
      .on('end', async () => {
        await conn.query(`SELECT '${id}-inner'`);
        await conn.release();
        res.end();
      });
  });
  return app;
}

async function request(app, url) {
  const listening = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${listening.address().port}${url}`);
    const body = await res.text();
    const { queries } = JSON.parse(decodeURIComponent(res.headers.get('x-feel-route')));
    for (const q of queries) assert.equal(typeof q.duration, 'number', q.sql);
    return { queries, body: body ? JSON.parse(body) : null };
  } finally {
    await new Promise((resolve) => listening.close(resolve));
  }
}

const pools = [];
for (const [copy, mariadb] of [['import', imported], ['require()', required]]) {
  // One connection, opened before any request: every answer comes from that
  // socket, i.e. from outside every request, like a real app's pool.
  const pool = mariadb.createPool({ ...config, connectionLimit: 1 });
  pools.push(pool);
  await pool.query('SELECT 0');
  const app = appFor(mariadb, pool);
  const linesOf = async (url) => (await request(app, url)).queries.map((q) => [q.sql, q.line, q.rowCount]);

  test(`${copy}: pool.query(): one entry with line, timing and rows`, async () => {
    const { queries, body } = await request(app, '/query');
    assert.deepEqual(body, [{ id: 1 }, { id: 2 }]);
    assert.equal(queries.length, 1);
    const [q] = queries;
    assert.equal(q.sql, 'SELECT * FROM `users`');
    assert.equal(q.file, THIS_FILE);
    assert.equal(q.line, lineOf('POOL_QUERY'));
    assert.equal(typeof q.column, 'number');
    assert.equal(q.rowCount, 2);
    assert.equal(q.error, null);
  });

  test(`${copy}: pool methods are recorded once, not again by the connection they use`, async () => {
    assert.deepEqual(await linesOf('/pool'), [
      ['UPDATE users SET a = ?', lineOf('POOL_UPDATE'), 3],
      ['DELETE FROM users WHERE id = ?', lineOf('POOL_EXECUTE'), 1],
      ['INSERT INTO users VALUES (?)', lineOf('POOL_BATCH'), 2],
    ]);
  });

  test(`${copy}: getConnection() and a transaction: each statement sent, on its own line`, async () => {
    assert.deepEqual(await linesOf('/connection'), [
      ['START TRANSACTION', lineOf('BEGIN'), 3],
      ['UPDATE users SET a = 1', lineOf('CONN_QUERY'), 3],
      ['UPDATE users SET a = ?', lineOf('CONN_EXECUTE'), 1],
      ['INSERT INTO users VALUES (?)', lineOf('CONN_BATCH'), 2],
      ['UPDATE users SET a = 3', lineOf('CONN_AGAIN'), 3],
      ['COMMIT', lineOf('COMMIT'), 3],
    ]);
  });

  test(`${copy}: createConnection() and prepared statements, at each execute()`, async () => {
    assert.deepEqual(await linesOf('/single'), [
      ['SELECT 1', lineOf('SINGLE'), 2],
      ['SELECT 2', lineOf('PREPARED'), 1],
      ['SELECT 2', lineOf('PREPARED_AGAIN'), 1],
    ]);
  });

  test(`${copy}: pool clusters`, async () => {
    assert.deepEqual(await linesOf('/cluster'), [
      ['SELECT 1', lineOf('CLUSTER_CONN'), 2],
      ['SELECT 2', lineOf('CLUSTER_QUERY'), 2],
    ]);
  });

  test(`${copy}: a failing query records its error; the app still sees it`, async () => {
    const { queries, body } = await request(app, '/error');
    assert.equal(body.code, 1146);
    assert.equal(queries.length, 1);
    assert.match(queries[0].error, /Table 'feel\.nope' doesn't exist/);
    assert.equal(queries[0].line, lineOf('FAILING'));

    const streamed = (await request(app, '/stream-error')).queries;
    assert.equal(streamed.length, 1);
    assert.match(streamed[0].error, /Table 'feel\.nope' doesn't exist/);
  });

  test(`${copy}: parallel requests on one connection each get only their own queries`, async () => {
    const ids = ['r0', 'r1', 'r2', 'r3'];
    const results = await Promise.all(ids.map((id) => linesOf(`/nested?id=${id}`)));
    results.forEach((queries, n) => {
      assert.deepEqual(queries.map(([sql]) => sql), [`SELECT '${ids[n]}-stream'`, `SELECT '${ids[n]}-inner'`]);
      assert.equal(queries[0][1], lineOf('STREAM'));
    });
  });

  test(`${copy}: no extra SQL is ever sent — outside a request or inside one`, async () => {
    serverLog.length = 0;
    assert.equal((await pool.query('SELECT 42')).length, 2);
    await request(app, '/query');
    assert.deepEqual(serverLog, ['SELECT 42', 'SELECT * FROM `users`']);
  });
}

// --- Pieces -----------------------------------------------------------------------

test('require(): the exports are complete, also for TypeScript’s default import', () => {
  assert.deepEqual(Object.keys(required).sort(), Object.keys(imported).sort());
  assert.equal(required.__esModule, true);
  assert.equal(required.default.createPool, required.createPool);
  assert.equal(required.default.version, required.version);
});

test('before mariadb 3.3: beginTransaction() uses query(), and is recorded once', async () => {
  class Connection {
    async query() {
      return { affectedRows: 0 };
    }
    beginTransaction() {
      return this.query('START TRANSACTION');
    }
  }
  instrumentMariadb({ pool: null, connection: { default: Connection } });
  const ctx = { queries: [] };
  await als.run(ctx, () => new Connection().beginTransaction());
  assert.deepEqual(ctx.queries.map((q) => q.sql), ['START TRANSACTION']);
});

test('rowCount: rows, affected rows, several results, and the metaAsArray option', () => {
  const columns = [{ name: () => 'id' }];
  const rows = (n) => Object.defineProperty(Array(n).fill({ id: 1 }), 'meta', { value: columns });
  const ok = (affectedRows) => ({ affectedRows, insertId: 0n, warningStatus: 0 });
  assert.equal(rowCountOf(rows(2)), 2);
  assert.equal(rowCountOf(rows(0)), 0);
  assert.equal(rowCountOf(ok(4)), 4);
  assert.equal(rowCountOf([rows(1), ok(2), rows(2)]), 5);
  assert.equal(rowCountOf([rows(1), rows(2)]), 3);
  assert.equal(rowCountOf([ok(1), ok(1)]), 2); // batch()
  assert.equal(rowCountOf([[{ id: 1 }, { id: 2 }, { id: 3 }], columns]), 3);
  assert.equal(rowCountOf([ok(4), []]), 4);
  assert.equal(rowCountOf([[[{ id: 1 }], ok(2)], [columns, null]]), 3);
});

// Close every client first — server.close() waits for open sockets.
test.after(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  await new Promise((resolve) => server.close(resolve));
});
