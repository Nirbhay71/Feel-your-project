// Layer 3 — the MySQL / MariaDB twin of db.js: table structure and relations.
//
// Everything comes from information_schema, in the same shape db.js returns, so
// the panel doesn't care which database it is. Change history (the audit
// triggers) is Postgres-only for now: `auditSupported: false` tells the panel
// not to offer it.
//
// Every column has an alias: MySQL 8 returns information_schema's column names
// in upper case, MariaDB as written in the query.

import mysql from 'mysql2/promise';

const QUERY_TIMEOUT = 10000;
const IDLE_TIMEOUT = 10000;

export function createMysqlDb(connectionString) {
  // The pool is opened when needed and closed after 10 idle seconds, like pg's
  // connections. mysql2 would keep them (or, with maxIdle, a timer) forever:
  // Vite makes a new agent on every config change, and each would leak.
  let pool = null;
  let users = 0;
  let idle = null;
  async function withPool(work) {
    clearTimeout(idle);
    // mysql2 only looks at the URL's parts, so mysql2:// and mariadb:// work too.
    pool ??= mysql.createPool({ uri: connectionString, connectionLimit: 2, connectTimeout: 3000 });
    users++;
    try {
      return await work(pool);
    } finally {
      // unref: the timer alone shouldn't keep a finished process alive.
      if (--users === 0) idle = setTimeout(closePool, IDLE_TIMEOUT).unref();
    }
  }
  function closePool() {
    pool.end().catch(() => {});
    pool = null;
  }

  // Prepared statements: the values never become part of the SQL text. (With
  // query(), mysql2 escapes them itself, which isn't safe when the server
  // runs with NO_BACKSLASH_ESCAPES.)
  const select = (sql, values = []) =>
    withPool(async (p) => (await p.execute({ sql, timeout: QUERY_TIMEOUT }, values))[0]);

  async function getTable(requested) {
    const [server] = await select('SELECT DATABASE() AS db, @@lower_case_table_names AS case_mode, VERSION() AS version');
    if (!server.db) throw new Error('The MySQL URL has no database name — expected mysql://user:password@host/database');
    const { db } = server;

    // Are Users and users the same table? Not on Linux (mode 0), but yes on
    // Windows and macOS. information_schema's own comparison doesn't always
    // follow that, so the final word on names is here.
    const fold = (name) => (Number(server.case_mode) === 0 ? name : name.toLowerCase());
    const same = (a, b) => fold(a) === fold(b);

    const findTable = async (schema, tableName) => {
      const rows = await select('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [schema]);
      return rows.find((t) => same(t.name, tableName))?.name ?? null;
    };

    let targetDb = db;
    let name = await findTable(db, requested);
    // Support clicking cross-database foreign-key links ("other_db.table").
    if (!name && requested.includes('.')) {
      const dot = requested.indexOf('.');
      const reqDb = requested.slice(0, dot);
      const reqTable = requested.slice(dot + 1);
      if (reqDb && reqTable) {
        const schemas = await select('SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA');
        const matchedDb = schemas.find((s) => same(s.name, reqDb))?.name;
        if (matchedDb) {
          const matchedTable = await findTable(matchedDb, reqTable);
          if (matchedTable) {
            targetDb = matchedDb;
            name = matchedTable;
          }
        }
      }
    }
    if (!name) return null;

    const [columns, primaryKey, foreignKeys, indexRows, count] = await Promise.all([
      select(
        `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS default_value
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        [targetDb, name],
      ),
      select(
        `SELECT COLUMN_NAME AS name
         FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
         ORDER BY ORDINAL_POSITION`,
        [targetDb, name],
      ),
      // Every foreign key of this database; both directions are picked out
      // below. Keys from *other* databases into this one are left out: finding
      // them means reading every table on the server.
      select(
        `SELECT TABLE_NAME AS from_table, COLUMN_NAME AS from_column,
                REFERENCED_TABLE_SCHEMA AS to_db, REFERENCED_TABLE_NAME AS to_table, REFERENCED_COLUMN_NAME AS to_column
         FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
         ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
        [targetDb],
      ),
      select(
        `SELECT INDEX_NAME AS name, NON_UNIQUE AS non_unique, COLUMN_NAME AS column_name
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME IS NOT NULL
         ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
        [targetDb, name],
      ),
      select(`SELECT COUNT(*) AS n FROM ${quoteIdent(targetDb)}.${quoteIdent(name)}`),
    ]);

    const indexMap = new Map();
    for (const row of indexRows) {
      const idx = indexMap.get(row.name) ?? {
        name: row.name,
        unique: Number(row.non_unique) === 0,
        primary: row.name === 'PRIMARY',
        columns: [],
      };
      idx.columns.push(row.column_name);
      indexMap.set(row.name, idx);
    }
    const indexes = [...indexMap.values()].sort((a, b) => Number(b.primary) - Number(a.primary) || Number(b.unique) - Number(a.unique) || a.name.localeCompare(b.name));

    const local = (f) => same(f.to_db, targetDb);
    const isMariaDb = /mariadb/i.test(server.version);

    return {
      name: targetDb === db ? name : `${targetDb}.${name}`,
      rowCount: Number(count[0].n),
      columns: columns.map((c) => ({
        name: c.name,
        type: c.type,
        nullable: c.nullable === 'YES',
        default: isMariaDb ? mariaDbDefault(c.default_value) : c.default_value,
      })),
      primaryKey: primaryKey.map((c) => c.name),
      references: foreignKeys
        .filter((f) => same(f.from_table, name))
        .map((f) => ({
          from_column: f.from_column,
          to_table: local(f) ? f.to_table : `${f.to_db}.${f.to_table}`,
          to_column: f.to_column,
        })),
      referencedBy: foreignKeys
        .filter((f) => local(f) && same(f.to_table, name) && !same(f.from_table, name))
        .map(({ from_table, from_column, to_column }) => ({ from_table, from_column, to_column })),
      indexes,
      auditSupported: false,
      audit: false,
      changes: [],
      relatedChanges: [],
    };
  }

  // The panel asks after every write — answer "no tracked changes" quietly.
  const changesForRequest = async () => ({ audit: false, changes: [] });

  async function enableAudit() {
    throw Object.assign(new Error('Change history is Postgres-only for now — the table view works on MySQL / MariaDB.'), { status: 501 });
  }

  const probe = () => withPool(async (p) => { await p.query({ sql: 'SELECT 1', timeout: 3000 }); });
  return { getTable, enableAudit, changesForRequest, probe };
}

// MariaDB (10.2.7+) reports defaults as SQL: 'new' with its quotes, and the
// word NULL for "defaults to NULL". MySQL reports the plain value.
function mariaDbDefault(value) {
  if (value == null || value === 'NULL') return null;
  const text = /^'([\s\S]*)'$/.exec(value);
  return text ? text[1].replace(/''/g, "'") : value;
}

// "order" → "`order`" — safe to put in SQL as an identifier.
function quoteIdent(name) {
  return `\`${String(name).replace(/`/g, '``')}\``;
}
