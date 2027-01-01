// Piece 4 — the viewer panel (a drawer on the right side of the page).
//
//   ┌──────────────────────────────────────────────────┐
//   │ SalesChart   src/…/SalesChart.jsx:9    [↗] [✕]   │  header
//   │ Dashboard › SalesChart                            │  component chain
//   │ DATA FLOW                                         │  Layer 2: API calls made
//   │  GET /api/sales  200 · 8 ms                       │  by this component
//   │   Frontend  useApi → fetchSales → getJson         │  (each step clickable)
//   │   Backend   GET /api/sales → inline handler       │
//   │   Database  sales.js:8  SELECT … [orders]  3 ms   │  Layer 3: SQL + tables
//   │                                                   │  (click a table → structure,
//   │                                                   │   relations, recent changes)
//   │  12  export default function SalesChart() {       │  code: function tinted,
//   │▶ 14      <div className="card chart">             │  target line highlighted
//   └──────────────────────────────────────────────────┘
//
// Code comes from the agent (GET /__feel/source) and is highlighted with Shiki.

import { getRequests, onRequestsChange, findRequest, agentUrl } from './network.js';
import { buildGraph, renderGraph, GRAPH_CSS } from './graph.js';
import { agentJson } from './agent-request.js';
import { runtimeChecks } from './diagnostics.js';
import { matchesRequest, matchesPossible } from './filter.js';
import { normalizeSql, duplicateQueryCounts } from './sql-insights.js';
import { openInNewTab } from './popout.js';

const host = document.createElement('feel-panel');
const shadow = host.attachShadow({ mode: 'open' });
shadow.innerHTML = `
  <style>
    :host { all: initial; }
    .panel {
      /* Light mode (default) — airy Outliner & Lineage Canvas palette */
      --f-bg: #f3f5fa;
      --f-surface: #ffffff;
      --f-surface-2: #f7f9fc;
      --f-lane: rgba(235, 240, 248, 0.72);
      --f-lane-border: rgba(210, 219, 234, 0.8);
      --f-border: #e3e8f0;
      --f-border-strong: #c9d2e0;
      --f-text: #182230;
      --f-muted: #667085;
      --f-edge: #344054;
      --f-edge-soft: #98a2b3;
      --f-pill-bg: #1b2434;
      --f-pill-fg: #ffffff;
      --f-dot: rgba(100, 116, 139, 0.16);
      --f-accent: #182230;
      --f-accent-fg: #ffffff;
      --f-accent-ring: rgba(24, 34, 48, 0.14);
      --f-ok: #027a48;
      --f-warn: #b54708;
      --f-danger: #d92d20;
      --f-shadow: 0 2px 10px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.04);
      --f-hl-bg: rgba(217, 45, 32, 0.10);
      --f-in-bg: rgba(15, 23, 42, 0.03);
      --f-code-bg: #ffffff;
      --b-comp-bg: #fee4e2; --b-comp-fg: #b42318;
      --b-fe-bg: #ebe9fe;   --b-fe-fg: #5925dc;
      --b-api-bg: #e4e7ec;  --b-api-fg: #182230;
      --b-sql-bg: #d1fadf;  --b-sql-fg: #027a48;
      --b-db-bg: #e0f2fe;   --b-db-fg: #026aa2;
      --b-warn-bg: #fef0c7; --b-warn-fg: #b54708;

      position: fixed; top: 0; right: 0; bottom: 0; z-index: 2147483647;
      width: min(var(--f-panel-width, 680px), 100vw); display: none; flex-direction: column;
      background: var(--f-bg); color: var(--f-text);
      font: 13px/1.5 system-ui, -apple-system, sans-serif;
      border-left: 1px solid var(--f-border);
      box-shadow: -12px 0 36px rgb(0 0 0 / 0.12);
    }
    /* Dark mode — strict pure black, white & neutral gray (no blue tint) */
    .panel[data-theme="dark"] {
      --f-bg: #09090b;
      --f-surface: #111113;
      --f-surface-2: #18181b;
      --f-lane: rgba(255, 255, 255, 0.035);
      --f-lane-border: rgba(255, 255, 255, 0.08);
      --f-border: #27272a;
      --f-border-strong: #3f3f46;
      --f-text: #fafafa;
      --f-muted: #a1a1aa;
      --f-edge: #a1a1aa;
      --f-edge-soft: #52525b;
      --f-pill-bg: #f4f4f5;
      --f-pill-fg: #09090b;
      --f-dot: rgba(255, 255, 255, 0.12);
      --f-accent: #ffffff;
      --f-accent-fg: #09090b;
      --f-accent-ring: rgba(255, 255, 255, 0.22);
      --f-ok: #d4d4d8;
      --f-warn: #f4f4f5;
      --f-danger: #fca5a5;
      --f-shadow: 0 2px 12px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.35);
      --f-hl-bg: rgba(255, 255, 255, 0.09);
      --f-in-bg: rgba(255, 255, 255, 0.035);
      --f-code-bg: #09090b;
      --b-comp-bg: #27272a; --b-comp-fg: #fafafa;
      --b-fe-bg: #27272a;   --b-fe-fg: #e4e4e7;
      --b-api-bg: #fafafa;  --b-api-fg: #09090b;
      --b-sql-bg: #18181b;  --b-sql-fg: #f4f4f5;
      --b-db-bg: #27272a;   --b-db-fg: #fafafa;
      --b-warn-bg: #fafafa; --b-warn-fg: #09090b;
      box-shadow: -12px 0 36px rgb(0 0 0 / 0.55);
    }
    .panel.open { display: flex; }

    header {
      display: flex; align-items: center; gap: 8px; padding: 11px 16px;
      background: var(--f-surface); border-bottom: 1px solid var(--f-border);
    }
    .title { flex: 1; min-width: 0; }
    .title b { font-size: 14px; font-weight: 600; color: var(--f-text); }
    .title code {
      display: block; color: var(--f-muted); font: 11.5px ui-monospace, monospace;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    button {
      font: inherit; font-size: 12px; color: var(--f-text);
      background: var(--f-surface-2); border: 1px solid var(--f-border);
      border-radius: 8px; padding: 5px 10px; cursor: pointer;
      transition: border-color .12s, background .12s;
    }
    button:hover { border-color: var(--f-border-strong); background: var(--f-surface); }
    .panel.table-mode .open-editor { display: none; }
    .size-control {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 11px; color: var(--f-muted); white-space: nowrap;
    }
    .size-slider {
      width: 78px; accent-color: var(--f-accent); cursor: pointer;
    }
    .size-value { min-width: 38px; font: 10.5px ui-monospace, monospace; text-align: right; }
    @media (max-width: 640px) { .size-control { display: none; } }
    .theme-toggle {
      background: var(--f-pill-bg); color: var(--f-pill-fg);
      border-color: transparent; font-weight: 600;
    }
    .theme-toggle:hover { opacity: 0.9; background: var(--f-pill-bg); border-color: transparent; }

    nav {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
      padding: 8px 16px; background: var(--f-surface); border-bottom: 1px solid var(--f-border);
    }
    nav button { padding: 3px 9px; background: transparent; border-color: transparent; color: var(--f-muted); border-radius: 999px; font-weight: 500; }
    nav button:hover { background: var(--f-surface-2); color: var(--f-text); border-color: transparent; }
    nav button.active { background: var(--f-accent); color: var(--f-accent-fg); }
    .sep { color: var(--f-muted); align-self: center; font-size: 12px; }

    .panel.wide { width: min(var(--f-panel-width, 1140px), 100vw); }
    .flow { max-height: 48%; overflow: auto; padding: 10px 16px 12px; border-bottom: 1px solid var(--f-border); background: var(--f-bg); }
    .panel.wide .flow { max-height: 60%; }
    .flow-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .flow-controls { display: flex; align-items: center; gap: 6px; }
    .flow-filter {
      width: 180px; padding: 4px 10px; font: 12px system-ui, sans-serif;
      color: var(--f-text); background: var(--f-surface); border: 1px solid var(--f-border); border-radius: 8px;
    }
    .flow-filter::placeholder { color: var(--f-muted); }
    .flow-filter:focus { outline: none; border-color: var(--f-accent); box-shadow: 0 0 0 2px var(--f-accent-ring); }
    .flow h4 { margin: 0; font-size: 11px; letter-spacing: 0.06em; color: var(--f-muted); font-weight: 600; }
    .toggle { display: flex; gap: 2px; background: var(--f-surface); border: 1px solid var(--f-border); border-radius: 8px; padding: 2px; }
    .toggle button { padding: 2px 10px; font-size: 12px; background: transparent; border: 0; color: var(--f-muted); border-radius: 6px; }
    .toggle button.active { background: var(--f-accent); color: var(--f-accent-fg); }
    .graph-scroll {
      overflow: auto; border-radius: 12px; border: 1px solid var(--f-border);
      background-color: var(--f-bg); padding: 4px;
    }
    .graph-scroll.dotted {
      background-image: radial-gradient(var(--f-dot) 1.2px, transparent 1.2px);
      background-size: 18px 18px;
    }
    .graph-scaler { position: relative; }
    .graph-scaler .graph { transform-origin: 0 0; }
    .zoom { display: flex; align-items: center; gap: 4px; justify-content: flex-end; margin-bottom: 6px; }
    .zoom button { padding: 2px 8px; font-size: 12px; background: var(--f-surface); border-radius: 6px; }
    .zoom button.active { background: var(--f-accent); color: var(--f-accent-fg); border-color: transparent; }
    .zoom-label { min-width: 38px; text-align: center; font-size: 11px; font-family: ui-monospace, monospace; }
    ${GRAPH_CSS}
    .panel[data-theme="dark"] .gpill.write { color: #09090b; }
    .flow .empty { color: var(--f-muted); padding: 6px 2px; }
    .req {
      padding: 10px 12px; margin-bottom: 8px;
      background: var(--f-surface); border: 1px solid var(--f-border); border-radius: 12px;
      box-shadow: var(--f-shadow);
    }
    .req + .req { margin-top: 8px; }
    .req-head { font: 12.5px ui-monospace, monospace; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .req-head .method { color: var(--f-text); font-weight: 700; }
    .req-head .status { margin-left: auto; font-weight: 600; }
    .req-head .ok { color: var(--f-ok); }
    .req-head .bad { color: var(--f-danger); }
    .req-head .muted, .hop .muted { color: var(--f-muted); }
    .hop {
      display: flex; flex-wrap: wrap; align-items: center; gap: 5px;
      margin-top: 6px; padding-left: 10px; border-left: 1px solid var(--f-border);
    }
    .hop .tag { width: 64px; font-size: 11px; font-weight: 600; color: var(--f-muted); }
    .hop button { padding: 2px 8px; font: 11.5px ui-monospace, monospace; background: var(--f-surface-2); border-radius: 999px; }
    .hop button:hover { background: var(--f-surface); }
    .hop button.fe { background: var(--b-fe-bg); color: var(--b-fe-fg); border-color: transparent; }
    .hop button.be { background: var(--b-sql-bg); color: var(--b-sql-fg); border-color: transparent; }
    .hop .sql {
      max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font: 11.5px ui-monospace, monospace; color: var(--f-muted);
    }
    .bad { color: var(--f-danger); }
    .nplus1 {
      font-size: 10.5px; font-weight: 700; background: var(--b-warn-bg); color: var(--b-warn-fg);
      border: 1px solid var(--f-border); border-radius: 999px; padding: 0 7px;
    }
    button.db { padding: 2px 8px; font: 11.5px ui-monospace, monospace; background: var(--b-db-bg); color: var(--b-db-fg); border-color: transparent; border-radius: 999px; }
    button.db.read { background: var(--b-db-bg); color: var(--b-db-fg); }
    button.db.write { background: var(--b-comp-bg); color: var(--b-comp-fg); }

    .table-view { padding: 14px 16px 24px; background: var(--f-surface); min-height: 100%; }
    .table-view h4 { margin: 16px 0 6px; font-size: 11px; letter-spacing: 0.06em; color: var(--f-muted); font-weight: 600; }
    .table-view h4:first-child { margin-top: 0; }
    .cols { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .cols th { text-align: left; font-weight: 600; color: var(--f-muted); padding: 6px 8px 6px 0; border-bottom: 1px solid var(--f-border); }
    .cols td { padding: 6px 8px 6px 0; border-bottom: 1px solid var(--f-border); vertical-align: top; color: var(--f-text); }
    .mono { font-family: ui-monospace, monospace; }
    .muted { color: var(--f-muted); }
    .pk {
      font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px;
      background: var(--b-warn-bg); color: var(--b-warn-fg); margin-right: 6px;
    }
    .relations div { margin: 4px 0; }
    .changes { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
    .change { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
    .change .diff { color: var(--f-text); font-family: ui-monospace, monospace; font-size: 12px; overflow-wrap: anywhere; }
    .op { font-size: 11px; font-weight: 700; }
    .op.insert { color: var(--f-ok); }
    .op.update { color: var(--f-warn); }
    .op.delete { color: var(--f-danger); }
    .req.possible { border: 1px dashed var(--f-border-strong); background: var(--f-surface-2); box-shadow: none; opacity: 0.9; }
    .possible-head { margin: 12px 0 6px !important; }
    .static-tag { margin-left: 6px; font-size: 10px; padding: 0 7px; border-radius: 999px; border: 1px dashed var(--f-border-strong); color: var(--f-muted); }
    .hop .lib { font: 11.5px ui-monospace, monospace; color: var(--f-muted); }
    .cause { font-size: 12px; }
    .cause button, .hop button.db { padding: 2px 8px; font: 11.5px ui-monospace, monospace; border-radius: 999px; }
    .cause button.fe { background: var(--b-fe-bg); color: var(--b-fe-fg); border-color: transparent; }
    .hop button.db .op { margin-right: 2px; }
    .audit-off { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }

    .code { flex: 1; overflow: auto; background: var(--f-code-bg); }
    .diagnostics { padding: 7px 16px; background: var(--f-surface); border-bottom: 1px solid var(--f-border); }
    .diagnostics summary { cursor: pointer; color: var(--f-muted); font-size: 12px; font-weight: 500; }
    .checks { max-height: 220px; overflow: auto; padding-top: 6px; }
    .check { padding: 6px 8px; margin-bottom: 5px; border-radius: 8px; background: var(--f-surface-2); border: 1px solid var(--f-border); }
    .check b { color: var(--f-text); font-size: 12px; }
    .check p { margin: 2px 0 0; color: var(--f-muted); font-size: 12px; }
    .check[data-status="error"] b, .check[data-status="warning"] b { color: var(--f-warn); }
    .check[data-status="ok"] b { color: var(--f-ok); }
    .status-msg { padding: 16px; color: var(--f-muted); }
    pre { margin: 0; padding: 8px 0; font: 12.5px/1.6 ui-monospace, Consolas, monospace; background: transparent !important; }
    .line { display: inline-block; min-width: 100%; padding-right: 16px; }
    .line::before {
      content: attr(data-line); display: inline-block; width: 3.5em; margin-right: 16px;
      padding-right: 8px; text-align: right; color: var(--f-muted); opacity: 0.7;
    }
    .line.in { background: var(--f-in-bg); }
    .line.hl { background: var(--f-hl-bg); box-shadow: inset 3px 0 var(--f-accent); }
  </style>
  <div class="panel" data-theme="light" role="dialog" aria-modal="false" aria-label="Feel inspector">
    <header>
      <div class="title"><b></b><code></code></div>
      <label class="size-control width-control" title="Adjust panel width">
        <span>Size</span>
        <input class="size-slider" type="range" min="420" max="1440" step="10" aria-label="Panel width" />
        <span class="size-value"></span>
      </label>
      <button class="theme-toggle" title="Toggle light / dark mode">Dark</button>
      <button class="popout-tab" title="Open inspector in a new tab">New tab ↗</button>
      <button class="open-editor" title="Open this line in your editor">Open in editor ↗</button>
      <button class="close" title="Close (Esc)">✕</button>
    </header>
    <nav></nav>
    <details class="diagnostics"><summary>Setup checks</summary><div class="checks" aria-live="polite"></div></details>
    <div class="flow"></div>
    <div class="code"></div>
  </div>
`;
document.documentElement.appendChild(host);

const panel = shadow.querySelector('.panel');
const themeBtn = shadow.querySelector('.theme-toggle');
const popoutBtn = shadow.querySelector('.popout-tab');
const sizeSlider = shadow.querySelector('.size-slider');
const sizeValue = shadow.querySelector('.size-value');

let flowMode = 'list';
try {
  flowMode = localStorage.getItem('feel:flowMode') === 'graph' ? 'graph' : 'list';
} catch {
  // storage blocked — default to list
}

let customWidth = null;
try {
  const saved = Number(localStorage.getItem('feel:panelWidth'));
  if (Number.isFinite(saved) && saved >= 420 && saved <= 1800) customWidth = saved;
} catch {
  // storage blocked
}
function syncSlider() {
  const maxWidth = Math.max(480, Math.min(1800, window.innerWidth));
  sizeSlider.max = String(maxWidth);
  const effective = Math.min(maxWidth, customWidth ?? (flowMode === 'graph' ? 1140 : 680));
  panel.style.setProperty('--f-panel-width', `${effective}px`);
  sizeSlider.value = String(effective);
  sizeValue.textContent = `${effective}px`;
}
sizeSlider.oninput = (e) => {
  customWidth = Number(e.target.value);
  panel.style.setProperty('--f-panel-width', `${customWidth}px`);
  sizeValue.textContent = `${customWidth}px`;
  try {
    localStorage.setItem('feel:panelWidth', String(customWidth));
  } catch {
    // storage blocked
  }
  current?.applyZoom?.();
};
window.addEventListener('resize', syncSlider);

let panelTheme = 'light';
try {
  panelTheme = localStorage.getItem('feel:theme') === 'dark' ? 'dark' : 'light';
} catch {
  // storage blocked — default to light
}
let showDots = true;
function applyTheme() {
  panel.dataset.theme = panelTheme;
  themeBtn.textContent = panelTheme === 'dark' ? 'Light' : 'Dark';
  themeBtn.title = panelTheme === 'dark' ? 'Switch to light mode' : 'Switch to monochrome dark mode';
}
applyTheme();
syncSlider();
themeBtn.onclick = async () => {
  panelTheme = panelTheme === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem('feel:theme', panelTheme);
  } catch {
    // storage blocked — choice won't persist
  }
  applyTheme();
  if (current?.shown?.code) {
    codeBox.innerHTML = await highlight(current.shown);
    scrollToHighlight();
  }
};

// Expose Shiki highlighter to same-origin pop-out tabs opened by Feel.
window.__feelHighlight = (src, theme) => highlight(src, theme);

popoutBtn.onclick = () => {
  if (!current) return;
  const styleText = shadow.querySelector('style')?.textContent ?? '';
  const baseState = {
    base: globalThis.__FEEL_BASE__ ?? '',
    chain: current.chain.map(({ component, file, line, column }) => ({ component, file, line, column })),
    activeIndex: current.index,
    theme: panelTheme,
    mode: flowMode,
    showDots,
    filter: current.flowFilter ?? '',
    requests: getRequests(),
    possible: [],
    shown: current.shown,
  };
  const opened = openInNewTab({ styleText, state: baseState });
  if (!opened) {
    codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: 'Popup blocked — allow popups for this dev server to open Feel in a new tab.' }));
  }
};
const titleName = shadow.querySelector('.title b');
const titleFile = shadow.querySelector('.title code');
const nav = shadow.querySelector('nav');
const flowBox = shadow.querySelector('.flow');
const codeBox = shadow.querySelector('.code');
const diagnosticsBox = shadow.querySelector('.diagnostics');
const checksBox = shadow.querySelector('.checks');
let diagnosticsResult = null;
let diagnosticsToken;

function renderChecks(checks) {
  checksBox.replaceChildren(...checks.map((check) => {
    const row = el('div', { className: 'check' }, el('b', { textContent: `${check.label} · ${check.status}` }), el('p', { textContent: check.message }));
    row.dataset.status = check.status;
    return row;
  }), el('button', { textContent: 'Refresh checks', onclick: checkSetup }));
}

async function checkSetup() {
  const token = (diagnosticsToken = {});
  checksBox.textContent = 'Checking setup…';
  try {
    const result = await agentJson(agentUrl('diagnostics'), { timeout: 12000 });
    if (token !== diagnosticsToken) return;
    diagnosticsResult = result;
    renderChecks([...result.checks, ...runtimeChecks(getRequests())]);
  } catch {
    if (token !== diagnosticsToken) return;
    diagnosticsResult = null;
    renderChecks([{ id: 'agent', label: 'Feel agent', status: 'error', message: 'The agent is unavailable. Check the dev server, Feel configuration and agent route, then refresh checks.' }]);
  }
}
diagnosticsBox.addEventListener('toggle', () => { if (diagnosticsBox.open) checkSetup(); });

// chain:  component chain from the page
// index:  which chain entry the data-flow section is showing
// shown:  what the code viewer is showing (agent response), for "Open in editor"
let current = null;
const CACHE_TTL = 5000;
const sourceCache = new Map(); // query string → { at, value }
const reachCache = new Map(); // "file#component" → { at, value: { functions: Set, direct: Set } }

// Show the panel for a component chain, starting at the clicked component.
// onFocus(entry) moves the red outline on the page.
export function showPanel(chain, onFocus) {
  current = { chain, onFocus, index: 0, shown: null, graphActive: null, graphZoom: 'fit', flowFilter: '' };
  panel.classList.add('open');
  selectEntry(chain.length - 1);
}

export function hidePanel() {
  current = null;
  panel.classList.remove('open');
}

// Lets the page ignore clicks that land inside the panel.
export function isInPanel(event) {
  return event.composedPath().includes(host);
}

// New API calls may arrive while the panel is open — refresh the list, and
// the table view if one is open (its "recent changes" may have grown).
onRequestsChange(() => {
  if (!current) return;
  if (diagnosticsBox.open && diagnosticsResult) renderChecks([...diagnosticsResult.checks, ...runtimeChecks(getRequests())]);
  renderFlow();
  if (current.shown?.table) showTable(current.shown.table, { silent: true });
});

// --- Chain ----------------------------------------------------------------

function selectEntry(index) {
  if (!current) return; // panel was closed (e.g. a late click on an old button)
  const entry = current.chain[index];
  current.index = index;
  current.onFocus?.(entry);
  renderNav();
  renderFlow();
  showCode({ file: entry.file, line: entry.line });
}

function renderNav() {
  nav.replaceChildren();
  current.chain.forEach((entry, i) => {
    if (i > 0) nav.append(el('span', { className: 'sep', textContent: '›' }));
    nav.append(
      el('button', {
        textContent: entry.component,
        title: `${entry.file}:${entry.line}`,
        className: i === current.index ? 'active' : '',
        onclick: () => selectEntry(i),
      }),
    );
  });
}

// --- Data flow (Layer 2) ------------------------------------------------------

async function renderFlow() {
  if (!current) return;
  const entry = current.chain[current.index];
  const token = (renderFlow.token = {});
  panel.classList.toggle('wide', flowMode === 'graph');
  current.applyZoom = null;
  flowBox.replaceChildren(renderFlowHeader(), el('div', { className: 'empty', textContent: 'Loading data flow…' }));
  let reach, possible;
  try {
    [reach, possible] = await Promise.all([fetchReach(entry), fetchPossible(entry)]);
  } catch (err) {
    if (renderFlow.token !== token || !current) return;
    const retry = el('button', { textContent: 'Retry', onclick: () => {
      const key = `${entry.file}#${entry.component}`;
      reachCache.delete(key);
      possibleCache.delete(key);
      renderFlow();
    } });
    flowBox.replaceChildren(renderFlowHeader(), el('div', { className: 'empty', textContent: err.message }), retry);
    return;
  }
  if (renderFlow.token !== token || !current) return; // superseded meanwhile

  // Group identical calls (same method + url + call path) and keep the latest.
  const groups = new Map();
  for (const req of getRequests()) {
    const owned = ownedFrames(req, entry, reach) ?? actionFrames(req, possible);
    if (!owned || !matchesStatic(req, owned, possible)) continue;
    const key = `${callOf(req)} ${req.frames.map((f) => `${f.file}:${f.line}`).join()}`;
    const prev = groups.get(key);
    groups.set(key, { req, owned, count: (prev?.count ?? 0) + 1 });
  }

  // Static calls that haven't been seen at runtime yet.
  const seen = [...groups.values()].map((g) => g.req);
  const query = current.flowFilter ?? '';
  const filteredGroups = [...groups.values()].filter(({ req }) => matchesRequest(req, query));
  const unseen = possible.filter((c) => !seen.some((req) => sameCall(req, c)) && matchesPossible(c, query));

  const graphMode = flowMode === 'graph';
  panel.classList.toggle('wide', graphMode);
  const content = [];

  current.applyZoom = null;
  if (!filteredGroups.length && !unseen.length) {
    const emptyMsg = query.trim()
      ? `No calls match "${query.trim()}".`
      : 'No API calls detected yet. Try interacting with this component or selecting a parent component. Calls through context or dynamically supplied functions may not be detected.';
    content.push(el('div', { className: 'empty', textContent: emptyMsg }));
    if (graphMode) content.push(renderGraphView(entry, [], [], token));
  } else if (graphMode) {
    content.push(renderGraphView(entry, filteredGroups, unseen, token));
    if (renderFlow.token !== token || !current) return;
  } else {
    if (!filteredGroups.length) content.push(el('div', { className: 'empty', textContent: query.trim() ? `No seen calls match "${query.trim()}".` : 'No API calls seen yet.' }));
    for (const { req, count, owned } of filteredGroups) content.push(renderRequest(req, count, owned));
    if (unseen.length) {
      content.push(
        el(
          'h4',
          { className: 'possible-head' },
          'POSSIBLE CALLS ',
          el('span', { className: 'muted', textContent: '· found in the code, not seen yet' }),
        ),
      );
      for (const c of unseen) content.push(renderPossible(c));
    }
  }

  const hadFilterFocus = shadow.activeElement?.classList?.contains('flow-filter');
  const caret = hadFilterFocus ? shadow.activeElement.selectionStart : null;
  flowBox.replaceChildren(renderFlowHeader(), ...content);
  if (hadFilterFocus) {
    const input = flowBox.querySelector('.flow-filter');
    input?.focus();
    if (input && caret != null) input.setSelectionRange(caret, caret);
  }
  current.applyZoom?.();
}

// What a request calls. Every Server Action of a page has the page's URL.
function callOf(req) {
  const action = req.backend?.method === 'ACTION' && req.backend.handlers?.[0];
  return `${req.method} ${req.url}${action ? ` ${action.file}:${action.line}` : ''}`;
}

// Is this runtime request the same call as a static one?
// Same method, and the same backend route (or, without backend info, a URL
// that fits the static pattern — "*" matches one path segment).
// A Server Action is the same function: its URL is the page's.
function sameCall(req, call) {
  if (req.backend?.method === 'ACTION' || call.method === 'ACTION') {
    const ran = req.backend?.handlers?.[0];
    return req.backend?.method === call.method && Boolean(ran && call.route) && ran.file === call.route.file && ran.line === call.route.line;
  }
  if (req.method !== call.method) return false;
  const trim = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  if (req.backend && call.route) return trim(req.backend.path) === trim(call.route.path);
  const path = trim(new URL(req.url, location.href).pathname);
  const target = trim(call.url.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]);
  const esc = (s) => s.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+');
  const pattern =
    target === '*'
      ? /^\/.*$/
      : target.startsWith('*/')
        ? new RegExp(`^/(?:.+/)?${esc(target.slice(2))}$`)
        : new RegExp(`^${esc(target)}$`);
  return pattern.test(path);
}

// A static call, drawn like a runtime request but dashed.
function renderPossible(c) {
  const head = el(
    'div',
    { className: 'req-head' },
    el('span', { className: 'method', textContent: c.method }),
    ` ${c.url}`,
    el('span', { className: 'static-tag', textContent: 'static' }),
  );

  const frontend = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Frontend' }));
  c.chain.forEach((n, i) => {
    if (i > 0) frontend.append(el('span', { className: 'muted', textContent: '→' }));
    frontend.append(el('button', { className: 'fe', textContent: n.fn, title: `${n.file}:${n.line}`, onclick: () => showCode({ file: n.file, line: n.line }) }));
  });

  const backend = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Backend' }));
  const rows = [head, frontend, backend];
  if (c.route) {
    const h = c.route.handler;
    backend.append(
      el('span', { textContent: `${c.route.method} ${c.route.path}` }),
      el('span', { className: 'muted', textContent: '→' }),
      el('button', {
        className: 'be',
        textContent: h.name ?? 'inline handler',
        title: `${h.file}:${h.line}`,
        onclick: () => showCode({ file: h.file, line: h.line }),
      }),
    );
    for (const q of c.route.queries) rows.push(renderQuery({ ...q, duration: null, rowCount: null, static: true }));
  } else {
    backend.append(el('span', { className: 'muted', textContent: 'no matching route found in the project' }));
  }
  return el('div', { className: 'req possible' }, ...rows);
}

const possibleCache = new Map(); // "file#component" → { at, promise }
function fetchPossible({ file, component }) {
  const key = `${file}#${component}`;
  const hit = possibleCache.get(key);
  if (hit && Date.now() - hit.at < 5000) return hit.promise;
  const q = new URLSearchParams({ file, component });
  const promise = agentJson(agentUrl(`possible?${q}`)).then((body) => body.calls ?? []);
  possibleCache.set(key, { at: Date.now(), promise });
  return promise;
}

// "DATA FLOW   [filter…] [List] [Graph]"
function renderFlowHeader() {
  const filter = el('input', {
    className: 'flow-filter',
    type: 'search',
    value: current?.flowFilter ?? '',
    placeholder: 'Filter route, SQL, table…',
    oninput: (e) => {
      if (!current) return;
      current.flowFilter = e.target.value;
      renderFlow();
    },
  });
  filter.setAttribute('aria-label', 'Filter data flow');
  const toggle = (mode, label) =>
    el('button', {
      textContent: label,
      className: flowMode === mode ? 'active' : '',
      onclick: () => {
        flowMode = mode;
        try {
          localStorage.setItem('feel:flowMode', mode);
        } catch {
          // storage blocked — the choice just won't be remembered
        }
        syncSlider();
        renderFlow();
      },
    });
  return el(
    'div',
    { className: 'flow-head' },
    el('h4', { textContent: 'DATA FLOW' }),
    el('div', { className: 'flow-controls' }, filter, el('div', { className: 'toggle' }, toggle('list', 'List'), toggle('graph', 'Graph'))),
  );
}

// Graph mode: fetch table details (for related tables + recent changes),
// build the graph and render it. Clicking a node opens its code or table.
function renderGraphView(entry, groups, possible, token) {
  const tables = new Set();
  for (const { req } of groups) if (req.supabase?.table) tables.add(req.supabase.table);
  for (const { req } of groups) for (const q of req.backend?.queries ?? []) for (const t of q.tables ?? []) tables.add(t.name);
  for (const c of possible) for (const q of c.route?.queries ?? []) for (const t of q.tables) tables.add(t.name);

  const tableInfo = new Map();
  const metadataStatus = el('div', { className: 'empty', textContent: tables.size ? 'Loading table details…' : '' });
  const draw = () => renderGraph(buildGraph({ entry, requests: groups.map((g) => ({ req: g.req, frames: g.owned })), possible, tableInfo }), {
    activeKey: current.graphActive,
    onSelect: (n) => {
      current.graphActive = n.key;
      flowBox.querySelectorAll('.gnode.active').forEach((d) => d.classList.remove('active'));
      flowBox.querySelector(`.gnode[data-key="${CSS.escape(n.key)}"]`)?.classList.add('active');
      if (n.action.table) showTable(n.action.table);
      else showCode(n.action.code);
    },
  });

  // Zoom: the graph is drawn at full size and scaled with a CSS transform.
  // The wrapper gets the scaled size, so scrollbars match what you see.
  let graph = draw();
  const scaler = el('div', { className: 'graph-scaler' }, graph);
  const applyZoom = () => {
    const available = flowBox.clientWidth - 32; // minus .flow padding
    const width = parseFloat(graph.style.width);
    const height = parseFloat(graph.style.height);
    // "Fit" never goes below 70% — smaller than that is unreadable; scroll instead.
    const scale = current.graphZoom === 'fit' ? Math.max(0.7, Math.min(1, available / width)) : current.graphZoom;
    graph.style.transform = `scale(${scale})`;
    scaler.style.width = `${width * scale}px`;
    scaler.style.height = `${height * scale}px`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    return scale;
  };
  const zoomBy = (step) => {
    const scale = applyZoom();
    current.graphZoom = Math.min(1.5, Math.max(0.3, Math.round((scale + step) * 10) / 10));
    applyZoom();
  };
  const zoomLabel = el('span', { className: 'muted zoom-label' });
  const dotsBtn = el('button', {
    textContent: showDots ? 'Dots' : 'Plain',
    className: showDots ? 'active' : '',
    title: 'Toggle dotted canvas grid',
    onclick: () => {
      showDots = !showDots;
      scrollEl.classList.toggle('dotted', showDots);
      dotsBtn.textContent = showDots ? 'Dots' : 'Plain';
      dotsBtn.classList.toggle('active', showDots);
    },
  });
  const controls = el(
    'div',
    { className: 'zoom' },
    dotsBtn,
    el('button', { textContent: '−', title: 'Zoom out', onclick: () => zoomBy(-0.1) }),
    zoomLabel,
    el('button', { textContent: '+', title: 'Zoom in', onclick: () => zoomBy(0.1) }),
    el('button', { textContent: 'Fit', title: 'Fit to width', onclick: () => ((current.graphZoom = 'fit'), applyZoom()) }),
  );
  const scrollEl = el('div', { className: `graph-scroll${showDots ? ' dotted' : ''}` }, scaler);
  current.applyZoom = applyZoom; // re-run when the panel is resized (see below)
  // Enrich an already visible graph. A slow/offline database must never
  // hide the component, request, handler or SQL nodes we already have.
  const active = () => current && renderFlow.token === token && flowMode === 'graph';
  const enrich = async () => {
    await Promise.all([...tables].map(async (name) => tableInfo.set(name, await fetchTableInfo(name))));
    if (!active()) return;
    metadataStatus.textContent = [...tables].some((name) => !tableInfo.get(name)) ? 'Some table details are unavailable. The data-flow graph is still available.' : '';
    const related = new Set();
    for (const info of tableInfo.values()) {
      info?.references.forEach((f) => related.add(f.to_table));
      info?.referencedBy.forEach((f) => related.add(f.from_table));
    }
    graph = draw();
    scaler.replaceChildren(graph);
    applyZoom();
    await Promise.all([...related].filter((n) => !tableInfo.has(n)).map(async (name) => tableInfo.set(name, await fetchTableInfo(name))));
    if (!active()) return;
    graph = draw();
    scaler.replaceChildren(graph);
    applyZoom();
  };
  if (tables.size) void enrich().catch(() => {
    if (active()) metadataStatus.textContent = 'Table details are unavailable. The data-flow graph is still available.';
  });

  return el('div', {}, controls, metadataStatus, scrollEl);
}

// "Fit" depends on the panel's width, which changes with the window.
new ResizeObserver(() => current?.applyZoom?.()).observe(flowBox);

// Table details for the graph. Cached briefly so a burst of requests doesn't
// refetch the same table over and over, but changes still show up quickly.
const tableCache = new Map(); // name → { at, promise }
function fetchTableInfo(name) {
  const hit = tableCache.get(name);
  if (hit && Date.now() - hit.at < 2000) return hit.promise;
  const promise = agentJson(agentUrl(`db/table?name=${encodeURIComponent(name)}`), { timeout: 3000 })
    .catch(() => null);
  tableCache.set(name, { at: Date.now(), promise });
  return promise;
}

// Does this request belong to the selected component? Returns the frames
// that are the component's part of the call (innermost first), or null.
// Walk the stack from the fetch outwards:
//   - every frame must be code the component can reach (static call graph)…
//   - …until we hit the component's own code (runtime: it's on the stack) → yes
//   - if we run out of reachable frames first, it's still ours when the last
//     one is something the component calls *directly* — e.g. SalesChart calls
//     useApi, and useApi's effect made the request.
// This stops at event boundaries too: a refetch triggered by NewOrderButton's
// click has handleClick further out, but fetchSales isn't reachable from it.
function ownedFrames(req, entry, reach) {
  if (!req.frames) return null; // stack not resolved yet
  const owned = [];
  for (const f of req.frames) {
    owned.push(f);
    if (f.file === entry.file && f.component === entry.component) return owned;
    if (!f.top || !reach.functions.has(`${f.file}#${f.top}`)) {
      owned.pop();
      break;
    }
  }
  const last = owned[owned.length - 1];
  if (!last || !reach.direct.has(`${last.file}#${last.top}`)) return null;
  owned.byReference = true; // the component isn't on the stack — see matchesStatic
  return owned;
}

// A Server Action that no form sent (onClick={() => addItem(…)}) has none of
// your code on the stack: it's ours when this component refers to the action.
// The way to it is then the static one, innermost first like a stack.
function actionFrames(req, possible) {
  if (req.backend?.method !== 'ACTION' || !req.frames || req.frames.some((f) => f.component)) return null;
  const call = possible.find((c) => sameCall(req, c));
  return call ? [...call.chain].reverse() : null;
}

// A shared function (an SWR `fetcher`, a generic `request()` helper) is
// referenced by many components, so "reachable + directly referenced" alone
// would give every one of them every request through it. When the static
// analysis knows which URLs *this* component fetches through that function,
// the request must be one of them.
function matchesStatic(req, owned, possible) {
  if (!owned.byReference) return true; // component on the stack — certain
  const via = owned[owned.length - 1].top;
  const related = possible.filter((c) => c.chain.some((n) => n.fn === via));
  return !related.length || related.some((c) => sameCall(req, c));
}

// owned: shown when the stack holds none of your code (see actionFrames).
function renderRequest(req, count, owned = []) {
  const frames = req.frames.length ? req.frames : owned;
  const ok = req.status >= 200 && req.status < 400;
  const head = el(
    'div',
    { className: 'req-head' },
    el('span', { className: 'method', textContent: req.method }),
    ` ${req.url}`,
    el('span', { className: `status ${ok ? 'ok' : 'bad'}`, textContent: req.status || 'failed' }),
    el('span', { className: 'muted', textContent: ` · ${Math.round(req.duration)} ms${count > 1 ? ` · ×${count}` : ''}` }),
  );

  // Frontend: the stack, outermost first — e.g. useApi → fetchSales → getJson.
  // A library that called your code (React Query, SWR, …) shows as "⇢ lib ⇢".
  const frontend = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Frontend' }));
  [...frames].reverse().forEach((f, i) => {
    if (f.lib) {
      frontend.append(el('span', { className: 'lib', textContent: `⇢ ${f.lib} ⇢`, title: `${f.lib} called your code` }));
      return;
    }
    if (i > 0 && !frames[frames.length - i]?.lib) frontend.append(el('span', { className: 'muted', textContent: '→' }));
    frontend.append(
      el('button', {
        className: 'fe',
        textContent: f.fn ?? '(anonymous)',
        title: `${f.file}:${f.line}`,
        onclick: () => showCode({ file: f.file, line: f.line }),
      }),
    );
  });

  // Backend: the route and its handler(s), from the X-Feel-Route header.
  const backend = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Backend' }));
  if (req.backend) {
    backend.append(el('span', { textContent: `${req.backend.method} ${req.backend.path}` }));
    for (const h of req.backend.handlers) {
      backend.append(
        el('span', { className: 'muted', textContent: '→' }),
        el('button', {
          className: 'be',
          textContent: h.name ?? 'inline handler',
          title: `registered at ${h.file}:${h.line}`,
          // direct: the line *is* the handler (a Next.js route export) — there's
          // no router.get(…) call to follow from it.
          onclick: () => showCode({ file: h.file, line: h.line, resolve: h.direct ? undefined : 'handler', index: h.index }),
        }),
      );
    }
  } else {
    backend.append(el('span', { className: 'muted', textContent: 'not instrumented (add @feel-dev/node)' }));
  }

  const rows = [head, frontend];
  // Supabase talks directly to PostgREST, so no Node instrumentation is needed.
  if (req.backend || !req.supabase) rows.push(backend);
  if (req.supabase) rows.push(renderSupabase(req.supabase));
  const dupes = duplicateQueryCounts(req.backend?.queries ?? []);
  for (const q of req.backend?.queries ?? []) rows.push(renderQuery(q, dupes.get(normalizeSql(q.sql)) ?? 0));
  // The backend left some out to keep its response header small.
  const hidden = req.backend?.truncated;
  if (hidden) {
    const note = `(${hidden} more quer${hidden === 1 ? 'y' : 'ies'} not shown)`;
    rows.push(el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Database' }), el('span', { className: 'muted', textContent: note })));
  }
  if (req.changes?.length) rows.push(renderRequestChanges(req.changes));
  return el('div', { className: 'req' }, ...rows);
}

function renderSupabase(supabase) {
  const row = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Supabase' }));
  if (supabase.rpc) {
    row.append(
      el('span', { textContent: 'rpc ' }),
      el('span', { className: 'mono', textContent: supabase.rpc }),
    );
  } else {
    row.append(
      el('span', { textContent: `${supabase.operation} ` }),
      el('button', {
        className: 'db read',
        textContent: supabase.table,
        title: `Open ${supabase.table}`,
        onclick: () => showTable(supabase.table),
      }),
    );
  }
  if (supabase.columns.length) row.append(el('span', { className: 'muted', textContent: ` · ${supabase.columns.join(', ')}` }));
  if (supabase.filters.length) {
    row.append(
      el('span', {
        className: 'muted',
        textContent: ` · ${supabase.filters.map(({ name, value }) => `${name}=${value}`).join(' · ')}`,
      }),
    );
  }
  return row;
}

// Changed: the exact rows this request inserted/updated/deleted (request → effect).
//   Changed  [INSERT orders #42] [INSERT notifications #9]
function renderRequestChanges(changes) {
  const row = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Changed' }));
  for (const c of changes) {
    const id = (c.row_data ?? c.old_data)?.id;
    row.append(
      el(
        'button',
        { className: 'db write', title: describeChange(c), onclick: () => showTable(c.table_name) },
        el('span', { className: `op ${c.op.toLowerCase()}`, textContent: c.op }),
        ` ${c.table_name}${id != null ? ` #${id}` : ''}`,
      ),
    );
  }
  return row;
}

// Where a request came from on the page: the innermost frame that sits in a
// component — e.g. NewOrderButton's handleClick.
function originOf(req) {
  return req.frames?.find((f) => f.component) ?? null;
}

// Database: one row per SQL query the backend ran for this request.
//   Database  orders.js:5  INSERT INTO orders … [orders ✎] [users] [products]  4 ms · 1 row
function renderQuery(q, repeatCount = 0) {
  const row = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Database' }));
  row.append(
    q.file
      ? el('button', {
          className: 'be',
          textContent: `${q.file.split(/[\\/]/).pop()}:${q.line}`,
          title: `Query sent from ${q.file}:${q.line}`,
          onclick: () => showCode({ file: q.file, line: q.line }),
        })
      : // Sent by an ORM from inside its own code (e.g. a Prisma batch transaction)
        el('span', { className: 'muted', textContent: 'ORM', title: 'Sent by the ORM — no line in your code on the stack' }),
    el('code', { className: 'sql', textContent: q.sql.replace(/\s+/g, ' ').trim(), title: q.sql.trim() }),
  );
  for (const t of q.tables ?? []) {
    row.append(
      el('button', {
        className: `db ${t.access}`,
        textContent: t.access === 'write' ? `${t.name} ✎` : t.name,
        title: `${t.access === 'write' ? 'Writes to' : 'Reads from'} ${t.name}`,
        onclick: () => showTable(t.name),
      }),
    );
  }
  if (q.static) return row; // not run yet — no timing to show
  if (repeatCount >= 3) {
    row.append(
      el('span', {
        className: 'nplus1',
        textContent: `N+1 ×${repeatCount}`,
        title: `Possible N+1 query — this SQL pattern ran ${repeatCount} times in this request`,
      }),
    );
  }
  const stats = q.error
    ? `error: ${q.error}`
    : `${q.duration == null ? '?' : Math.round(q.duration)} ms · ${q.rowCount ?? '?'} row${q.rowCount === 1 ? '' : 's'}`;
  row.append(el('span', { className: q.error ? 'bad' : 'muted', textContent: stats }));
  return row;
}

// --- Table view (Layer 3) -------------------------------------------------------

async function showTable(name, { silent = false } = {}) {
  const token = silent ? showCode.token : (showCode.token = {});
  if (!silent) {
    titleName.textContent = name;
    titleFile.textContent = 'table · loading…';
    if (current) current.shown = { table: name };
    panel.classList.add('table-mode');
    codeBox.innerHTML = '<div class="status-msg">Loading…</div>';
  }

  try {
    const res = await fetch(agentUrl(`db/table?name=${encodeURIComponent(name)}`), { signal: AbortSignal.timeout(10000) });
    const table = await res.json().catch(() => ({}));
    if (showCode.token !== token || !current || (silent && current.shown?.table !== name)) return;
    if (!res.ok) {
      if (!silent) codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: table.error ?? `Failed to load table (${res.status}).` }));
      return;
    }

    const scrollTop = codeBox.scrollTop;
    titleFile.textContent = `table · ${table.rowCount} rows · ${table.columns.length} columns`;
    codeBox.replaceChildren(renderTable(table));
    if (silent) codeBox.scrollTop = scrollTop;
  } catch (err) {
    if (showCode.token !== token || !current || silent) return;
    codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: `Couldn't load table: ${err.message}` }));
  }
}

function renderTable(t) {
  const fkByColumn = new Map(t.references.map((f) => [f.from_column, f]));
  const view = el('div', { className: 'table-view' });

  // Structure
  view.append(el('h4', { textContent: 'STRUCTURE' }));
  const grid = el('table', { className: 'cols' });
  grid.append(el('tr', {}, ...['Column', 'Type', 'Null', 'Default', 'Key'].map((h) => el('th', { textContent: h }))));
  for (const c of t.columns) {
    const key = el('td');
    if (t.primaryKey.includes(c.name)) key.append(el('span', { className: 'pk', textContent: 'PK' }));
    const fk = fkByColumn.get(c.name);
    if (fk) key.append(tableLink(fk.to_table, `→ ${fk.to_table}.${fk.to_column}`));
    grid.append(
      el(
        'tr',
        {},
        el('td', { className: 'mono', textContent: c.name }),
        el('td', { className: 'muted', textContent: c.type }),
        el('td', { className: 'muted', textContent: c.nullable ? 'yes' : '' }),
        el('td', { className: 'mono muted', textContent: c.default == null ? '' : String(c.default) }),
        key,
      ),
    );
  }
  view.append(grid);

  // Relations
  view.append(el('h4', { textContent: 'RELATIONS' }));
  const rel = el('div', { className: 'relations' });
  for (const f of t.references) {
    rel.append(el('div', {}, 'references ', tableLink(f.to_table), el('span', { className: 'muted', textContent: ` via ${f.from_column} → ${f.to_column}` })));
  }
  for (const f of t.referencedBy) {
    rel.append(el('div', {}, 'referenced by ', tableLink(f.from_table), el('span', { className: 'muted', textContent: ` via ${f.from_table}.${f.from_column} → ${f.to_column}` })));
  }
  if (!t.references.length && !t.referencedBy.length) rel.append(el('div', { className: 'muted', textContent: 'No foreign keys.' }));
  view.append(rel);

  // Indexes
  if (Array.isArray(t.indexes)) {
    view.append(el('h4', { textContent: 'INDEXES' }));
    const idxBox = el('div', { className: 'relations' });
    if (!t.indexes.length) idxBox.append(el('div', { className: 'muted', textContent: 'No indexes.' }));
    for (const idx of t.indexes) {
      const row = el('div', {});
      if (idx.primary) row.append(el('span', { className: 'pk', textContent: 'PK' }));
      else if (idx.unique) row.append(el('span', { className: 'pk', textContent: 'UNIQUE' }));
      row.append(
        el('span', { className: 'mono', textContent: idx.name }),
        el('span', { className: 'muted', textContent: ` (${idx.columns.join(', ')})` }),
      );
      idxBox.append(row);
    }
    view.append(idxBox);
  }

  // Changes
  view.append(el('h4', { textContent: 'RECENT CHANGES' }));
  if (t.auditSupported === false) {
    view.append(el('div', { className: 'muted', textContent: 'Change history is Postgres-only for now.' }));
    return view;
  }
  if (!t.audit) {
    view.append(
      el(
        'div',
        { className: 'audit-off' },
        el('div', { textContent: 'Change tracking is off.' }),
        el('div', {
          className: 'muted',
          textContent: 'Turning it on adds a feel_audit table and a trigger on each table of this dev database, recording every insert, update and delete.',
        }),
        el('button', { textContent: 'Turn on change tracking', onclick: () => enableAudit(t.name) }),
      ),
    );
    return view;
  }
  view.append(renderChanges(t.changes, false));
  if (t.referencedBy.length || t.references.length) {
    view.append(el('h4', { textContent: 'CHANGES IN RELATED TABLES' }));
    view.append(renderChanges(t.relatedChanges, true));
  }
  return view;
}

function renderChanges(changes, showTableName) {
  if (!changes.length) return el('div', { className: 'muted', textContent: 'No changes recorded yet.' });
  const list = el('div', { className: 'changes' });
  for (const c of changes) {
    const row = c.row_data ?? c.old_data ?? {};
    const line = el(
      'div',
      { className: 'change' },
      el('span', { className: 'muted', textContent: timeAgo(c.changed_at) }),
      el('span', { className: `op ${c.op.toLowerCase()}`, textContent: c.op }),
    );
    if (showTableName) line.append(tableLink(c.table_name));
    line.append(el('span', { className: 'mono', textContent: row.id != null ? `#${row.id}` : '' }));
    line.append(renderCause(c));
    line.append(el('span', { className: 'diff', textContent: describeChange(c) }));
    list.append(line);
  }
  return list;
}

// Which request made a change (change → cause), and — if that request came
// from this page — which component and function sent it.
//   via POST /api/orders ← NewOrderButton.handleClick
function renderCause(c) {
  if (!c.request_label) return el('span', { className: 'muted', textContent: 'outside any request' });
  const cause = el('span', { className: 'cause' }, el('span', { className: 'muted', textContent: 'via ' }), c.request_label);
  const req = findRequest(c.request_id);
  const origin = req && originOf(req);
  if (origin) {
    cause.append(
      el('span', { className: 'muted', textContent: ' ← ' }),
      el('button', {
        className: 'fe',
        textContent: origin.fn && origin.fn !== origin.component ? `${origin.component}.${origin.fn}` : origin.component,
        title: `${origin.file}:${origin.line}`,
        onclick: () => showCode({ file: origin.file, line: origin.line }),
      }),
    );
  } else {
    // Found but no component on the stack (e.g. typed in the console), or
    // made elsewhere entirely (another tab, curl, a test).
    const note = req ? ' (no component on the stack)' : ' (not from this page)';
    cause.append(el('span', { className: 'muted', textContent: note }));
  }
  return cause;
}

// INSERT → the new row's values; UPDATE → only what changed; DELETE → the old row.
function describeChange(c) {
  const fmt = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  if (c.op === 'UPDATE' && c.row_data && c.old_data) {
    return Object.keys(c.row_data)
      .filter((k) => JSON.stringify(c.row_data[k]) !== JSON.stringify(c.old_data[k]))
      .map((k) => `${k}: ${fmt(c.old_data[k])} → ${fmt(c.row_data[k])}`)
      .join(', ');
  }
  const row = c.row_data ?? c.old_data;
  if (!row || typeof row !== 'object') return '';
  return Object.entries(row)
    .filter(([k]) => k !== 'id')
    .map(([k, v]) => `${k}=${fmt(v)}`)
    .join(', ');
}

async function enableAudit(tableName) {
  codeBox.innerHTML = '<div class="status-msg">Installing triggers…</div>';
  try {
    const res = await fetch(agentUrl(`db/audit`), { method: 'POST', headers: { 'X-Feel': '1' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: body.error ?? `Failed to enable change tracking (${res.status}).` }));
      return;
    }
    showTable(tableName);
  } catch (err) {
    codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: `Failed to enable change tracking: ${err.message}` }));
  }
}

function tableLink(name, label = name) {
  return el('button', { className: 'db read', textContent: label, onclick: () => showTable(name) });
}

function timeAgo(date) {
  const s = Math.round((Date.now() - new Date(date)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

async function fetchReach({ file, component }) {
  const key = `${file}#${component}`;
  const hit = reachCache.get(key);
  if (!hit || Date.now() - hit.at >= CACHE_TTL) {
    const q = new URLSearchParams({ file, component });
    const body = await agentJson(agentUrl(`reach?${q}`));
    reachCache.set(key, { at: Date.now(), value: { functions: new Set(body.functions), direct: new Set(body.direct) } });
  }
  return reachCache.get(key).value;
}

// --- Code viewer ------------------------------------------------------------

// params: { file, line, resolve?, index? } — see the agent's /source route.
async function showCode(params) {
  if (current) current.shown = null; // leaving any table view
  panel.classList.remove('table-mode');
  titleName.textContent = '…';
  titleFile.textContent = `${params.file}:${params.line}`;
  codeBox.innerHTML = '<div class="status-msg">Loading…</div>';
  const token = (showCode.token = {});

  try {
    const source = await fetchSource(params);
    if (showCode.token !== token || !current) return; // user clicked something else meanwhile
    current.shown = source;
    titleName.textContent = source.name ?? source.file.split('/').pop();
    titleFile.textContent = `${source.file}:${source.highlightLine}`;
    codeBox.innerHTML = await highlight(source);
    scrollToHighlight();
  } catch (err) {
    codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: `Couldn't load source: ${err.message}` }));
  }
}

async function fetchSource(params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
  const hit = sourceCache.get(q);
  if (!hit || Date.now() - hit.at >= CACHE_TTL) {
    const res = await fetch(agentUrl(`source?${q}`));
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    sourceCache.set(q, { at: Date.now(), value: body });
  }
  return sourceCache.get(q).value;
}

// Shiki is loaded only the first time the panel opens, so it doesn't slow
// down the app's page load.
async function highlight({ code, language, startLine, endLine, highlightLine }, themeOverride) {
  const { codeToHtml } = await import('shiki');
  const activeTheme = themeOverride ?? panelTheme;
  return codeToHtml(code, {
    lang: language ?? 'javascript',
    theme: activeTheme === 'dark' ? 'min-dark' : 'github-light',
    transformers: [
      {
        // Called once per line: add the line number and our highlight classes.
        line(node, n) {
          node.properties['data-line'] = n;
          if (n === highlightLine) this.addClassToHast(node, 'hl');
          else if (n >= startLine && n <= endLine) this.addClassToHast(node, 'in');
        },
      },
    ],
  });
}

function scrollToHighlight() {
  const line = codeBox.querySelector('.line.hl');
  if (line) codeBox.scrollTop = line.offsetTop - codeBox.clientHeight / 3;
}

// Vite's dev server has a built-in /__open-in-editor endpoint that opens a
// file:line in whichever editor is running (VS Code, WebStorm, …); Next.js
// has /__nextjs_launch-editor. The agent says which one (openUrl).
function openInEditor() {
  const shown = current?.shown;
  if (!shown?.absPath) return; // e.g. a table view — nothing to open
  fetch(shown.openUrl ?? `/__open-in-editor?file=${encodeURIComponent(`${shown.absPath}:${shown.highlightLine}`)}`).catch(() => {});
}

shadow.querySelector('.open-editor').onclick = openInEditor;
shadow.querySelector('.close').onclick = () => window.dispatchEvent(new CustomEvent('feel:close'));

// Tiny DOM helper: el('button', { textContent: 'Hi', onclick }, ...children)
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
