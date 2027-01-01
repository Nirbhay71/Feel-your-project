// Layer 3 — mariadb: which SQL queries a request ran, and from which line.
//
// The twin of mysql2.js for MariaDB's own connector (its promise API, from
// `import mariadb from 'mariadb'`). Patches the classes behind a pool and a
// connection: query(), execute(), batch(), queryStream(), prepared statements
// and transactions. Each query is recorded with:
//   sql, the file:line in your code that called it, duration, rows, error
// and added to the current request's context (see context.js).
//
// A pool hands its SQL to an inner connection, not to the one you get from
// getConnection(), so it isn't recorded twice. No extra SQL is ever sent.

import { AsyncResource } from 'node:async_hooks';
import { als, callerSite } from './context.js';

const MAX_QUERIES = 50; // per request — keeps the response header small
const MAX_SQL = 2000; // characters

// query('SQL', …) / query({ sql, … }, …)
const sqlOf = (arg) => (typeof arg === 'string' ? arg : arg?.sql);

const POOL_CALLS = { query: sqlOf, execute: sqlOf, batch: sqlOf };
const CONNECTION_CALLS = {
  ...POOL_CALLS,
  queryStream: sqlOf,
  beginTransaction: () => 'START TRANSACTION',
  commit: () => 'COMMIT',
  rollback: () => 'ROLLBACK',
};

// For the copies whose classes have a file of their own: the ES modules, and
// all of mariadb before 3.5. pool, connection: lib/pool-promise.js and
// lib/connection-promise.js, already loaded (null if they're missing).
export function instrumentMariadb({ pool, connection }) {
  patchPool(pool?.default?.prototype);
  patchConnection(connection?.default?.prototype);
}

// For require('mariadb') since 3.5: one minified file that exports only
// functions, and its exports can't be changed. Returns a copy of them that
// patches each class when its first object shows up.
export function wrapMariadb(mariadb) {
  const ours = {
    createPool(...args) {
      const pool = mariadb.createPool(...args);
      patchPool(Object.getPrototypeOf(pool));
      return pool;
    },
    createPoolCluster(...args) {
      const cluster = mariadb.createPoolCluster(...args);
      patchGetConnection(Object.getPrototypeOf(cluster));
      return cluster;
    },
    createConnection(...args) {
      return mariadb.createConnection(...args).then(seen);
    },
  };
  const wrapped = { ...mariadb, ...ours, default: { ...mariadb.default, ...ours } };
  Object.defineProperty(wrapped, '__esModule', { value: true }); // TypeScript's import then finds .default
  return wrapped;
}

function patchPool(proto) {
  for (const [name, sql] of Object.entries(POOL_CALLS)) patch(proto, name, sql);
  patchGetConnection(proto);
}

function patchConnection(proto) {
  for (const [name, sql] of Object.entries(CONNECTION_CALLS)) patch(proto, name, sql);
  replace(proto, 'prepare', (original) => function () {
    return original.apply(this, arguments).then(patchStatement);
  });
}

function patchGetConnection(proto) {
  replace(proto, 'getConnection', (original) => function () {
    return original.apply(this, arguments).then(seen);
  });
}

// A connection on its way to your code.
function seen(connection) {
  patchConnection(Object.getPrototypeOf(connection));
  return connection;
}

// A prepared statement is recorded each time it runs, not when it's made.
// Every prepare() gives a new object, also when mariadb reuses the statement.
function patchStatement(statement) {
  for (const name of ['execute', 'executeStream']) patch(statement, name, () => statement.query);
  return statement;
}

// Before 3.3 beginTransaction() calls the connection's own query(),
// synchronously. True during such a call, so it isn't recorded a second time.
let insideMariadb = false;

function patch(target, name, sql) {
  replace(target, name, (original) => function (...args) {
    return !insideMariadb && als.getStore() ? run(sql(args[0]), () => original.apply(this, args)) : original.apply(this, args);
  });
}

function replace(target, name, make) {
  const original = target?.[name];
  if (typeof original !== 'function' || original.__feel) return;
  target[name] = make(original);
  target[name].__feel = true;
}

// Inside a request: record the query now, while the caller's line is still on
// the stack (unless it's over the cap), then note how it ends.
function run(sql, send) {
  const { queries } = als.getStore();
  const entry = sql && queries.length < MAX_QUERIES ? { sql: String(sql).slice(0, MAX_SQL), ...callerSite(), duration: null, rowCount: null, error: null } : null;
  if (entry) queries.push(entry);
  const start = performance.now();
  const finish = (error) => {
    if (!entry) return;
    entry.duration ??= performance.now() - start;
    if (error) entry.error ??= error.message ?? String(error);
  };

  let result;
  insideMariadb = true;
  try {
    result = send();
  } catch (err) {
    finish(err);
    throw err;
  } finally {
    insideMariadb = false;
  }
  if (typeof result?.emit === 'function') return watchStream(result, finish);
  if (typeof result?.then !== 'function') return result;
  // Hand on a promise that fails like the original: a handler on the side
  // would hide a rejection nobody handles.
  return result.then(
    (value) => {
      finish();
      // mariadb resolves with nothing when it sent nothing: a COMMIT outside
      // a transaction, a batch without rows.
      if (value === undefined && entry) queries.splice(queries.indexOf(entry), 1);
      else if (entry) entry.rowCount = rowCountOf(value);
      return value;
    },
    (err) => {
      finish(err);
      throw err;
    },
  );
}

// Its events come from the socket, in the context of whoever opened it: run
// the listeners in this request, where the query was sent. An 'error' listener
// would swallow errors the app expects to crash on, so emit is wrapped
// instead. Rows aren't counted.
function watchStream(stream, finish) {
  const { emit } = stream;
  const resource = new AsyncResource('feel.mariadb');
  stream.emit = function (event, ...args) {
    if (event === 'error') finish(args[0]);
    else if (event === 'end' || event === 'close') finish();
    return resource.runInAsyncScope(emit, this, event, ...args);
  };
  return stream;
}

// SELECT → rows returned; INSERT/UPDATE/DELETE → rows affected. Rows carry
// their columns as .meta; without it an array holds one result per statement
// (multi-statement queries, batch()). With the metaAsArray option every result
// is [data, columns] instead, and [[data, …], [columns, …]] for several.
export function rowCountOf(result) {
  if (!Array.isArray(result)) return typeof result?.affectedRows === 'number' ? result.affectedRows : null;
  if (Object.hasOwn(result, 'meta')) return result.length;
  const [data, columns] = result;
  if (result.length !== 2 || !Array.isArray(columns) || Object.hasOwn(columns, 'meta')) return sum(result.map(rowCountOf));
  if (!Array.isArray(data)) return rowCountOf(data);
  if (typeof columns[0]?.name === 'function') return data.length;
  return sum(data.map((part) => (Array.isArray(part) ? part.length : rowCountOf(part))));
}

const sum = (counts) => counts.reduce((total, n) => total + (n ?? 0), 0);
