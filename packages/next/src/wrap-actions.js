// Makes every Server Action record itself at runtime (server builds only).
//
//   'use server';                          at the top of a file: what it exports
//   export async function addItem(data) { …body… }
//     → export async function addItem(data) { return __feelRunAction({ file, line, name }, async () => { …body… }); }
//   export const addItem = withUser(async (data) => {…});
//     → export const addItem = __feelWrapAction(withUser(async (data) => {…}), { file, line, name });
//
//   <form action={async (data) => { 'use server'; …body… }}>   inside a function: that function
//
// Only the body is wrapped: Next makes an action's ID from its name and
// parameters, in the server and in the browser build, and both must agree.
// `this` and `arguments` still work, since the wrapper is an arrow function.
// Code is added within lines and at the end, so no line moves.
//
// Not wrapped: actions of a CommonJS file, and a name a 'use server' file
// takes over from another one (`export { addItem } from './other'`).

import MagicString from 'magic-string';
import { parseCode, traverse, findTopLevelFunction, functionName, isServerFile, isServerFunction } from '@feel-dev/agent';

const MARK = '__feelRunAction';

// Returns { code, map } or null (no action, CommonJS, already wrapped).
export function wrapActions(code, file, { runtime = '@feel-dev/next/runtime' } = {}) {
  if (!code.includes('use server') || code.includes(MARK)) return null;
  const ast = parseCode(code, file);
  if (!ast.program.body.some((stmt) => /^(Import|Export)/.test(stmt.type))) return null;

  const s = new MagicString(code);
  const exported = isServerFile(ast) ? exportedValues(ast) : new Map(); // node → exported name
  let wrapped = false;

  for (const [node, name] of exported) {
    if (node.type !== 'CallExpression') continue;
    const line = (findTopLevelFunction(ast, name)?.node ?? node).loc.start.line;
    s.appendRight(node.start, '__feelWrapAction(');
    s.appendLeft(node.end, `, ${JSON.stringify({ file, line, name })})`);
    wrapped = true;
  }
  traverse(ast, {
    Function(p) {
      const { node } = p;
      if (!node.async || node.generator || !(exported.has(node) || isServerFunction(node))) return;
      wrapBody(s, node, { file, line: node.loc.start.line, name: functionName(p) });
      wrapped = true;
    },
  });
  if (!wrapped) return null;

  s.append(`\nimport { runServerAction as __feelRunAction, wrapServerAction as __feelWrapAction } from ${JSON.stringify(runtime)};\n`);
  return { code: s.toString(), map: s.generateMap({ hires: true, source: file }) };
}

function wrapBody(s, fn, info) {
  const open = `__feelRunAction(${JSON.stringify(info)}, async () => `;
  const { body } = fn;
  if (body.type !== 'BlockStatement') {
    // async (id) => remove(id) — the body may stand in parentheses of its own.
    s.appendRight(body.extra?.parenStart ?? body.start, open);
    s.appendLeft(fn.end, ')');
    return;
  }
  // Directives stay first, or 'use server' would lose its meaning.
  s.appendLeft(body.directives.at(-1)?.end ?? body.start + 1, `; return ${open}{`);
  s.appendRight(body.end - 1, '}); ');
}

// What a 'use server' file exports: node → name.
//   export async function addItem() {}     export const addItem = async () => {}
//   export const addItem = withUser(…)     export { addItem }     export default …
function exportedValues(ast) {
  const local = new Map(); // top-level name → its function or initial value
  for (const stmt of ast.program.body) {
    const decl = stmt.declaration ?? stmt;
    if (decl.type === 'FunctionDeclaration' && decl.id) local.set(decl.id.name, decl);
    if (decl.type === 'VariableDeclaration') for (const d of decl.declarations) if (d.id.type === 'Identifier' && d.init) local.set(d.id.name, d.init);
  }

  const out = new Map();
  const add = (node, name) => node && !out.has(node) && out.set(node, name);
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = stmt.declaration;
      if (decl.type === 'Identifier') add(local.get(decl.name), decl.name);
      else add(decl, 'default');
    }
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.source) continue;
    const names = [
      ...(stmt.declaration?.id ? [stmt.declaration.id.name] : []),
      ...(stmt.declaration?.declarations ?? []).map((d) => d.id.name),
      ...stmt.specifiers.map((spec) => spec.local.name),
    ];
    for (const name of names) add(local.get(name), name);
  }
  return out;
}
