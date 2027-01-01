// The agent's own gates, shared by Vite and Next.js (@feel-dev/agent's
// createAgentHandler): which files /source may read, and which requests are
// refused before any route runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAgentHandler } from '../packages/agent/src/index.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-gates-'));
const FILES = ['src/App.jsx', 'dist/assets/index.js', '.next/server/app/page.js', 'build/main.js', 'coverage/lcov-report/x.js', '.vite/deps/react.js', '.svelte-kit/output/a.js', '.turbo/x.js', 'src/build-info.js'];
for (const rel of FILES) {
  fs.mkdirSync(path.dirname(path.join(ROOT, rel)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, rel), 'export function f() {\n  return 1;\n}\n');
}

const agent = createAgentHandler({ root: ROOT, projectRoot: ROOT });
const get = (file, headers = {}) =>
  agent.handle({
    method: 'GET',
    pathname: '/source',
    searchParams: new URLSearchParams({ file, line: '2' }),
    headers: { host: 'localhost:5173', ...headers },
    readBody: async () => '',
    origin: 'http://localhost:5173',
  });

test('/source never reads build output (.next, dist, build, coverage, …)', async () => {
  assert.equal((await get('src/App.jsx')).status, 200);
  assert.equal((await get('src/build-info.js')).status, 200, 'only whole folder names count');
  for (const rel of FILES.filter((f) => !f.startsWith('src/'))) assert.equal((await get(rel)).status, 403, rel);
});

test('a cross-site request is refused even without an Origin header', async () => {
  assert.equal((await get('src/App.jsx', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await get('src/App.jsx', { 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await get('src/App.jsx', { 'sec-fetch-site': 'none' })).status, 200, 'typed into the address bar');
});

test('POST bodies above 1 MB are rejected with 413', async () => {
  const { Readable } = await import('node:stream');
  const { createAgent } = await import('../packages/agent/src/index.js');
  const middleware = createAgent({ root: ROOT, projectRoot: ROOT });
  const req = Readable.from([Buffer.alloc(1024 * 1024 + 1, 'a')]);
  req.method = 'POST';
  req.url = '/sql';
  req.headers = { host: 'localhost:5173', 'x-feel': '1' };
  const res = {
    statusCode: 0,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    end(data) { this.body = JSON.parse(data); },
  };
  await middleware(req, res, () => {});
  assert.equal(res.statusCode, 413);
});

test('SQLite URLs use the SQLite adapter and report missing files cleanly', async () => {
  const sqliteAgent = createAgentHandler({ root: ROOT, projectRoot: ROOT, database: 'file:./missing-dev.db' });
  const diagRes = await sqliteAgent.handle({
    method: 'GET',
    pathname: '/diagnostics',
    searchParams: new URLSearchParams(),
    headers: { host: 'localhost:5173' },
    readBody: async () => '',
    origin: 'http://localhost:5173',
  });
  assert.equal(diagRes.status, 200);
  const check = diagRes.body.checks.find((c) => c.id === 'database');
  assert.equal(check.status, 'error');
  assert.match(check.message, /SQLite/);

  const auditRes = await sqliteAgent.handle({
    method: 'POST',
    pathname: '/db/audit',
    searchParams: new URLSearchParams(),
    headers: { host: 'localhost:5173', 'x-feel': '1' },
    readBody: async () => '',
    origin: 'http://localhost:5173',
  });
  assert.equal(auditRes.status, 501);
  assert.match(auditRes.body.error, /Postgres-only/);
});

test('resolveHandler flattens nested middleware arrays', async () => {
  const { resolveHandler } = await import('../packages/agent/src/handler.js');
  const routeFile = path.join(ROOT, 'src/routes.js');
  fs.writeFileSync(
    routeFile,
    [
      'const mw1 = (req, res, next) => next();',
      'const mw2 = (req, res, next) => next();',
      'function finalHandler(req, res) { return 1; }',
      "router.get('/items', [mw1, mw2], finalHandler);",
    ].join('\n'),
  );
  const resolved = await resolveHandler(routeFile, 4, 2);
  assert.equal(resolved.file, routeFile);
  assert.equal(resolved.line, 3);
});

test('/source refuses symlinks pointing outside the project', async (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'secret.js'), 'export const s = 1;\n');
  const linkDir = path.join(ROOT, 'src/outside-link');
  try {
    fs.symlinkSync(outside, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    if (err.code === 'EPERM') return t.skip('symlinks/junctions not permitted in this environment');
    throw err;
  }
  assert.equal((await get('src/outside-link/secret.js')).status, 403);
});

test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
