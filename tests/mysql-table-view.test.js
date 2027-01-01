// The MySQL / MariaDB table view (agent/src/mysql-db.js).
//
// What information_schema answers differs between MySQL and MariaDB, so the
// main tests need a real server: set FEEL_MYSQL_URL to one where the user may
// create databases (CI runs MySQL 8 and MariaDB). They work in a database of
// their own and drop it afterwards. Without the variable they are skipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { createAgentHandler } from '../packages/agent/src/index.js';
import { createMysqlDb } from '../packages/agent/src/mysql-db.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVER_URL = process.env.FEEL_MYSQL_URL;
const UNREACHABLE = 'mysql://u:secret@127.0.0.1:1/x';

function caller(database) {
  const agent = createAgentHandler({ root: ROOT, projectRoot: ROOT, database });
  return (method, url) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    const headers = { host: 'localhost', 'x-feel': '1' };
    return agent.handle({ method, pathname, searchParams, headers, readBody: async () => '' });
  };
}

// --- Without a server -----------------------------------------------------------

test('mysql: an unreachable server is a connection error, not "Postgres-only"', async () => {
  const res = await caller(UNREACHABLE)('GET', '/db/table?name=users');
  assert.equal(res.status, 500);
  assert.match(res.body.error, /ECONNREFUSED/);
  assert.ok(!res.body.error.includes('secret'));
});

test('mysql: change history is off, quietly for reads and with a reason when asked for', async () => {
  const call = caller(UNREACHABLE); // neither may need a connection
  assert.deepEqual(await call('GET', '/db/changes?request=abc'), { status: 200, body: { audit: false, changes: [] } });
  const audit = await call('POST', '/db/audit');
  assert.equal(audit.status, 501);
  assert.match(audit.body.error, /Postgres-only/);
});

test('mysql: diagnostics probe the server and name it', async () => {
  const { body } = await caller(UNREACHABLE)('GET', '/diagnostics');
  const check = body.checks.find((c) => c.id === 'database');
  assert.equal(check.status, 'error');
  assert.match(check.message, /MySQL/);
  assert.ok(!JSON.stringify(body).includes('secret'));
});

// --- With a server --------------------------------------------------------------

test('mysql: table view on a real server', { skip: !SERVER_URL && 'set FEEL_MYSQL_URL' }, async (t) => {
  const name = `feel_test_${process.pid}`;
  const other = `${name}_other`;
  const url = new URL(SERVER_URL);
  url.pathname = '';
  const admin = await mysql.createConnection({ uri: url.href, multipleStatements: true });
  t.after(async () => {
    await admin.query(`DROP DATABASE IF EXISTS ${name}; DROP DATABASE IF EXISTS ${other}`);
    await admin.end();
  });

  await admin.query(`
    CREATE DATABASE ${other};
    CREATE TABLE ${other}.regions (id int PRIMARY KEY);
    CREATE TABLE ${other}.users (id int PRIMARY KEY, elsewhere int);
    CREATE DATABASE ${name};
    USE ${name};
    CREATE TABLE users (
      id        int AUTO_INCREMENT PRIMARY KEY,
      email     varchar(255) NOT NULL,
      status    varchar(20) NOT NULL DEFAULT 'it''s new',
      nickname  varchar(50) DEFAULT NULL,
      word      varchar(10) DEFAULT 'NULL',
      region_id int,
      FOREIGN KEY (region_id) REFERENCES ${other}.regions (id)
    );
    CREATE TABLE orders (
      id          int AUTO_INCREMENT PRIMARY KEY,
      user_id     int NOT NULL,
      approved_by int,
      parent_id   int,
      CONSTRAINT orders_user     FOREIGN KEY (user_id)     REFERENCES users (id),
      CONSTRAINT orders_approver FOREIGN KEY (approved_by) REFERENCES users (id),
      CONSTRAINT orders_parent   FOREIGN KEY (parent_id)   REFERENCES orders (id)
    );
    CREATE TABLE order_lines (
      line     int NOT NULL,
      order_id int NOT NULL,
      PRIMARY KEY (order_id, line),
      CONSTRAINT lines_order FOREIGN KEY (order_id) REFERENCES orders (id)
    );
    CREATE TABLE line_notes (
      id int PRIMARY KEY, o int, l int,
      CONSTRAINT notes_line FOREIGN KEY (o, l) REFERENCES order_lines (order_id, line)
    );
    CREATE TABLE \`odd \`\`na'me\` (note text);
    CREATE VIEW active_users AS SELECT id, email FROM users;
    INSERT INTO users (email) VALUES ('a@x'), ('b@x');
    INSERT INTO orders (user_id) VALUES (1), (1), (2);
  `);

  url.pathname = `/${name}`;
  const call = caller(url.href);
  const table = async (n) => {
    const res = await call('GET', `/db/table?name=${encodeURIComponent(n)}`);
    assert.equal(res.status, 200, res.body.error);
    return res.body;
  };

  await t.test('columns, primary key and row count', async () => {
    const users = await table('users');
    assert.equal(users.name, 'users');
    assert.equal(users.rowCount, 2);
    assert.deepEqual(users.primaryKey, ['id']);
    // This database's users, not the one next door; in table order.
    assert.deepEqual(users.columns.map((c) => c.name), ['id', 'email', 'status', 'nickname', 'word', 'region_id']);
    assert.match(users.columns[0].type, /^int/); // MariaDB says int(11)
    assert.deepEqual(users.columns[1], { name: 'email', type: 'varchar(255)', nullable: false, default: null });
  });

  await t.test('defaults read the same on MySQL and MariaDB', async () => {
    const byName = Object.fromEntries((await table('users')).columns.map((c) => [c.name, c.default]));
    assert.equal(byName.status, "it's new");
    assert.equal(byName.nickname, null);
    assert.equal(byName.word, 'NULL'); // the text, not "no default"
  });

  await t.test('foreign keys in both directions; self-references only as references', async () => {
    const orders = await table('orders');
    assert.deepEqual(orders.references, [
      { from_column: 'approved_by', to_table: 'users', to_column: 'id' },
      { from_column: 'parent_id', to_table: 'orders', to_column: 'id' },
      { from_column: 'user_id', to_table: 'users', to_column: 'id' },
    ]);
    assert.deepEqual(orders.referencedBy, [{ from_table: 'order_lines', from_column: 'order_id', to_column: 'id' }]);

    const users = await table('users');
    assert.deepEqual(users.referencedBy, [
      { from_table: 'orders', from_column: 'approved_by', to_column: 'id' },
      { from_table: 'orders', from_column: 'user_id', to_column: 'id' },
    ]);
  });

  await t.test('composite keys keep their column order and pairs', async () => {
    const lines = await table('order_lines');
    assert.deepEqual(lines.primaryKey, ['order_id', 'line']);
    assert.deepEqual(lines.referencedBy, [
      { from_table: 'line_notes', from_column: 'o', to_column: 'order_id' },
      { from_table: 'line_notes', from_column: 'l', to_column: 'line' },
    ]);
    assert.deepEqual(lines.indexes[0], { name: 'PRIMARY', unique: true, primary: true, columns: ['order_id', 'line'] });
  });

  await t.test('a key into another database names that database and opens it', async () => {
    assert.deepEqual((await table('users')).references, [{ from_column: 'region_id', to_table: `${other}.regions`, to_column: 'id' }]);
    const regions = await table(`${other}.regions`);
    assert.equal(regions.name, `${other}.regions`);
    assert.deepEqual(regions.primaryKey, ['id']);
  });

  await t.test('views, and names that need quoting', async () => {
    const view = await table('active_users');
    assert.equal(view.rowCount, 2);
    assert.deepEqual(view.primaryKey, []);
    assert.equal((await table("odd `na'me")).rowCount, 0);
  });

  await t.test('unknown tables are 404, also for hostile names', async () => {
    for (const n of ['nope', "x' OR '1'='1", "x\\' OR 1=1 -- "]) {
      assert.equal((await call('GET', `/db/table?name=${encodeURIComponent(n)}`)).status, 404, n);
    }
  });

  await t.test('table names follow the case rules of the server', async () => {
    const [[{ mode }]] = await admin.query('SELECT @@lower_case_table_names AS mode');
    const res = await call('GET', '/db/table?name=ORDERS');
    if (mode === 0) return assert.equal(res.status, 404);
    assert.equal(res.body.name, 'orders');
    assert.equal(res.body.references.length, 3);
    assert.equal(res.body.referencedBy.length, 1);
  });

  await t.test('mariadb:// works; no change history; diagnostics are ok', async () => {
    const mariadb = caller(url.href.replace(/^\w+:/, 'mariadb:'));
    const { body } = await mariadb('GET', '/db/table?name=users');
    assert.equal(body.auditSupported, false);
    assert.equal(body.audit, false);
    assert.deepEqual([body.changes, body.relatedChanges], [[], []]);
    const { checks } = (await mariadb('GET', '/diagnostics')).body;
    assert.equal(checks.find((c) => c.id === 'database').status, 'ok');
  });

  await t.test('a URL without a database says so', async () => {
    const bare = new URL(url);
    bare.pathname = '';
    await assert.rejects(createMysqlDb(bare.href).getTable('users'), /no database name/);
  });
});
