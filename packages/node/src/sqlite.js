// Layer 3 — SQLite: which SQL queries a request ran, and from which line.
//
// The SQLite twin of pg.js and mysql2.js, for two drivers:
//   better-sqlite3   synchronous: db.prepare(sql).all() / .get() / .run() / .iterate(), db.exec(sql)
//   @libsql/client   promises: client.execute(), batch(), executeMultiple(), transactions
// — and with them Drizzle's drizzle-orm/better-sqlite3 and drizzle-orm/libsql.
// Each query is recorded with:
//   sql, the file:line in your code that ran it, duration, rows, error
// and added to the current request's context (see context.js).
//
// No SQL is ever added: there is no SQLite table view, so nothing to tag.

import { als, callerSite } from './context.js';

const MAX_QUERIES = 50; // per request — keeps the response header small
const MAX_SQL = 2000; // characters

// Record it now, while the caller's line is still on the stack. null when
// there is nothing to record (outside a request, over the cap).
function record(sql) {
  const ctx = als.getStore();
  if (!ctx || !sql || ctx.queries.length >= MAX_QUERIES) return null;
  const entry = { sql: String(sql).slice(0, MAX_SQL), ...callerSite(), duration: null, rowCount: null, error: null };
  ctx.queries.push(entry);
  return entry;
}

const messageOf = (err) => err?.message ?? String(err);

// --- better-sqlite3 -----------------------------------------------------------

// Rows returned, or rows changed for .run().
const ROW_COUNT = {
  all: (rows) => rows.length,
  get: (row) => (row === undefined ? 0 : 1),
  run: (info) => info.changes,
};

export function instrumentBetterSqlite3(Database) {
  const proto = Database?.prototype;
  if (typeof proto?.prepare !== 'function' || proto.__feelPatched) return;
  proto.__feelPatched = true;
  const { prepare, exec } = proto;

  // Queries are recorded when a statement runs, not here: it's often prepared
  // once at startup and run by many requests. Except when preparing fails —
  // SQLite already reports a missing table or a typo at this point.
  proto.prepare = function (sql) {
    const start = performance.now();
    try {
      const statement = prepare.apply(this, arguments);
      patchStatements(statement);
      return statement;
    } catch (err) {
      const entry = record(sql);
      if (entry) Object.assign(entry, { duration: performance.now() - start, error: messageOf(err) });
      throw err;
    }
  };

  proto.exec = function (sql) {
    return timed(record(sql), () => exec.apply(this, arguments));
  };

  // These two make their statements (BEGIN, COMMIT, PRAGMA …) without
  // db.prepare(), so make sure statements are patched before they run one.
  for (const name of ['transaction', 'pragma']) {
    const original = proto[name];
    if (typeof original !== 'function') continue;
    proto[name] = function () {
      try {
        patchStatements(prepare.call(this, 'COMMIT')); // only prepared, never run
      } catch {
        // e.g. a closed database — the original reports that itself
      }
      return original.apply(this, arguments);
    };
  }
}

// The Statement class lives in the native addon and isn't exported, so its
// prototype is patched when the first statement shows up.
function patchStatements(statement) {
  const proto = Object.getPrototypeOf(statement);
  if (Object.hasOwn(proto, '__feelPatched')) return;
  proto.__feelPatched = true;

  for (const [name, countRows] of Object.entries(ROW_COUNT)) {
    const original = proto[name];
    proto[name] = function () {
      return timed(record(this.source), () => original.apply(this, arguments), countRows);
    };
  }

  const { iterate } = proto;
  proto.iterate = function () {
    const entry = record(this.source);
    const rows = timed(entry, () => iterate.apply(this, arguments));
    return entry ? countIterated(rows, entry) : rows;
  };
}

// Run something synchronous and note how long it took and how it ended.
function timed(entry, run, countRows) {
  if (!entry) return run();
  const start = performance.now();
  try {
    const result = run();
    if (countRows) entry.rowCount = countRows(result);
    return result;
  } catch (err) {
    entry.error = messageOf(err);
    throw err;
  } finally {
    entry.duration = performance.now() - start;
  }
}

// .iterate() reads a row each time the loop asks for one. Count them, and add
// up only the time spent in SQLite — not what the loop does with each row.
function countIterated(iterator, entry) {
  const next = iterator.next;
  entry.rowCount = 0;
  iterator.next = function () {
    const start = performance.now();
    try {
      const step = next.call(iterator);
      if (!step.done) entry.rowCount++;
      return step;
    } catch (err) {
      entry.error = messageOf(err);
      throw err;
    } finally {
      entry.duration += performance.now() - start;
    }
  };
  return iterator;
}

// --- @libsql/client -----------------------------------------------------------

// The SQL of each statement a call runs.
const LIBSQL_CALLS = {
  execute: (statement) => [sqlOf(statement)],
  batch: (statements) => (Array.isArray(statements) ? statements.map(sqlOf) : []),
  executeMultiple: (sql) => [sql],
};

// 'SQL'  /  { sql, args }  /  ['SQL', args]  (the last one in batch() only)
function sqlOf(statement) {
  if (typeof statement === 'string') return statement;
  return Array.isArray(statement) ? statement[0] : statement?.sql;
}

// mods: the '@libsql/client/sqlite3', '/http' and '/ws' modules, already
// loaded — either the CommonJS or the ES module copies. Each exports its
// client and transaction classes. BEGIN / COMMIT aren't recorded: libsql sends
// them itself (remote ones folded into another message), so there is no SQL
// call to show.
export function instrumentLibsql(mods) {
  for (const mod of mods) {
    for (const [name, Class] of Object.entries(mod ?? {})) {
      if (typeof Class !== 'function' || !/(Client|Transaction)$/.test(name)) continue;
      for (const method of Object.keys(LIBSQL_CALLS)) patchLibsql(Class.prototype, method);
    }
  }
}

// A remote transaction's execute() calls its own batch(), synchronously.
// True during such a call, so the query isn't recorded a second time.
let insideLibsql = false;

function patchLibsql(proto, name) {
  // The http and ws transactions inherit theirs from a shared base class.
  while (proto && !Object.hasOwn(proto, name)) proto = Object.getPrototypeOf(proto);
  const original = proto?.[name];
  if (typeof original !== 'function' || original.__feel) return;

  proto[name] = function (...args) {
    if (insideLibsql || !als.getStore()) return original.apply(this, args);
    const entries = LIBSQL_CALLS[name](args[0]).map(record);
    const start = performance.now();
    const finish = (update) =>
      entries.forEach((entry, i) => {
        if (entry) Object.assign(entry, { duration: performance.now() - start, ...update(i) });
      });

    let result;
    insideLibsql = true;
    try {
      result = original.apply(this, args);
    } catch (err) {
      finish(() => ({ error: messageOf(err) }));
      throw err;
    } finally {
      insideLibsql = false;
    }
    // A batch is sent as a whole: its statements share the timing, and one
    // that fails takes the others with it.
    if (typeof result?.then === 'function') {
      result.then(
        (value) => finish((i) => ({ rowCount: rowCountOf(name === 'batch' ? value?.[i] : value) })),
        (err) => finish(() => ({ error: messageOf(err) })),
      );
    } else {
      finish(() => ({}));
    }
    return result;
  };
  proto[name].__feel = true;
}

// A statement with columns returned rows; one without changed some.
function rowCountOf(result) {
  if (!result) return null; // executeMultiple() has no result
  return result.columns.length ? result.rows.length : result.rowsAffected;
}

// --- node:sqlite (DatabaseSync / StatementSync, Node 22.5+) ------------------

export function instrumentNodeSqlite(mod) {
  const DatabaseSync = mod?.DatabaseSync;
  const StatementSync = mod?.StatementSync;
  const dbProto = DatabaseSync?.prototype;
  const stmtProto = StatementSync?.prototype;
  if (typeof dbProto?.prepare !== 'function' || dbProto.__feelPatched) return;
  dbProto.__feelPatched = true;

  const { prepare, exec } = dbProto;
  dbProto.prepare = function (sql) {
    const start = performance.now();
    try {
      return prepare.apply(this, arguments);
    } catch (err) {
      const entry = record(sql);
      if (entry) Object.assign(entry, { duration: performance.now() - start, error: messageOf(err) });
      throw err;
    }
  };
  if (typeof exec === 'function') {
    dbProto.exec = function (sql) {
      return timed(record(sql), () => exec.apply(this, arguments));
    };
  }

  if (stmtProto && !Object.hasOwn(stmtProto, '__feelPatched')) {
    stmtProto.__feelPatched = true;
    for (const [name, countRows] of Object.entries(ROW_COUNT)) {
      const original = stmtProto[name];
      if (typeof original !== 'function') continue;
      stmtProto[name] = function () {
        return timed(record(this.sourceSQL), () => original.apply(this, arguments), countRows);
      };
    }
    const { iterate } = stmtProto;
    if (typeof iterate === 'function') {
      stmtProto.iterate = function () {
        const entry = record(this.sourceSQL);
        const rows = timed(entry, () => iterate.apply(this, arguments));
        return entry ? countIterated(rows, entry) : rows;
      };
    }
  }
}
