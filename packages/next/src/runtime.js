// What the loader's rewritten files import at runtime (see wrap-route.js and
// wrap-actions.js).
// Re-exported through @feel-dev/next so they only need a package
// the app depends on directly. withFeel lists @feel-dev/next and
// @feel-dev/node as serverExternalPackages, so Node loads them once — the
// request context here is the same one the pg / mysql2 patches read.

import { runServerAction as run } from '@feel-dev/node/next';
import { currentResponse } from './peer.js';

export { wrapRouteHandler, wrapPagesHandler } from '@feel-dev/node/next';

export const runServerAction = (info, fn) => run(currentResponse(), info, fn);

// An action made by a call: export const addItem = withUser(async () => {…}).
export function wrapServerAction(fn, info) {
  if (typeof fn !== 'function') return fn;
  return async function () {
    return runServerAction(info, () => fn.apply(this, arguments));
  };
}
