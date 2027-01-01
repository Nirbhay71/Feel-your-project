import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { als } from '../packages/node/src/context.js';
import { instrumentNodeSqlite } from '../packages/node/src/index.js';

const require = createRequire(import.meta.url);
let nodeSqlite = null;
try {
  nodeSqlite = require('node:sqlite');
} catch {
  // Node < 22.5
}

const THIS_FILE = fileURLToPath(import.meta.url);

test('node:sqlite records exec, all, get, run, iterate, and errors', { skip: !nodeSqlite && 'node:sqlite requires Node 22.5+' }, () => {
  instrumentNodeSqlite(nodeSqlite);
  const db = new nodeSqlite.DatabaseSync(':memory:');
  try {
    const ctx = { queries: [] };
    als.run(ctx, () => {
      db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
      const insert = db.prepare('INSERT INTO items (name) VALUES (?)');
      insert.run('Ada');
      insert.run('Grace');
      const all = db.prepare('SELECT * FROM items').all();
      assert.equal(all.length, 2);
      const one = db.prepare('SELECT * FROM items WHERE id = ?').get(1);
      assert.equal(one.name, 'Ada');
      let iterated = 0;
      for (const _row of db.prepare('SELECT * FROM items').iterate()) iterated++;
      assert.equal(iterated, 2);
      assert.throws(() => db.prepare('SELECT * FROM missing_table'));
    });

    assert.equal(ctx.queries.length, 7);
    assert.equal(ctx.queries[0].sql, 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
    assert.equal(ctx.queries[1].rowCount, 1);
    assert.equal(ctx.queries[3].rowCount, 2);
    assert.equal(ctx.queries[4].rowCount, 1);
    assert.equal(ctx.queries[5].rowCount, 2);
    assert.match(ctx.queries[6].error, /no such table: missing_table/);
    assert.ok(ctx.queries.every((q) => q.file === THIS_FILE && typeof q.duration === 'number'));
  } finally {
    db.close();
  }
});
