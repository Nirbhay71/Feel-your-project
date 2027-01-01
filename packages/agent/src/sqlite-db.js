// Layer 3 — the SQLite twin of db.js and mysql-db.js: table structure and relations.
//
// Opens the database file read-only via better-sqlite3 (loaded lazily so
// @feel-dev/agent carries no native dependency for non-SQLite projects).
// Change history is Postgres-only for now: `auditSupported: false` tells the
// panel not to offer it.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function sqliteFilePath(url, baseDir = process.cwd()) {
  if (/^file:\/\//i.test(url)) return fileURLToPath(url);
  if (/^file:/i.test(url)) {
    const raw = url.slice('file:'.length);
    return path.isAbsolute(raw) ? raw : path.resolve(baseDir, raw);
  }
  if (/^sqlite:\/\//i.test(url)) {
    const raw = url.slice('sqlite://'.length);
    return path.isAbsolute(raw) ? raw : path.resolve(baseDir, raw);
  }
  if (/^sqlite:/i.test(url)) {
    const raw = url.slice('sqlite:'.length);
    return path.isAbsolute(raw) ? raw : path.resolve(baseDir, raw);
  }
  return path.resolve(baseDir, url);
}

export function createSqliteDb(connectionString, { baseDir = process.cwd() } = {}) {
  const filePath = sqliteFilePath(connectionString, baseDir);
  let DatabaseCtor = null;

  async function withDb(work) {
    if (!DatabaseCtor) {
      try {
        ({ default: DatabaseCtor } = await import('better-sqlite3'));
      } catch {
        throw new Error('SQLite table view needs better-sqlite3 installed in your project.');
      }
    }
    const conn = new DatabaseCtor(filePath, { readonly: true, fileMustExist: true });
    try {
      return work(conn);
    } finally {
      conn.close();
    }
  }

  async function getTable(requested) {
    return withDb((conn) => {
      const objects = conn
        .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all();
      const target = objects.find((o) => o.name.toLowerCase() === requested.toLowerCase());
      if (!target) return null;
      const { name } = target;

      const info = conn.prepare(`PRAGMA table_info(${quoteIdent(name)})`).all();
      const columns = info.map((c) => ({
        name: c.name,
        type: c.type || 'ANY',
        nullable: c.notnull === 0,
        default: c.dflt_value ?? null,
      }));
      const primaryKey = info
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);

      const pkOf = (tableName) =>
        conn
          .prepare(`PRAGMA table_info(${quoteIdent(tableName)})`)
          .all()
          .filter((c) => c.pk > 0)
          .sort((a, b) => a.pk - b.pk)
          .map((c) => c.name);

      const fksOf = (tableName) =>
        conn
          .prepare(`PRAGMA foreign_key_list(${quoteIdent(tableName)})`)
          .all()
          .map((f) => ({
            from_table: tableName,
            from_column: f.from,
            to_table: objects.find((o) => o.name.toLowerCase() === f.table.toLowerCase())?.name ?? f.table,
            to_column: f.to ?? pkOf(f.table)[0] ?? 'id',
          }));

      const references = target.type === 'table' ? fksOf(name).map(({ from_column, to_table, to_column }) => ({ from_column, to_table, to_column })) : [];
      const referencedBy = [];
      for (const obj of objects) {
        if (obj.type !== 'table' || obj.name === name) continue;
        for (const fk of fksOf(obj.name)) {
          if (fk.to_table.toLowerCase() === name.toLowerCase()) {
            referencedBy.push({ from_table: fk.from_table, from_column: fk.from_column, to_column: fk.to_column });
          }
        }
      }

      const { n } = conn.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(name)}`).get();

      return {
        name,
        rowCount: Number(n),
        columns,
        primaryKey,
        references,
        referencedBy,
        auditSupported: false,
        audit: false,
        changes: [],
        relatedChanges: [],
      };
    });
  }

  const changesForRequest = async () => ({ audit: false, changes: [] });

  async function enableAudit() {
    throw Object.assign(new Error('Change history is Postgres-only for now — the table view works on SQLite.'), { status: 501 });
  }

  const probe = () => withDb((conn) => { conn.prepare('SELECT 1').get(); });
  return { getTable, enableAudit, changesForRequest, probe };
}

// "order" → "\"order\"" — safe to put in SQL as an identifier.
function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}
