import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { possibleCalls } from '../packages/agent/src/static.js';
import { reachableFunctions } from '../packages/agent/src/graph.js';

const root = fileURLToPath(new URL('./fixtures/context-app/', import.meta.url));
const abs = path.join(root, 'Login.jsx');
const display = (file) => path.relative(root, file).split(path.sep).join('/');

test('renamed context hooks and callbacks resolve only the selected provider function', async () => {
  const calls = await possibleCalls({ abs, component: 'Login', rootDir: root, display });
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [['POST', '/api/login']]);
  assert.ok(calls[0].chain.some((c) => c.fn === 'login'));
  const reach = await reachableFunctions(abs, 'Login', display);
  assert.ok(reach.functions.includes('Auth.jsx#login'));
  assert.ok(reach.direct.includes('Auth.jsx#AuthProvider'));
  assert.ok(!reach.functions.includes('Auth.jsx#profile'));
});

test('ordinary hook return objects are not mistaken for context callbacks', async () => {
  const reach = await reachableFunctions(abs, 'Other', display);
  assert.ok(!reach.functions.includes('Auth.jsx#login'));
  assert.ok(!reach.functions.includes('Auth.jsx#AuthProvider'));
});

test('multiple providers do not guess which callback belongs to the consumer', async () => {
  const reach = await reachableFunctions(path.join(root, 'Ambiguous.jsx'), 'Consumer', display);
  assert.ok(!reach.functions.includes('Ambiguous.jsx#login'));
  assert.ok(!reach.functions.includes('Ambiguous.jsx#First'));
  assert.ok(!reach.functions.includes('Ambiguous.jsx#Second'));
});

test('reassigned callbacks do not retain a context provider attribution', async () => {
  const reach = await reachableFunctions(abs, 'Reassigned', display);
  assert.ok(!reach.functions.includes('Auth.jsx#login'));
  assert.ok(!reach.functions.includes('Auth.jsx#AuthProvider'));
});

test('useMemo-wrapped context provider values resolve callbacks', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-ctx-memo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auth = path.join(dir, 'Auth.jsx');
  const consumer = path.join(dir, 'Consumer.jsx');
  fs.writeFileSync(
    auth,
    [
      "import { createContext, useContext, useMemo } from 'react';",
      'const Ctx = createContext(null);',
      'export function Provider({ children }) {',
      "  const value = useMemo(() => ({ login: () => fetch('/api/memo-login', { method: 'POST' }) }), []);",
      '  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;',
      '}',
      'export const useAuth = () => useContext(Ctx);',
    ].join('\n'),
  );
  fs.writeFileSync(
    consumer,
    [
      "import { useAuth } from './Auth.jsx';",
      'export function Consumer() {',
      '  const { login } = useAuth();',
      '  return <button onClick={login}>Go</button>;',
      '}',
    ].join('\n'),
  );
  const rel = (file) => path.relative(dir, file).split(path.sep).join('/');
  const calls = await possibleCalls({ abs: consumer, component: 'Consumer', rootDir: dir, display: rel });
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [['POST', '/api/memo-login']]);
});
