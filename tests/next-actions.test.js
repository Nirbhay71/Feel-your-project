// Server Actions in Next.js: the loader's rewrite (@feel-dev/next's
// wrap-actions.js), the context each one runs in (@feel-dev/node's next.js),
// the static scan, and how the browser ties a request to a component.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { wrapActions } from '../packages/next/src/wrap-actions.js';
import { transformForNext } from '../packages/next/src/transform.js';
import { trackPeers } from '../packages/next/src/peer.js';
import { runServerAction, wrapServerAction } from '../packages/next/src/runtime.js';
import { parseCode } from '../packages/agent/src/ast.js';
import { possibleCalls } from '../packages/agent/src/static.js';
import { als } from '../packages/node/src/context.js';
import { HEADER } from '../packages/node/src/express.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve('/proj/app/actions.js');

// --- The rewrite -----------------------------------------------------------------

// Rewritten code: still parses, and every line is where it was, with code added at most.
function wrapped(code, file = FILE) {
  const out = wrapActions(code, file);
  parseCode(out.code, file);
  const lines = out.code.split('\n');
  const holds = (line, original) => [...line].reduce((i, c) => (c === original[i] ? i + 1 : i), 0) === original.length;
  code.split('\n').forEach((line, i) => assert.ok(holds(lines[i], line), `line ${i + 1}: ${lines[i]}`));
  return lines;
}

// The { line, name } each action reports.
const reported = (lines) => [...lines.join('\n').matchAll(/"line":(\d+),"name":("[^"]*"|null)\}/g)].map((m) => [Number(m[1]), JSON.parse(m[2])]);

test('wrapActions: exported actions are wrapped in place, and no line moves', () => {
  const lines = wrapped(`'use server';
import { db } from './db';

export async function addItem(data) {
  return db.add(data);
}
export const removeItem = async (id) => db.remove(id);
export const rename = withUser(async (id) => {
  return db.rename(id);
});
function helper() {}
`);
  assert.match(lines[3], /^export async function addItem\(data\) \{; return __feelRunAction\(\{.*"line":4,"name":"addItem"\}, async \(\) => \{$/);
  assert.equal(lines[4], '  return db.add(data);');
  assert.match(lines[6], /^export const removeItem = async \(id\) => __feelRunAction\(\{.*"line":7,"name":"removeItem"\}, async \(\) => db\.remove\(id\)\);$/);
  assert.match(lines[7], /^export const rename = __feelWrapAction\(withUser\(/);
  assert.match(lines[9], /"line":8,"name":"rename"\}\);$/);
  assert.equal(lines[10], 'function helper() {}');
});

test("wrapActions: default and listed exports of a 'use server' file, nothing it keeps to itself", () => {
  const lines = wrapped(`'use server'
async function save() { return 1; }
const drop = async () => ({ ok: true });
async function local() {}
export { save, drop as remove };
export default async function () {}
`);
  assert.deepEqual(reported(lines), [[2, 'save'], [3, 'drop'], [6, null]]);
  assert.match(lines[2], /=> __feelRunAction\(.*, async \(\) => \(\{ ok: true \}\)\);$/, 'an object in parentheses stays one');
  assert.equal(lines[3], 'async function local() {}');
});

test("wrapActions: a function with 'use server' inside, whatever the file", () => {
  const lines = wrapped(`import { db } from './db';
export async function load() { return db.all(); }
export default function Page({ id }) {
  async function save(data) {
    'use server';
    await db.save(id, data);
  }
  return <form action={save}><button formAction={async () => { 'use server'; await db.drop(id); }} /></form>;
}
`, path.resolve('/proj/app/page.jsx'));
  assert.deepEqual(reported(lines), [[4, 'save'], [8, null]]);
  assert.match(lines[4], /^    'use server';; return __feelRunAction\(/, 'the directive stays first');
});

test('wrapActions: leaves alone what has no action, CommonJS, and its own output', () => {
  assert.equal(wrapActions("export async function addItem() {}\n", FILE), null);
  assert.equal(wrapActions("// 'use server' is only mentioned\nexport async function addItem() {}\n", FILE), null);
  assert.equal(wrapActions("'use server';\nexports.addItem = async () => {};\n", FILE), null);
  assert.equal(wrapActions("'use server';\nexport { addItem } from './other';\n", FILE), null);
  const { code } = wrapActions("'use server';\nexport async function addItem() {}\n", FILE);
  assert.equal(wrapActions(code, FILE), null);
});

test('transformForNext: actions are wrapped in the server build only, and a syntax error is left to Next', () => {
  const root = path.resolve('/proj');
  const code = "'use server';\nexport async function addItem() {}\n";
  assert.match(transformForNext(code, FILE, { root, server: true }).code, /__feelRunAction/);
  assert.equal(transformForNext(code, FILE, { root }), null);
  assert.equal(transformForNext("'use server';\nexport async function addItem( {\n", FILE, { root, server: true }), null);
});

// --- Running one -----------------------------------------------------------------

// A rewritten module behind a real HTTP server, as Next calls it: the action
// runs somewhere below the request, and the answer is written after it.
async function serve(t, code, handle) {
  const runtime = pathToFileURL(path.join(HERE, '..', 'packages', 'next', 'src', 'runtime.js')).href;
  const actions = await import(`data:text/javascript,${encodeURIComponent(wrapActions(code, FILE, { runtime }).code)}`);
  trackPeers();
  const server = http.createServer(async (req, res) => {
    const body = JSON.stringify((await handle(actions)) ?? null);
    res.writeHead(200);
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return async (headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { method: 'POST', headers });
    return { body: await res.json(), route: JSON.parse(decodeURIComponent(res.headers.get(HEADER) ?? 'null')) };
  };
}

const CONTEXT = pathToFileURL(path.join(HERE, '..', 'packages', 'node', 'src', 'context.js')).href;
const ACTIONS = `'use server';
import { als } from ${JSON.stringify(CONTEXT)};
const query = (sql) => als.getStore()?.queries.push({ sql });
export async function addItem(name) {
  query('INSERT ' + name + arguments.length);
  await null;
  return removeItem(name);
}
export async function removeItem(name) { query('DELETE ' + name); return name; }
export const twice = ((fn) => async (...args) => [await fn(...args), await fn(...args)])(async (name) => { query('UPDATE ' + name); return name; });
`;

test('the action a request asks for reports itself and its SQL; one it calls is part of it', async (t) => {
  const post = await serve(t, ACTIONS, (actions) => actions.addItem('a', 'b'));
  const { body, route } = await post({ 'Next-Action': 'abc' });
  assert.equal(body, 'a');
  assert.equal(route.method, 'ACTION');
  assert.equal(route.path, 'addItem');
  assert.deepEqual(route.handlers, [{ file: FILE, line: 4, name: 'addItem', index: 0, direct: true }]);
  assert.deepEqual(route.queries.map((q) => q.sql), ['INSERT a2', 'DELETE a']);
});

test('an action made by a call keeps its arguments and result', async (t) => {
  const post = await serve(t, ACTIONS, (actions) => actions.twice('a'));
  const { body, route } = await post({ 'Next-Action': 'abc' });
  assert.deepEqual(body, ['a', 'a']);
  assert.equal(route.path, 'twice');
  assert.deepEqual(route.queries.map((q) => q.sql), ['UPDATE a', 'UPDATE a']);
  assert.equal(wrapServerAction(3, {}), 3, 'no function: as it is');
});

test('a page that calls an action while it renders, and a call outside a request, just run', async (t) => {
  const post = await serve(t, ACTIONS, (actions) => actions.addItem('a'));
  assert.deepEqual(await post(), { body: 'a', route: null });
  assert.equal(await runServerAction({ file: FILE, line: 1, name: 'x' }, () => als.getStore() ?? 'no context'), 'no context');
});

test('an action that throws still reports its SQL, and the error goes on', async (t) => {
  const post = await serve(t, `'use server';
import { als } from ${JSON.stringify(CONTEXT)};
export async function fail() { als.getStore().queries.push({ sql: 'SELECT 1' }); throw new Error('boom'); }
`, (actions) => actions.fail().catch((err) => err.message));
  const { body, route } = await post({ 'Next-Action': 'abc' });
  assert.equal(body, 'boom');
  assert.deepEqual(route.queries.map((q) => q.sql), ['SELECT 1']);
});

// --- The static scan ---------------------------------------------------------------

test('static: the actions a component refers to are its possible calls, with their SQL', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-actions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, code) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  };
  write('package.json', '{}');
  write('app/actions.js', `'use server';
import { notify } from '../lib/notify';
export async function addItem(data) {
  await pool.query('INSERT INTO items (name) VALUES ($1)', [data]);
  await notify();
}
export const removeItem = async (id) => pool.query('DELETE FROM items WHERE id = $1', [id]);
`);
  write('lib/notify.js', `export async function notify() {
  await fetch('/api/hook');
  await pool.query('UPDATE alerts SET n = n + 1');
}
`);
  write('app/page.jsx', `import { useActionState } from 'react';
import { addItem, removeItem } from './actions';
export function Form() {
  const [, action] = useActionState(addItem, null);
  return <form action={action} />;
}
export function Remove({ id }) {
  const onRemove = () => removeItem(id);
  return <button onClick={onRemove}>x</button>;
}
export default function Page() {
  return <form action={async () => { 'use server'; await pool.query('SELECT 1 FROM users'); }} />;
}
`);
  const callsOf = async (component) => {
    const calls = await possibleCalls({
      abs: path.join(root, 'app/page.jsx'), component, rootDir: root, display: (abs) => path.relative(root, abs).split(path.sep).join('/'),
    });
    return calls.map((c) => [c.method, c.url, c.site.line, c.route.line, c.route.queries.flatMap((q) => q.tables.map((table) => table.name))]);
  };
  // No fetch('/api/hook'): the browser doesn't send it, the server does.
  assert.deepEqual(await callsOf('Form'), [['ACTION', 'addItem', 3, 3, ['items', 'alerts']]]);
  assert.deepEqual(await callsOf('Remove'), [['ACTION', 'removeItem', 7, 7, ['items']]]);
  assert.deepEqual(await callsOf('Page'), [['ACTION', 'inline action', 11, 12, ['users']]]);
});

// --- The browser -------------------------------------------------------------------

const source = (file) => fs.readFileSync(path.join(HERE, '..', 'packages', 'client', 'src', file), 'utf8');

test('a request sent while a form is submitted belongs to the component that wrote the form', async () => {
  const response = { status: 200, headers: { get: () => null }, json: async () => ({ frames: [] }) };
  const window = { fetch: async () => response };
  const context = vm.createContext({ window, XMLHttpRequest: class { open() {} send() {} }, parseSupabaseRequest: () => null, performance, Headers, setTimeout });
  vm.runInContext(source('network.js').replace(/^import .*$/gm, '').replace(/^export \{.*$/gm, '').replace(/\bexport /g, ''), context);
  const form = { file: 'components/AddItem.jsx', line: 8, column: 5, component: 'AddItem' };
  const action = { method: 'POST', headers: { 'Next-Action': 'abc' } };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  context.formSubmitted(form);
  await null; // Next awaits before it sends
  await window.fetch('/', action);
  await window.fetch('/api/items', { method: 'POST' });
  await settle();
  await window.fetch('/', action); // no form any more
  await settle();

  const frames = vm.runInContext('getRequests()', context).map((r) => r.frames.map((f) => `${f.fn}@${f.file}:${f.line}`).join());
  assert.deepEqual([...frames], ['AddItem@components/AddItem.jsx:8', '', '']);
});

test('the panel: an action is the same call as its static one, and two of them on one page stay apart', () => {
  const panel = source('panel.js');
  const between = (from, to) => panel.slice(panel.indexOf(from), panel.indexOf(to));
  const context = vm.createContext({});
  vm.runInContext(between('function callOf(', '// A static call, drawn') + between('function actionFrames(', '// A shared function (an SWR'), context);
  const request = (line, frames = []) => ({ method: 'POST', url: '/', frames, backend: { method: 'ACTION', path: 'x', handlers: [{ file: FILE, line }] } });
  const call = (line) => ({ method: 'ACTION', url: 'x', chain: [{ fn: 'List' }, { fn: 'onRemove' }], route: { method: 'ACTION', path: 'x', file: FILE, line } });
  const fetched = { method: 'POST', url: '/', backend: null };

  assert.equal(context.sameCall(request(4), call(4)), true);
  assert.equal(context.sameCall(request(4), call(9)), false);
  assert.equal(context.sameCall(fetched, call(4)), false);
  assert.equal(context.sameCall({ method: 'POST', url: '/', backend: { method: 'ACTION', path: 'x', handlers: [] } }, call(4)), false);
  assert.equal(context.sameCall(request(4), { method: 'ACTION', url: 'x', route: null }), false);
  assert.equal(context.sameCall({ method: 'POST', url: '/', backend: { method: 'ACTION', path: 'x', handlers: [] } }, { method: 'ACTION', url: 'x', route: null }), false);
  assert.equal(context.callOf({ method: 'POST', url: '/', backend: { method: 'ACTION', path: 'x' } }), 'POST /');
  assert.notEqual(context.callOf(request(4)), context.callOf(request(9)));
  assert.equal(context.callOf(fetched), 'POST /');

  assert.equal(context.actionFrames(request(4), [call(9), call(4)]).map((f) => f.fn).join(), 'onRemove,List');
  assert.equal(context.actionFrames(request(4), [call(9)]), null);
  assert.equal(context.actionFrames(request(4, [{ component: 'AddItem' }]), [call(4)]), null, 'a form sent it');
});
