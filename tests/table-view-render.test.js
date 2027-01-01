import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const panelSource = fs.readFileSync(new URL('../packages/client/src/panel.js', import.meta.url), 'utf8');
const renderer = panelSource.slice(panelSource.indexOf('function renderTable('), panelSource.indexOf('function renderChanges('));

function el(tag, props = {}, ...children) {
  return { tag, ...props, children, append(...more) { this.children.push(...more); } };
}
function textOf(node) {
  if (typeof node === 'string') return node;
  return [node.textContent ?? '', ...node.children.map(textOf)].join(' ');
}

test('renderTable displays column defaults and indexes', () => {
  const context = vm.createContext({ el, tableLink: (name, label = name) => el('button', { textContent: label }) });
  vm.runInContext(renderer, context);
  context.table = {
    name: 'users',
    rowCount: 1,
    columns: [
      { name: 'id', type: 'int', nullable: false, default: null },
      { name: 'role', type: 'text', nullable: false, default: "'member'" },
    ],
    primaryKey: ['id'],
    references: [],
    referencedBy: [],
    indexes: [
      { name: 'PRIMARY', unique: true, primary: true, columns: ['id'] },
      { name: 'users_email_key', unique: true, primary: false, columns: ['email'] },
      { name: 'users_role_idx', unique: false, primary: false, columns: ['role'] },
    ],
    auditSupported: false,
    audit: false,
    changes: [],
    relatedChanges: [],
  };
  const out = textOf(vm.runInContext('renderTable(table)', context));
  assert.match(out, /Default/);
  assert.match(out, /'member'/);
  assert.match(out, /INDEXES/);
  assert.match(out, /UNIQUE/);
  assert.match(out, /users_email_key\s*\(email\)/);
  assert.match(out, /users_role_idx\s*\(role\)/);
});
