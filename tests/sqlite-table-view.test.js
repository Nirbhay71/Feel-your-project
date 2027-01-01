// The SQLite table view (agent/src/sqlite-db.js) against a real temp database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createAgentHandler } from '../packages/agent/src/index.js';
import { sqliteFilePath } from '../packages/agent/src/sqlite-db.js';

function createFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-sqlite-view-'));
  const dbPath = path.join(dir, 'dev.db');
  const db = new Database(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member'
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      parent_id INTEGER REFERENCES orders(id)
    );
    CREATE TABLE order_items (
      order_id INTEGER NOT NULL,
      line_no INTEGER NOT NULL,
      PRIMARY KEY (order_id, line_no),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );
    CREATE VIEW active_users AS SELECT id, email FROM users;
    INSERT INTO users (email) VALUES ('a@x'), ('b@x');
    INSERT INTO orders (user_id) VALUES (1), (2);
  `);
  db.close();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const agent = createAgentHandler({ root: dir, projectRoot: dir, database: 'file:./dev.db' });
  const call = (method, url) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    return agent.handle({ method, pathname, searchParams, headers: { host: 'localhost', 'x-feel': '1' }, readBody: async () => '' });
  };
  return { dir, dbPath, call };
}

test('sqliteFilePath handles file: and sqlite: URL formats', () => {
  assert.equal(sqliteFilePath('file:./dev.db', '/app'), path.resolve('/app', './dev.db'));
  assert.equal(sqliteFilePath('sqlite:./dev.db', '/app'), path.resolve('/app', './dev.db'));
  assert.equal(sqliteFilePath('sqlite://./dev.db', '/app'), path.resolve('/app', './dev.db'));
});

test('sqlite table view: columns, defaults, keys, relations, views and diagnostics', async (t) => {
  const { call } = createFixture(t);

  const users = (await call('GET', '/db/table?name=users')).body;
  assert.equal(users.name, 'users');
  assert.equal(users.rowCount, 2);
  assert.deepEqual(users.primaryKey, ['id']);
  assert.deepEqual(users.columns, [
    { name: 'id', type: 'INTEGER', nullable: true, default: null },
    { name: 'email', type: 'TEXT', nullable: false, default: null },
    { name: 'role', type: 'TEXT', nullable: false, default: "'member'" },
  ]);
  assert.deepEqual(users.referencedBy, [{ from_table: 'orders', from_column: 'user_id', to_column: 'id' }]);
  assert.equal(users.auditSupported, false);
  assert.equal(users.audit, false);

  const orders = (await call('GET', '/db/table?name=ORDERS')).body;
  assert.equal(orders.name, 'orders');
  assert.deepEqual(orders.references, [
    { from_column: 'parent_id', to_table: 'orders', to_column: 'id' },
    { from_column: 'user_id', to_table: 'users', to_column: 'id' },
  ]);
  assert.deepEqual(orders.referencedBy, [{ from_table: 'order_items', from_column: 'order_id', to_column: 'id' }]);

  const items = (await call('GET', '/db/table?name=order_items')).body;
  assert.deepEqual(items.primaryKey, ['order_id', 'line_no']);

  const view = (await call('GET', '/db/table?name=active_users')).body;
  assert.equal(view.rowCount, 2);
  assert.deepEqual(view.primaryKey, []);

  assert.equal((await call('GET', '/db/table?name=missing')).status, 404);
  assert.deepEqual(await call('GET', '/db/changes?request=abc'), { status: 200, body: { audit: false, changes: [] } });
  assert.equal((await call('POST', '/db/audit')).status, 501);

  const diag = (await call('GET', '/diagnostics')).body;
  assert.equal(diag.checks.find((c) => c.id === 'database').status, 'ok');
  assert.match(diag.checks.find((c) => c.id === 'database').message, /SQLite/);
});
