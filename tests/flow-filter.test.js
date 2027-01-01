import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesRequest, matchesPossible } from '../packages/client/src/filter.js';

const req = {
  method: 'POST',
  url: '/api/orders',
  frames: [{ fn: 'placeOrder', file: 'src/api.js' }],
  backend: {
    method: 'POST',
    path: '/api/orders',
    handlers: [{ name: 'createOrder', file: 'server/orders.js' }],
    queries: [{ sql: 'INSERT INTO orders VALUES ($1)', file: 'server/orders.js', tables: [{ name: 'orders', access: 'write' }] }],
  },
};

const possible = {
  method: 'DELETE',
  url: '/api/notifications/*',
  chain: [{ fn: 'dismiss', file: 'src/Notifications.jsx' }],
  route: {
    method: 'DELETE',
    path: '/api/notifications/:id',
    handler: { name: 'removeNotification', file: 'server/notifications.js' },
    queries: [{ sql: 'DELETE FROM notifications WHERE id = $1', tables: [{ name: 'notifications', access: 'write' }] }],
  },
};

test('matchesRequest matches across method, URL, handlers, SQL, tables, and frames', () => {
  assert.equal(matchesRequest(req, ''), true);
  assert.equal(matchesRequest(req, 'post'), true);
  assert.equal(matchesRequest(req, 'createOrder'), true);
  assert.equal(matchesRequest(req, 'INSERT INTO ORDERS'), true);
  assert.equal(matchesRequest(req, 'placeOrder'), true);
  assert.equal(matchesRequest(req, 'invoices'), false);
});

test('matchesPossible matches static calls and routes', () => {
  assert.equal(matchesPossible(possible, '  '), true);
  assert.equal(matchesPossible(possible, 'notifications'), true);
  assert.equal(matchesPossible(possible, 'dismiss'), true);
  assert.equal(matchesPossible(possible, 'orders'), false);
});
