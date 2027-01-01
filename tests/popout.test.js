import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPopoutHtml, openInNewTab } from '../packages/client/src/popout.js';

test('buildPopoutHtml escapes title and emits syntactically valid inline JS', () => {
  const html = buildPopoutHtml({ styleText: '.panel { color: inherit; }', title: 'Sales<script>' });
  assert.match(html, /<title>Feel · Salesscript<\/title>/);
  assert.match(html, /\.panel \{ color: inherit; \}/);
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(match, 'contains inline script');
  assert.doesNotThrow(() => new Function(match[1]));
});

test('openInNewTab returns false when popup is blocked and writes state when allowed', () => {
  const prevWindow = globalThis.window;
  try {
    globalThis.window = { open: () => null };
    assert.equal(openInNewTab({ styleText: '', state: { chain: [], activeIndex: 0 } }), false);

    let written = '';
    let closed = false;
    const fakeTab = {
      document: {
        open() {},
        write(chunk) { written += chunk; },
        close() { closed = true; },
      },
    };
    globalThis.window = { open: (url, target) => { assert.equal(url, 'about:blank'); assert.equal(target, '_blank'); return fakeTab; } };
    const state = { chain: [{ component: 'SalesChart', file: 'SalesChart.jsx', line: 10 }], activeIndex: 0 };
    assert.equal(openInNewTab({ styleText: '.x{}', state }), true);
    assert.equal(fakeTab.__feelState, state);
    assert.equal(closed, true);
    assert.match(written, /Feel · SalesChart/);
  } finally {
    globalThis.window = prevWindow;
  }
});
