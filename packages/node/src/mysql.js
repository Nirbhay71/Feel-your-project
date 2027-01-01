// Layer 3 — mysql: which SQL queries a request ran, and from which line.
//
// The twin of mysql2.js for the older driver it grew out of (`mysql`, callbacks
// and events only). Patches query() on pools, connections and pool clusters;
// transactions go through the connection's own query(). Each query is recorded
// with:
//   sql, the file:line in your code that called it, duration, rows, error
// and added to the current request's context (see context.js). No extra SQL is
// ever sent.

import { AsyncResource } from 'node:async_hooks';
import { als, callerSite } from './context.js';
import { rowCountOf } from './mysql2.js';

const MAX_QUERIES = 50; // per request — keeps the response header small
const MAX_SQL = 2000; // characters

// query() returns a Query object. A pool hands that same object on to a
// connection's query() later, which must not record it again.
const seen = new WeakSet();

export function instrumentMysql(mysql) {
  if (typeof mysql?.createPoolCluster !== 'function') return; // before 2.0

  // The package exports functions, not its classes: take them from objects
  // that never connect.
  const pool = Object.getPrototypeOf(mysql.createPool({}));
  const cluster = Object.getPrototypeOf(mysql.createPoolCluster().of('*'));
  const connection = Object.getPrototypeOf(mysql.createConnection({}));
  if (connection.__feelPatched) return;
  connection.__feelPatched = true;

  for (const proto of [pool, cluster, connection]) replace(proto, 'query', patchQuery);
  // Their callbacks run in the context of the socket, or of the request that
  // gave its connection back: bind them to whoever asked. Clusters get their
  // connections from a pool.
  replace(pool, 'getConnection', bindCallback);
  for (const name of ['connect', 'changeUser', 'ping']) replace(connection, name, bindCallback);
}

function replace(proto, name, make) {
  if (typeof proto[name] === 'function') proto[name] = make(proto[name]); // clusters have no query() before 2.12
}

const bindCallback = (original) => function (...args) {
  return original.apply(this, args.map((arg) => (typeof arg === 'function' ? AsyncResource.bind(arg) : arg)));
};

const patchQuery = (original) => function (...args) {
  if (seen.has(args[0])) return original.apply(this, args);

  // Record it now, while the caller's line is still on the stack.
  const queries = als.getStore()?.queries;
  const sql = typeof args[0] === 'string' ? args[0] : args[0]?.sql;
  const entry = sql && queries?.length < MAX_QUERIES ? { sql: String(sql).slice(0, MAX_SQL), ...callerSite(), duration: null, rowCount: null, error: null } : null;
  if (entry) queries.push(entry);
  const start = performance.now();
  const finish = (err, results, fields) => {
    if (!entry || entry.duration !== null) return;
    entry.duration = performance.now() - start;
    if (err) entry.error = err.message ?? String(err);
    else entry.rowCount = rowCountOf(results, fields);
  };

  let query;
  try {
    query = original.apply(this, args);
  } catch (err) {
    finish(err); // e.g. a callback that isn't a function
    throw err;
  }
  if (!query) {
    // Before 2.4 a pool returns nothing. Its connection records the query, without your line.
    if (entry) queries.splice(queries.indexOf(entry), 1);
    return query;
  }
  seen.add(query);
  watch(query, finish);
  return query;
};

// However a query ends, mysql calls its end(), which runs your callback and the
// 'error' and 'end' listeners; rows arrive through emit(). Both happen in the
// context of the socket, so run them where the query was sent. (Nothing is
// counted without a callback: the rows were streamed.)
function watch(query, finish) {
  const { end, emit } = query;
  const resource = new AsyncResource('feel.mysql');
  query.end = function (...args) {
    finish(...args);
    return resource.runInAsyncScope(end, this, ...args);
  };
  query.emit = function (...args) {
    return resource.runInAsyncScope(emit, this, ...args);
  };
}
