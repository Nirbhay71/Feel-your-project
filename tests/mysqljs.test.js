// mysql (github.com/mysqljs/mysql, the driver before mysql2) through
// @feel-dev/node, without a database: the real client talks to a tiny MySQL
// server on a free local port. Each query must land in X-Feel-Route once, with
// the line of *your* code that asked for it, in the request that sent it.
// (mysql.test.js is about mysql2.)
import '../packages/node/src/register.js';
import { test } from 'node:test';
import { localFetch as fetch } from './helpers/http.js';
import { server, serverLog, config } from './helpers/mysql-server.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import express from 'express';
import mysql from 'mysql';
import { als } from '../packages/node/src/context.js';
import { instrumentMysql } from '../packages/node/src/index.js';

const THIS_FILE = fileURLToPath(import.meta.url);
const SOURCE = fs.readFileSync(THIS_FILE, 'utf8').split('\n');
const lineOf = (marker) => SOURCE.findIndex((l) => l.includes(`// ${marker}`)) + 1;

// --- The app --------------------------------------------------------------------

// One connection, opened before any request: every answer comes from that
// socket, i.e. from outside every request, like a real app's pool.
const pool = mysql.createPool({ ...config, connectionLimit: 1 });
const query = promisify(pool.query).bind(pool);
await query('SELECT 0');

const app = express();
app.get('/pool', (req, res) => {
  pool.query('SELECT * FROM `users`', (err, rows) => res.json(rows)); // POOL_QUERY
});
app.get('/styles', async (req, res) => {
  await query('UPDATE users SET a = ?', [1]); // PROMISIFIED
  await query({ sql: 'DELETE FROM users WHERE id = ?', values: [2] }); // OPTIONS
  await once(pool.query('SELECT 3').on('result', () => {}), 'end'); // EVENTS
  pool.query(mysql.createQuery('SELECT 4', () => res.end())); // QUERY_OBJECT
});
app.get('/connection', (req, res) => {
  const conn = mysql.createConnection(config);
  conn.connect(() => {
    conn.beginTransaction(() => { // BEGIN
      conn.query('UPDATE users SET a = 1', () => { // CONN_QUERY
        conn.commit(() => { // COMMIT
          conn.end(() => res.end());
        });
      });
    });
  });
});
app.get('/cluster', (req, res) => {
  const cluster = mysql.createPoolCluster();
  cluster.add('one', { ...config, connectionLimit: 1 });
  cluster.getConnection('one', (err, conn) => {
    conn.query('SELECT 1', () => { // CLUSTER_CONN
      conn.release();
      cluster.of('one').query('SELECT 2', () => cluster.end(() => res.end())); // CLUSTER_QUERY
    });
  });
});
app.get('/error', (req, res) => {
  pool.query('SELECT * FROM nope', (err) => res.json({ code: err.errno })); // FAILING
});
app.get('/stream-error', (req, res) => {
  pool.query('SELECT * FROM nope').stream().on('data', () => {}).on('error', () => {}).on('close', () => res.end());
});
app.get('/refused', (req, res) => {
  const closed = mysql.createPool(config);
  closed.end(() => {
    closed.query('SELECT 1', (err) => res.json({ code: err.code })); // CLOSED_POOL
  });
});
app.get('/bad-callback', (req, res) => {
  try {
    pool.query('SELECT 1', [], 'not a function'); // BAD_CALLBACK
  } catch (err) {
    res.json({ message: err.message });
  }
});
// Each sends its second query from a callback or listener of the first.
app.get('/nested', (req, res) => {
  const { id } = req.query;
  pool.query(`SELECT '${id}-outer'`, () => {
    pool.query(`SELECT '${id}-inner'`, () => res.end());
  });
});
app.get('/nested-events', (req, res) => {
  const { id } = req.query;
  let rows = 0;
  pool.query(`SELECT '${id}-outer'`).on('result', () => {
    if (++rows === 1) pool.query(`SELECT '${id}-inner'`, () => res.end());
  });
});
app.get('/nested-stream', (req, res) => {
  const { id } = req.query;
  pool.query(`SELECT '${id}-outer'`).stream().on('data', () => {}).on('end', () => {
    pool.query(`SELECT '${id}-inner'`, () => res.end());
  });
});
app.get('/nested-connection', (req, res) => {
  const { id } = req.query;
  pool.getConnection((err, conn) => {
    conn.query(`SELECT '${id}-outer'`, () => {
      conn.ping(() => {
        conn.query(`SELECT '${id}-inner'`, () => {
          conn.release();
          res.end();
        });
      });
    });
  });
});
app.get('/over-cap', (req, res) => {
  const { id } = req.query;
  let left = 50;
  const next = () => (left-- ? pool.query('UPDATE a', next) : pool.query(`UPDATE b SET c = '${id}'`, () => res.end()));
  next();
});

async function request(url) {
  const listening = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${listening.address().port}${url}`);
    const body = await res.text();
    const { queries, truncated = 0 } = JSON.parse(decodeURIComponent(res.headers.get('x-feel-route')));
    for (const q of queries) assert.equal(typeof q.duration, 'number', q.sql);
    return { queries, truncated, body: body ? JSON.parse(body) : null };
  } finally {
    await new Promise((resolve) => listening.close(resolve));
  }
}
const linesOf = async (url) => (await request(url)).queries.map((q) => [q.sql, q.line, q.rowCount]);

// --- What is recorded ------------------------------------------------------------

test('pool.query(): one entry with line, timing and rows', async () => {
  const { queries, body } = await request('/pool');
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

test('every way to call query(): once each, with the SQL as written', async () => {
  assert.deepEqual(await linesOf('/styles'), [
    ['UPDATE users SET a = ?', lineOf('PROMISIFIED'), 3],
    ['DELETE FROM users WHERE id = ?', lineOf('OPTIONS'), 3],
    ['SELECT 3', lineOf('EVENTS'), null], // streamed: rows aren't counted
    ['SELECT 4', lineOf('QUERY_OBJECT'), 2],
  ]);
});

test('createConnection() and a transaction: each statement once, on its own line', async () => {
  assert.deepEqual(await linesOf('/connection'), [
    ['START TRANSACTION', lineOf('BEGIN'), 3],
    ['UPDATE users SET a = 1', lineOf('CONN_QUERY'), 3],
    ['COMMIT', lineOf('COMMIT'), 3],
  ]);
});

test('pool clusters', async () => {
  assert.deepEqual(await linesOf('/cluster'), [
    ['SELECT 1', lineOf('CLUSTER_CONN'), 2],
    ['SELECT 2', lineOf('CLUSTER_QUERY'), 2],
  ]);
});

test('a failing query records its error; the app still sees it', async () => {
  for (const [url, marker, error, body] of [
    ['/error', 'FAILING', /Table 'feel\.nope' doesn't exist/, { code: 1146 }],
    ['/refused', 'CLOSED_POOL', /^Pool is closed\.$/, { code: 'POOL_CLOSED' }],
    ['/bad-callback', 'BAD_CALLBACK', /must be a function/, { message: 'argument callback must be a function when provided' }],
  ]) {
    const result = await request(url);
    assert.deepEqual(result.body, body);
    assert.equal(result.queries.length, 1, url);
    assert.match(result.queries[0].error, error);
    assert.equal(result.queries[0].line, lineOf(marker));
  }
  const { queries } = await request('/stream-error');
  assert.equal(queries.length, 1);
  assert.match(queries[0].error, /Table 'feel\.nope' doesn't exist/);
});

test('no extra SQL is ever sent — outside a request or inside one', async () => {
  serverLog.length = 0;
  assert.equal((await query('SELECT 42')).length, 2);
  await request('/pool');
  assert.deepEqual(serverLog, ['SELECT 42', 'SELECT * FROM `users`']);
});

test('patching the same copy twice records a query once', async () => {
  instrumentMysql(mysql);
  assert.equal((await request('/pool')).queries.length, 1);
});

test('before mysql 2.4: a pool returns nothing, its connection records the query', async () => {
  class Connection {
    query(sql, callback) {
      const sent = { end: callback, emit() {} };
      setImmediate(() => sent.end(null, [{ id: 1 }]));
      return sent;
    }
  }
  class Pool {
    query(sql, callback) {
      setImmediate(() => new Connection().query(sql, callback));
    }
  }
  const cluster = { of: () => Object.create({}) };
  instrumentMysql({ createPool: () => new Pool(), createPoolCluster: () => cluster, createConnection: () => new Connection() });
  const ctx = { queries: [] };
  const rows = await als.run(ctx, () => promisify(new Pool().query)('SELECT 1'));
  assert.deepEqual(rows, [{ id: 1 }]);
  assert.deepEqual(ctx.queries.map((q) => [q.sql, q.rowCount]), [['SELECT 1', 1]]);
});

// --- Callbacks and listeners run in their own request ------------------------------

for (const url of ['/nested', '/nested-events', '/nested-stream', '/nested-connection']) {
  test(`${url}: parallel requests on one connection each get only their own queries`, async () => {
    const ids = ['r0', 'r1', 'r2', 'r3'];
    const results = await Promise.all(ids.map((id) => linesOf(`${url}?id=${id}`)));
    results.forEach((queries, n) => {
      assert.deepEqual(queries.map(([sql]) => sql), [`SELECT '${ids[n]}-outer'`, `SELECT '${ids[n]}-inner'`]);
    });
  });
}

test('work outside every request stays there, also on a connection a request gave back', async () => {
  const [{ queries }] = await Promise.all([
    request('/nested-connection?id=r9'),
    (async () => {
      for (let i = 0; i < 20; i++) await new Promise((resolve) => pool.query("SELECT 'job'", resolve));
    })(),
  ]);
  assert.deepEqual(queries.map((q) => q.sql), ["SELECT 'r9-outer'", "SELECT 'r9-inner'"]);
});

test('callbacks stay in their request even when queries are over the cap', async () => {
  for (const r of await Promise.all([request('/over-cap?id=ra'), request('/over-cap?id=rb')])) {
    // The header size cap may leave the last few out; they're counted.
    assert.equal(r.queries.length + r.truncated, 50);
    assert.ok(r.queries.every((q) => q.sql === 'UPDATE a'));
  }
});

// Close every client first — server.close() waits for open sockets.
test.after(async () => {
  await new Promise((resolve) => pool.end(resolve));
  await new Promise((resolve) => server.close(resolve));
});
