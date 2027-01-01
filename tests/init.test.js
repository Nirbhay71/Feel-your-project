import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discover } from '../packages/init/src/detect.js';
import { planSetup, applyPlan, safeFile } from '../packages/init/src/setup.js';
import { configEdit, firstImport } from '../packages/init/src/transform.js';

const cli = fileURLToPath(new URL('../packages/init/bin/feel-init.js', import.meta.url));
function fixture(t, framework = 'vite') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-init-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, content) => { const dest = path.join(root, file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, content); };
  const deps = framework === 'vite' ? { react: '^19.0.0', vite: '^7.0.0', '@vitejs/plugin-react': '^5.0.0' } : { react: '^19.0.0', next: '^16.0.0' };
  write('package.json', JSON.stringify({ type: 'module', dependencies: deps }));
  if (framework === 'vite') write('vite.config.js', "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n// keep this comment\nexport default defineConfig({ plugins: [react()], server: { port: 4321 } });\n");
  else write('src/app/page.tsx', 'export default function Page() { return null; }');
  const plan = () => planSetup({ root, app: discover(root).find((p) => p.framework) });
  return { root, write, plan };
}

test('Vite setup preserves config, inserts Feel first, backs up and is idempotent', (t) => {
  const f = fixture(t);
  const before = fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8');
  applyPlan(f.plan());
  const after = fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8');
  assert.match(after, /plugins: \[feelPlugin\(\), react\(\)\]/);
  assert.ok(after.includes('// keep this comment') && after.includes('port: 4321'));
  assert.equal(fs.readFileSync(path.join(f.root, 'vite.config.js.feel-backup'), 'utf8'), before);
  assert.equal(f.plan().edits.length, 0);
});

test('Next setup merges instrumentation and uses src/app with TypeScript', (t) => {
  const f = fixture(t, 'next');
  f.write('tsconfig.json', '{}');
  f.write('next.config.mjs', 'export default { poweredByHeader: false };\n');
  f.write('src/instrumentation.ts', 'export async function register() { await existingTelemetry(); }\n');
  f.write('src/instrumentation-client.ts', "'use client';\nimport './telemetry';\n");
  const plan = f.plan();
  assert.equal(plan.manual.length, 0);
  applyPlan(plan);
  assert.match(fs.readFileSync(path.join(f.root, 'next.config.mjs'), 'utf8'), /feelWithNext\(\{ poweredByHeader: false \}\)/);
  const server = fs.readFileSync(path.join(f.root, 'src/instrumentation.ts'), 'utf8');
  assert.ok(server.includes('existingTelemetry()') && server.includes("process.env.NODE_ENV === 'development'"));
  const client = fs.readFileSync(path.join(f.root, 'src/instrumentation-client.ts'), 'utf8');
  assert.ok(client.startsWith("'use client';") && client.indexOf('@feel-dev/next/client') < client.indexOf('./telemetry'));
  assert.ok(fs.existsSync(path.join(f.root, 'src/app/%5F%5Ffeel/[...path]/route.ts')));
  assert.equal(f.plan().edits.length, 0);
});

test('existing agent route and unsupported instrumentation are preserved with manual steps', (t) => {
  const f = fixture(t, 'next');
  f.write('src/app/%5F%5Ffeel/[...path]/route.js', 'export const GET = customHandler;');
  f.write('src/instrumentation.js', 'export const register = makeRegister();');
  const plan = f.plan();
  assert.equal(plan.manual.length, 2);
  applyPlan(plan);
  assert.equal(fs.readFileSync(path.join(f.root, 'src/instrumentation.js'), 'utf8'), 'export const register = makeRegister();');
});

test('dynamic Vite configs get instructions instead of destructive edits', (t) => {
  const f = fixture(t);
  f.write('vite.config.js', "export default createConfig(process.env.MODE);\n");
  const plan = f.plan();
  assert.equal(plan.manual.length, 1);
  assert.equal(plan.edits.length, 0);
});

test('changed files invalidate the entire preview before any write', (t) => {
  const f = fixture(t);
  const plan = f.plan();
  f.write('vite.config.js', 'export default {};');
  assert.throws(() => applyPlan(plan), /changed after preview/);
  assert.ok(!fs.existsSync(path.join(f.root, '.gitignore')));
});

test('workspace detection distinguishes Next from React + Vite and Express', (t) => {
  const f = fixture(t);
  f.write('apps/web/package.json', JSON.stringify({ dependencies: { next: '^16.0.0', react: '^19.0.0' } }));
  f.write('apps/api/package.json', JSON.stringify({ main: 'src/server.js', dependencies: { express: '^5.0.0' } }));
  f.write('apps/api/src/server.js', "'use strict';\nrequire('dotenv').config();\n");
  const projects = discover(f.root);
  assert.deepEqual(projects.filter((p) => p.framework).map((p) => p.framework).sort(), ['next', 'vite']);
  const plan = planSetup({ root: f.root, app: projects.find((p) => p.framework === 'vite'), backend: projects.find((p) => p.express) });
  applyPlan(plan);
  const code = fs.readFileSync(path.join(f.root, 'apps/api/src/server.js'), 'utf8');
  assert.ok(code.startsWith("'use strict';") && code.indexOf('@feel-dev/node/register') < code.indexOf('dotenv'));
});

test('CJS Vite config and ESM server imports remain repeatable', () => {
  const code = "const { defineConfig } = require('vite'); module.exports = defineConfig({ plugins: [] });";
  const after = configEdit(code, 'vite.config.cjs', 'vite', '..');
  assert.equal(configEdit(after, 'vite.config.cjs', 'vite', '..'), after);
  const esm = firstImport("import './routes.js';", 'server.ts', '@feel-dev/node/register', true);
  assert.match(esm, /import '@feel-dev\/node\/register'/);
  assert.equal(firstImport(esm, 'server.ts', '@feel-dev/node/register', true), esm);
});

test('CLI dry-run makes no edits and ambiguous workspaces require a selection', (t) => {
  const f = fixture(t);
  const before = fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8');
  const result = spawnSync(process.execPath, [cli, '--dry-run'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes('Detected React + Vite'));
  assert.equal(fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8'), before);
  f.write('apps/other/package.json', JSON.stringify({ dependencies: { react: '^19', vite: '^7' } }));
  const ambiguous = spawnSync(process.execPath, [cli, '--yes', '--dry-run'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, /--app/);
});

test('Next 15 is rejected before setup', (t) => {
  const f = fixture(t, 'next');
  f.write('package.json', JSON.stringify({ dependencies: { next: '^15.5.0', react: '^19' } }));
  assert.throws(f.plan, /Next.js 16/);
});

test('CLI applies setup without installing and repeat runs preserve files', (t) => {
  const f = fixture(t);
  const run = () => spawnSync(process.execPath, [cli, '--yes', '--no-install'], { cwd: f.root, encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const after = fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8');
  assert.match(after, /feelPlugin\(\)/);
  assert.equal(run().status, 0);
  assert.equal(fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8'), after);
  assert.ok(!fs.existsSync(path.join(f.root, 'vite.config.js.feel-backup.1')));
  assert.ok(!fs.existsSync(path.join(f.root, 'package-lock.json')));
});

test('CLI previews pnpm install command in a pnpm project without writing', (t) => {
  const f = fixture(t);
  f.write('pnpm-lock.yaml', 'lockfileVersion: 9');
  const before = fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8');
  const result = spawnSync(process.execPath, [cli, '--dry-run'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pnpm add -D @feel-dev\/vite-plugin/);
  assert.equal(fs.readFileSync(path.join(f.root, 'vite.config.js'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(f.root, '.gitignore')));
});

test('installCommand and parseArgs support pnpm/yarn/bun and --flag=value syntax', async () => {
  const { installCommand, parseArgs } = await import('../packages/init/src/setup.js');
  assert.deepEqual(installCommand('npm', ['pkg']), { bin: 'npm', args: ['install', '--save-dev', 'pkg'] });
  assert.deepEqual(installCommand('pnpm', ['pkg']), { bin: 'pnpm', args: ['add', '-D', 'pkg'] });
  assert.deepEqual(installCommand('yarn', ['pkg']), { bin: 'yarn', args: ['add', '-D', 'pkg'] });
  assert.deepEqual(installCommand('bun', ['pkg']), { bin: 'bun', args: ['add', '-d', 'pkg'] });
  const parsed = parseArgs(['--app=apps/web', '--backend=apps/api', '--dry-run']);
  assert.deepEqual(parsed.options, { app: 'apps/web', backend: 'apps/api' });
  assert.ok(parsed.flags.has('--dry-run'));
  assert.throws(() => parseArgs(['--backend=apps/api', '--no-backend']), /not both/);
});

test('setup refuses paths and symlinks outside the chosen project', (t) => {
  const f = fixture(t);
  const external = fixture(t);
  assert.throws(() => safeFile(f.root, path.join(external.root, 'config.js')), /outside/);
  try {
    fs.symlinkSync(external.root, path.join(f.root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    if (err.code === 'EPERM') return t.skip('symlinks/junctions not permitted in this environment');
    throw err;
  }
  assert.throws(() => safeFile(f.root, path.join(f.root, 'linked', 'config.js')), /symlink/);
});

test('legacy integrations require manual migration', () => {
  assert.throws(() => configEdit("import feel from '@feel/vite-plugin'; export default { plugins: [feel()] };", 'vite.config.js', 'vite'), /Legacy/);
  assert.throws(() => firstImport("require('@feel/node/register');", 'server.cjs', '@feel-dev/node/register', true), /Legacy/);
});

test('serverEntry skips flag values like --import preload scripts', async (t) => {
  const { serverEntry } = await import('../packages/init/src/detect.js');
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root, 'preload.js'), '');
  fs.writeFileSync(path.join(f.root, 'server.js'), '');
  const entry = serverEntry({
    dir: f.root,
    pkg: { scripts: { dev: 'node --import ./preload.js --watch server.js' } },
  });
  assert.equal(entry, path.join(f.root, 'server.js'));
});

test('compatVersionRange matches sibling patch versions and preserves prereleases', async () => {
  const { compatVersionRange } = await import('../packages/init/src/setup.js');
  assert.equal(compatVersionRange('0.3.1'), '^0.3.0');
  assert.equal(compatVersionRange('0.3.0'), '^0.3.0');
  assert.equal(compatVersionRange('1.4.2'), '^1.4.0');
  assert.equal(compatVersionRange('0.4.0-beta.1'), '^0.4.0-beta.1');
});

test('planSetup installs minor-compatible ranges so CLI patch bumps still resolve siblings', (t) => {
  const f = fixture(t);
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'packages/init/package.json'), 'utf8'));
  const [, major, minor] = /^(\d+)\.(\d+)\./.exec(pkg.version);
  const plan = f.plan();
  assert.deepEqual(plan.installs[0].packages, [`@feel-dev/vite-plugin@^${major}.${minor}.0`]);
});

test('resolveInstallInvocation handles Windows npm/pnpm/yarn/bun safely', async () => {
  const { resolveInstallInvocation } = await import('../packages/init/src/setup.js');
  const fakeArgs = ['install', '--save-dev', '@feel-dev/vite-plugin@^0.3.0'];
  const winNode = path.join('C:', 'Program Files', 'nodejs', 'node.exe');
  const winNpmCli = path.join('C:', 'Program Files', 'nodejs', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const winPnpm = path.join('C:', 'pnpm', 'pnpm.cjs');
  const winYarn = path.join('C:', 'proj', '.yarn', 'releases', 'yarn-4.5.0.cjs');
  const has = (...files) => (file) => files.includes(file);

  assert.deepEqual(
    resolveInstallInvocation('npm', fakeArgs, { env: { npm_execpath: winNpmCli }, platform: 'win32', execPath: winNode, existsSync: has(winNpmCli) }),
    { bin: winNode, args: [winNpmCli, ...fakeArgs] },
  );
  assert.deepEqual(
    resolveInstallInvocation('npm', fakeArgs, { env: {}, platform: 'win32', execPath: winNode, existsSync: has(winNpmCli) }),
    { bin: winNode, args: [winNpmCli, ...fakeArgs] },
  );
  assert.deepEqual(
    resolveInstallInvocation('pnpm', ['add', '-D', 'pkg'], { env: { npm_execpath: winPnpm }, platform: 'win32', execPath: winNode, existsSync: has(winPnpm) }),
    { bin: winNode, args: [winPnpm, 'add', '-D', 'pkg'] },
  );
  assert.deepEqual(
    resolveInstallInvocation('yarn', ['add', '-D', 'pkg'], { env: { npm_execpath: winYarn }, platform: 'win32', execPath: winNode, existsSync: has(winYarn) }),
    { bin: winNode, args: [winYarn, 'add', '-D', 'pkg'] },
  );
  assert.deepEqual(
    resolveInstallInvocation('bun', ['add', '-d', 'pkg'], { env: {}, platform: 'win32', execPath: winNode, existsSync: has() }),
    { bin: 'bun', args: ['add', '-d', 'pkg'] },
  );
  assert.equal(
    resolveInstallInvocation('pnpm', ['add', '-D', 'pkg'], { env: { npm_execpath: winNpmCli }, platform: 'win32', execPath: winNode, existsSync: has(winNpmCli) }),
    null,
  );
  assert.deepEqual(
    resolveInstallInvocation('pnpm', ['add', '-D', 'pkg'], { env: { npm_execpath: '/usr/lib/npm-cli.js' }, platform: 'linux', execPath: '/usr/bin/node', existsSync: has('/usr/lib/npm-cli.js') }),
    { bin: 'pnpm', args: ['add', '-D', 'pkg'] },
  );
});

test('configEdit handles default/named imports, CJS rest patterns, and TS assertions idempotently', () => {
  const nextDefault = "import withFeel from '@feel-dev/next';\nexport default withFeel({});\n";
  assert.equal(configEdit(nextDefault, 'next.config.ts', 'next'), nextDefault);

  const nextCjsDefault = "const withFeel = require('@feel-dev/next').default;\nmodule.exports = withFeel({});\n";
  assert.equal(configEdit(nextCjsDefault, 'next.config.cjs', 'next'), nextCjsDefault);

  const nextCjsRest = "const { ...rest } = require('@feel-dev/next');\nmodule.exports = {};\n";
  const nextCjsRestAfter = configEdit(nextCjsRest, 'next.config.cjs', 'next');
  assert.equal(configEdit(nextCjsRestAfter, 'next.config.cjs', 'next'), nextCjsRestAfter);

  const viteNamedDefault = "import { default as feel } from '@feel-dev/vite-plugin';\nexport default { plugins: [feel()] };\n";
  assert.equal(configEdit(viteNamedDefault, 'vite.config.js', 'vite'), viteNamedDefault);

  const viteSatisfies = "import { defineConfig, type UserConfig } from 'vite';\nexport default defineConfig({ plugins: [react()] } satisfies UserConfig);\n";
  const viteSatisfiesAfter = configEdit(viteSatisfies, 'vite.config.ts', 'vite');
  assert.match(viteSatisfiesAfter, /^import feelPlugin from '@feel-dev\/vite-plugin';\n/);
  assert.match(viteSatisfiesAfter, /plugins: \[feelPlugin\(\), react\(\)\]/);
  assert.equal(configEdit(viteSatisfiesAfter, 'vite.config.ts', 'vite'), viteSatisfiesAfter);

  const viteAs = "const config = { plugins: [react()] } as UserConfig;\nexport default config;\n";
  const viteAsAfter = configEdit(viteAs, 'vite.config.ts', 'vite');
  assert.match(viteAsAfter, /plugins: \[feelPlugin\(\), react\(\)\]/);
  assert.equal(configEdit(viteAsAfter, 'vite.config.ts', 'vite'), viteAsAfter);
});

test('fresh create-vite and create-next-app templates are updated cleanly without blank leading lines', (t) => {
  const vite = fixture(t);
  fs.unlinkSync(path.join(vite.root, 'vite.config.js'));
  vite.write('vite.config.ts', "import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\n// https://vite.dev/config/\nexport default defineConfig({\n  plugins: [react()],\n})\n");
  vite.write('.gitignore', '');
  applyPlan(vite.plan());
  const viteConfig = fs.readFileSync(path.join(vite.root, 'vite.config.ts'), 'utf8');
  assert.ok(viteConfig.startsWith("import feelPlugin from '@feel-dev/vite-plugin';\n"));
  assert.equal(fs.readFileSync(path.join(vite.root, '.gitignore'), 'utf8'), '*.feel-backup*\n');
  assert.equal(vite.plan().edits.length, 0);

  const next = fixture(t, 'next');
  next.write('tsconfig.json', '{}');
  next.write('next.config.ts', 'import type { NextConfig } from "next";\n\nconst nextConfig: NextConfig = {\n  cacheComponents: true,\n  partialPrefetching: true,\n};\n\nexport default nextConfig;\n');
  applyPlan(next.plan());
  const nextConfig = fs.readFileSync(path.join(next.root, 'next.config.ts'), 'utf8');
  assert.ok(nextConfig.startsWith("import { withFeel as feelWithNext } from '@feel-dev/next';\n"));
  assert.match(nextConfig, /export default feelWithNext\(nextConfig\);/);
  assert.equal(next.plan().edits.length, 0);
});
