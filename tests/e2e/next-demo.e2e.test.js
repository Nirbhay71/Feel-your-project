// Start the Next demo first. This smoke test only reads the shared database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';

const base = process.env.FEEL_NEXT_DEMO_URL ?? 'http://localhost:3000';
const skip = process.env.FEEL_NEXT_DEMO_E2E !== '1';
const screenshots = process.env.FEEL_NEXT_DEMO_SCREENSHOTS;

const lineOf = (file, source) => 1 + readFileSync(
  new URL(`../../demo-next/${file}`, import.meta.url), 'utf8',
).split('\n').findIndex((line) => line.includes(source));
const slash = (file) => file.replace(/\\/g, '/');

function trace(response) {
  const header = response.headers()['x-feel-route'];
  assert.ok(header, 'X-Feel-Route is present');
  return JSON.parse(decodeURIComponent(header));
}

test('Next demo traces the product catalog and count action', { skip, timeout: 180_000 }, async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.FEEL_NEXT_DEMO_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(25_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.location().url} ${message.text()}`);
  });

  const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/products');
  await page.goto(base);
  await page.getByRole('heading', { name: 'Product dashboard' }).waitFor();
  const response = await loaded;
  const rows = await response.json();
  assert.equal(response.status(), 200);
  assert.ok(rows.length > 0, 'start the seeded demo database before running this test');
  const route = trace(response);
  assert.equal(route.path, '/api/products');
  assert.equal(route.handlers[0].name, 'GET');
  const routeFile = 'app/api/products/route.js';
  assert.ok(slash(route.handlers[0].file).endsWith(routeFile));
  assert.equal(route.handlers[0].line, lineOf(routeFile, 'export async function GET'));
  const query = route.queries.find((entry) => /from "products"/i.test(entry.sql));
  assert.ok(query);
  assert.ok(slash(query.file).endsWith(routeFile));
  assert.equal(query.line, lineOf(routeFile, 'db.select()'));

  const product = page.getByRole('rowheader', { name: rows[0].name, exact: true }).first();
  assert.match(await product.getAttribute('data-src') ?? '', /^components\/ProductCatalog\.jsx:\d+:\d+\|ProductCatalog$/);
  if (screenshots) await page.screenshot({ path: `${screenshots}/next-demo.png` });
  await product.click({ button: 'right', modifiers: ['Alt'] });
  const panel = page.locator('feel-panel .panel.open');
  const request = panel.locator('.req:not(.possible)').filter({ hasText: /GET\s*\/api\/products/ });
  const frontend = request.locator('button.fe').filter({ hasText: 'fetchProducts' }).first();
  const location = await frontend.getAttribute('title').catch(async (error) => {
    assert.fail(`${error.message}\nPanel: ${await panel.innerText().catch(() => '(closed)')}`);
  });
  assert.equal(location, `lib/api.js:${lineOf('lib/api.js', 'await fetch(')}`);
  await request.locator('code.sql').filter({ hasText: /from "products"/i }).first().waitFor();
  await request.locator('button.db').filter({ hasText: 'products' }).first().waitFor();
  if (screenshots) await page.screenshot({ path: `${screenshots}/next-demo-trace.png` });
  const source = page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === '/__feel/source' && url.searchParams.get('file') === 'lib/api.js';
  });
  await frontend.click();
  assert.equal((await source).status(), 200);
  await panel.locator('button.close').click();

  const count = page.getByRole('button', { name: 'Count products' });
  const submitted = page.waitForResponse((res) => Boolean(res.request().headers()['next-action']));
  await count.click();
  const actionResponse = await submitted;
  assert.equal(actionResponse.status(), 200);
  const actionTrace = trace(actionResponse);
  assert.equal(actionTrace.handlers[0].name, 'countProducts');
  const countQuery = actionTrace.queries.find((entry) => /count\(\*\).*"products"/i.test(entry.sql));
  assert.ok(countQuery);
  assert.ok(slash(countQuery.file).endsWith('app/actions.js'));
  assert.equal(countQuery.line, lineOf('app/actions.js', 'db.$count('));
  await page.getByRole('status').filter({ hasText: /\d+ products in PostgreSQL/ }).waitFor();
  await count.click({ button: 'right', modifiers: ['Alt'] });
  const action = panel.locator('.req:not(.possible)').filter({ hasText: 'countProducts' });
  await action.locator('code.sql').filter({ hasText: /count\(\*\).*"products"/i }).first().waitFor();
  assert.deepEqual(errors, []);
});
