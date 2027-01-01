// @feel-dev/next — Feel for Next.js (App Router, Turbopack or webpack).
//
//   // next.config.mjs
//   import { withFeel } from '@feel-dev/next';
//   export default withFeel({ /* your config */ }, { database: process.env.DATABASE_URL });
//
// Under `next dev`, withFeel:
//   - adds a loader for your own .js/.jsx/.ts/.tsx files (loader.cjs): it
//     tags DOM elements with where they're written, and wraps route handlers
//     so each request reports its handler and SQL
//   - keeps Feel's packages and the database drivers out of the server
//     bundle (serverExternalPackages), so the pg / mysql2 patches loaded by
//     instrumentation.js and your route handlers share one copy of each
//   - tells the agent route (agent.js) where the project is
// In every other phase it only keeps Feel's backend packages out of the
// bundle — nothing of Feel runs in a production build. (@feel-dev/next itself
// is bundled there: the agent route then needs nothing at runtime, so it
// answers 404 even when Feel was installed as a dev dependency and left out.)
//
// Needs Next.js 16 or later (the Turbopack rule format withFeel writes);
// with an older Next it warns and leaves the config alone.
//
// Two small files of your own finish the setup (see README):
// instrumentation.js / instrumentation-client.js and the agent route.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { trackPeers } from './peer.js';

// Next's phase names, written out so this file doesn't need next itself.
const DEV_PHASE = 'phase-development-server';

const LOADER = fileURLToPath(new URL('./loader.cjs', import.meta.url));
const OWN_PACKAGES = ['@feel-dev/next', '@feel-dev/node', '@feel-dev/agent'];
const BACKEND_PACKAGES = ['@feel-dev/node', '@feel-dev/agent'];
const MIN_NEXT = 16;
// Loaded by instrumentation.js *and* imported by route handlers: bundled,
// they'd be two copies and only one would be patched. (Next already keeps
// pg, better-sqlite3, @libsql/client, Prisma and Express external by default.)
const DRIVERS = ['drizzle-orm', 'mysql2', 'mysql', 'mariadb'];
const SOURCE_FILES = '*.{js,jsx,ts,tsx,mjs}';

// nextConfig: your config — an object, or a function (phase, ctx) => config
// options.database:     connection string for the table view (optional)
// options.projectRoot:  folder with frontend and backend, if not the nearest .git
// options.root:         the Next project (default: the folder next runs in)
// options.allowedHosts: extra host names that may reach the agent (default:
//                       your allowedDevOrigins)
// options.allowedAddresses: client IP addresses besides this machine that may
//                       use the agent, e.g. your phone on the same Wi-Fi
//                       (default: none — `next dev` is reachable from the
//                       whole network, Feel only from this machine)
//
// Returns a config *function* (Next calls it with the phase). Other plugins
// that expect an object go inside: withFeel(withOther(config)).
export function withFeel(nextConfig = {}, options = {}) {
  return async (phase, ctx) => {
    const config = (typeof nextConfig === 'function' ? await nextConfig(phase, ctx) : nextConfig) ?? {};
    if (phase !== DEV_PHASE) return { ...config, serverExternalPackages: externals(config, BACKEND_PACKAGES) };

    const root = path.resolve(options.root ?? process.cwd());
    const version = nextMajor(root);
    if (version != null && version < MIN_NEXT) {
      console.warn(`[feel] Next.js ${version} found — Feel needs Next.js ${MIN_NEXT} or later; running without it.`);
      return config;
    }

    // Run the driver registration from the Node config process. Turbopack can
    // bundle workspace symlinks and rewrite the optional driver imports in
    // instrumentation.js, where their module names are computed at runtime.
    if (process.env.NODE_ENV === 'development') await import('@feel-dev/node/register');

    // Requests to the agent route must come from this machine (peer.js).
    // This runs in the process that serves them, before the first one.
    trackPeers();
    const basePath = config.basePath ?? '';
    const turbopackRoot = config.turbopack?.root;
    // Read by the agent route, which runs in this same process.
    process.env.__FEEL_NEXT = JSON.stringify({
      root,
      turbopackRoot: turbopackRoot && path.resolve(root, turbopackRoot),
      projectRoot: options.projectRoot && path.resolve(root, options.projectRoot),
      database: options.database,
      basePath,
      allowedHosts: options.allowedHosts ?? config.allowedDevOrigins ?? [],
      allowedAddresses: options.allowedAddresses ?? [],
    });

    const hasAxios = canResolve(root, 'axios');
    return {
      ...config,
      // The browser script finds the agent under the app's basePath
      // (@feel-dev/next/client reads it; Next writes the value into the bundle).
      env: { ...config.env, FEEL_BASE_PATH: basePath },
      serverExternalPackages: externals(config, [...OWN_PACKAGES, ...DRIVERS]),
      turbopack: turbopackConfig(config.turbopack, root, hasAxios),
      webpack: webpackHook(config.webpack, root, hasAxios),
    };
  };
}

export default withFeel;

// The app's own list + ours, without duplicates. Packages the app asked Next
// to transpile can't also be external — Next refuses that — so theirs wins.
function externals(config, ours) {
  const transpiled = new Set(config.transpilePackages ?? []);
  return [...new Set([...(config.serverExternalPackages ?? []), ...ours])].filter((p) => !transpiled.has(p));
}

// Turbopack: two rules for your source files (never packages — "foreign"):
// one for the browser build, one for the Node.js server build, which also
// wraps route handlers. The loader runs in a worker, so it gets what it needs
// as options rather than from process.env.
function turbopackConfig(turbopack = {}, root, hasAxios) {
  const rule = (server) => ({
    loaders: [{ loader: LOADER, options: { root, server } }],
    condition: { all: [{ not: 'foreign' }, server ? 'node' : { not: 'node' }] },
  });
  const rules = { ...turbopack.rules };
  rules[SOURCE_FILES] = [rule(false), rule(true), ...[].concat(rules[SOURCE_FILES] ?? [])];

  const resolveAlias = { ...turbopack.resolveAlias };
  if (hasAxios) resolveAlias['@feel-dev/next/axios'] = '@feel-dev/next/axios-patch';
  return { ...turbopack, rules, resolveAlias };
}

// webpack (`next dev --webpack`): your hook first, then our rule last in the
// list — webpack runs a rule list bottom-up, so ours sees the source before
// Next's SWC compiles it.
function webpackHook(userHook, root, hasAxios) {
  return (config, context) => {
    const out = typeof userHook === 'function' ? userHook(config, context) : config;
    const server = context.isServer && context.nextRuntime !== 'edge';
    out.module.rules.push({
      test: /\.(js|jsx|ts|tsx|mjs)$/,
      exclude: /node_modules/,
      use: [{ loader: LOADER, options: { root, server } }],
    });
    if (hasAxios && !context.isServer) {
      const alias = out.resolve.alias;
      if (Array.isArray(alias)) alias.push({ name: '@feel-dev/next/axios', alias: '@feel-dev/next/axios-patch', onlyModule: true });
      else out.resolve.alias = { ...alias, '@feel-dev/next/axios$': '@feel-dev/next/axios-patch' };
    }
    return out;
  };
}

// The installed Next's major version, or null when it can't be found.
function nextMajor(root) {
  try {
    const file = createRequire(path.join(root, 'package.json')).resolve('next/package.json');
    const { version } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Number(String(version).split('.')[0]) || null;
  } catch {
    return null;
  }
}

function canResolve(root, name) {
  try {
    createRequire(path.join(root, 'package.json')).resolve(name);
    return true;
  } catch {
    return false;
  }
}
