import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSql, duplicateQueryCounts } from '../packages/client/src/sql-insights.js';
import { buildGraph } from '../packages/client/src/graph.js';

test('normalizeSql collapses literals, numbers, whitespace, and placeholders', () => {
  const a = normalizeSql("SELECT * FROM users WHERE id = 1 AND role = 'admin'");
  const b = normalizeSql("select  *  from users where id = $1 and role = 'guest'");
  assert.equal(a, b);
  assert.equal(
    normalizeSql('SELECT * FROM notes WHERE user_id = @uid AND id = 42'),
    normalizeSql('SELECT * FROM notes WHERE user_id = ? AND id = ?'),
  );
});

test('duplicateQueryCounts flags patterns repeated 3 or more times', () => {
  const queries = [
    { sql: 'SELECT * FROM orders WHERE id = 1' },
    { sql: 'SELECT * FROM orders WHERE id = 2' },
    { sql: 'SELECT * FROM orders WHERE id = 3' },
    { sql: 'SELECT * FROM users WHERE id = 1' },
    { sql: 'SELECT * FROM users WHERE id = 2' },
  ];
  const dupes = duplicateQueryCounts(queries);
  assert.equal(dupes.size, 1);
  assert.equal(dupes.get(normalizeSql(queries[0].sql)), 3);
});

test('buildGraph marks repeated SQL query nodes with warning and count', () => {
  const queries = [1, 2, 3].map((id) => ({
    file: 'orders.js',
    line: 10,
    duration: 2,
    sql: `SELECT * FROM orders WHERE id = ${id}`,
    tables: [{ name: 'orders', access: 'read' }],
  }));
  const { nodes } = buildGraph({
    entry: { component: 'Orders', file: 'Orders.jsx', line: 1 },
    requests: [
      {
        req: {
          method: 'GET',
          url: '/api/orders',
          status: 200,
          duration: 10,
          backend: { method: 'GET', path: '/api/orders', handlers: [{ file: 'orders.js', line: 1, index: 0, name: 'list' }], queries },
        },
        frames: [],
      },
    ],
    tableInfo: new Map(),
  });
  const qn = nodes.get('query:orders.js:10');
  assert.equal(qn.warning, true);
  assert.match(qn.sub, /N\+1 ×3/);
});
