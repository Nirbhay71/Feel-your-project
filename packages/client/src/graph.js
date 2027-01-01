// Graph view — the whole stack for one component as a left-to-right graph.
//
// Solid = seen at runtime; dashed = found statically, not called yet.
//
//   [SalesChart] → [useApi] → [fetchSales] → [getJson] → [GET /api/sales]
//        → [inline handler] → [SELECT … sales.js:8] → [orders] ┄ [users]
//                                                              ┄ [products]
//                                                              ┄ [notifications]
//
// Our data is already layered (component → frontend → route → handler → SQL
// → tables → related tables), so a column layout is enough — no layout
// library needed. Nodes are HTML (easy text + ellipsis), edges are an SVG
// layer underneath. Everything is positioned from fixed sizes, so nothing has
// to be measured in the DOM.

import { normalizeSql, duplicateQueryCounts } from './sql-insights.js';

const W = 168; // node width
const H = 60; // node height
const GAP = 56; // horizontal gap between swimlane columns (room for pill labels)
const VGAP = 22; // vertical gap between nodes
const PAD = 18;
const LANE_HEAD = 36; // space for swimlane header label at top
const RECENT_MS = 10 * 60 * 1000; // a table "changed recently" = last 10 minutes

// --- Model ------------------------------------------------------------------

// requests:  [{ req, frames }] — frames are the ones owned by the component, innermost first
// possible:  static calls not seen at runtime (agent /possible) — drawn dashed
// tableInfo: Map name → /db/table response (or null if unavailable)
export function buildGraph({ entry, requests, possible = [], tableInfo }) {
  const nodes = new Map();
  const edges = new Map();

  const node = (key, props) => {
    if (!nodes.has(key)) nodes.set(key, { key, depth: 0, ...props });
    return nodes.get(key);
  };
  const edgeRank = (kind) => (kind === 'write' ? 4 : kind === 'read' ? 3 : kind === '' ? 2 : kind === 'static write' ? 1 : 0);
  const edge = (from, to, kind = '') => {
    if (from === to) return;
    // Foreign keys have no direction worth drawing twice (a–b == b–a).
    const k = kind === 'fk' ? [from.key, to.key].sort().join('~') : `${from.key}→${to.key}`;
    const prev = edges.get(k);
    if (!prev || (kind !== 'fk' && edgeRank(kind) > edgeRank(prev.kind))) edges.set(k, { from: from.key, to: to.key, kind });
  };

  const root = node('component', {
    kind: 'component',
    label: entry.component,
    sub: `${short(entry.file)}:${entry.line}`,
    action: { code: { file: entry.file, line: entry.line } },
  });

  for (const { req, frames } of requests) {
    // Frontend: outermost → innermost. The component's own frame is the root.
    let prev = root;
    let depth = 0;

    // A library ran the code on the component's behalf (React Query calling
    // a queryFn): component → [library] → your function. It's the marker just
    // outside the frames the component owns.
    const lib = req.frames?.[frames.length]?.lib;
    const componentOnStack = frames.some((f) => f.file === entry.file && f.component === entry.component);
    if (lib && !componentOnStack) {
      const n = node(`lib:${lib}`, { kind: 'frontend', lib: true, label: lib, sub: 'called your code' });
      n.depth = Math.max(n.depth, ++depth);
      edge(prev, n);
      prev = n;
    }

    for (const f of [...frames].reverse()) {
      if (f.file === entry.file && f.fn === entry.component) continue;
      const n = node(`fe:${f.file}#${f.fn ?? f.line}`, {
        kind: 'frontend',
        label: f.fn ?? '(anonymous)',
        sub: `${short(f.file)}:${f.line}`,
        action: { code: { file: f.file, line: f.line } },
      });
      n.depth = Math.max(n.depth, ++depth);
      edge(prev, n);
      prev = n;
    }

    const b = req.backend;
    if (req.supabase) {
      const s = req.supabase;
      // Keep projects separate: two Supabase projects may expose the same table or RPC.
      const origin = new URL(req.url, 'http://localhost').origin;
      if (s.rpc) {
        const route = node(`supabase:${origin}:rpc:${s.rpc}`, {
          kind: 'route', label: 'Supabase rpc', sub: s.rpc,
        });
        route.error = req.status === 0 || req.status >= 400;
        edge(prev, route);
        if (!b) continue;
      } else {
        const route = node(`supabase:${origin}:${s.operation}:${s.table}`, {
          kind: 'route', label: `Supabase ${s.operation}`, sub: s.table,
        });
        route.error = req.status === 0 || req.status >= 400;
        edge(prev, route);
        const table = node(`table:${s.table}`, { kind: 'table', label: s.table, action: { table: s.table } });
        const access = s.operation === 'select' ? 'read' : 'write';
        if (access === 'write') table.write = true;
        edge(route, table, access);
        if (!b) continue;
      }
    }
    if (!b) {
      const route = node(`request:${req.method} ${req.url}`, {
        kind: 'route', label: `${req.method} ${req.url}`,
        sub: `${req.status || 'failed'} · ${Math.round(req.duration)} ms`,
        error: req.status === 0 || req.status >= 400,
      });
      edge(prev, route);
      continue;
    }

    // API route
    const route = node(`route:${b.method} ${b.path}`, { kind: 'route', label: `${b.method} ${b.path}` });
    route.sub = `${req.status} · ${Math.round(req.duration)} ms`;
    edge(prev, route);

    // Handler chain (middleware → handler)
    prev = route;
    b.handlers.forEach((h, i) => {
      const n = node(`handler:${h.file}:${h.line}:${h.index}`, {
        kind: 'handler',
        label: h.name ?? 'inline handler',
        sub: `${short(h.file)}:${h.line}`,
        action: { code: { file: h.file, line: h.line, resolve: h.direct ? undefined : 'handler', index: h.index } },
      });
      n.depth = Math.max(n.depth, i);
      if (!route.action) route.action = n.action;
      edge(prev, n);
      prev = n;
    });
    const handler = prev;

    // SQL queries and the tables they touch
    const dupes = duplicateQueryCounts(b.queries ?? []);
    for (const q of b.queries ?? []) {
      const repeats = dupes.get(normalizeSql(q.sql)) ?? 0;
      // No file: sent by an ORM from inside its own code — keyed by its SQL.
      const qn = node(q.file ? `query:${q.file}:${q.line}` : `query:${q.sql}`, {
        kind: 'query',
        label: q.sql.replace(/\s+/g, ' ').trim(),
        sub: `${q.file ? `${short(q.file)}:${q.line}` : 'ORM'}${q.duration != null ? ` · ${Math.round(q.duration)} ms` : ''}${repeats >= 3 ? ` · N+1 ×${repeats}` : ''}`,
        error: !!q.error,
        warning: repeats >= 3,
        action: q.file ? { code: { file: q.file, line: q.line } } : handler.action,
      });
      if (repeats >= 3) qn.warning = true;
      edge(handler, qn);
      for (const t of q.tables ?? []) {
        const tn = node(`table:${t.name}`, { kind: 'table', label: t.name, action: { table: t.name } });
        if (t.access === 'write') tn.write = true;
        edge(qn, tn, t.access);
      }
    }
  }

  // Static calls that haven't run yet. Nodes they share with runtime calls
  // (same function, route, handler, query or table) are reused; new ones are
  // marked static and drawn dashed, as are their edges.
  const staticNode = (key, props) => {
    const isNew = !nodes.has(key);
    const n = node(key, props);
    if (isNew) n.static = true;
    return n;
  };
  for (const c of possible) {
    let prev = root;
    c.chain.forEach((f, i) => {
      if (i === 0 && f.fn === entry.component) return; // the component itself
      const n = staticNode(`fe:${f.file}#${f.fn}`, {
        kind: 'frontend',
        label: f.fn,
        sub: `${short(f.file)}:${f.line}`,
        action: { code: { file: f.file, line: f.line } },
      });
      n.depth = Math.max(n.depth, i);
      edge(prev, n, 'static');
      prev = n;
    });

    if (!c.route) {
      const n = staticNode(`route:${c.method} ${c.url}`, { kind: 'route', label: `${c.method} ${c.url}`, sub: 'no matching route' });
      edge(prev, n, 'static');
      continue;
    }
    const r = c.route;
    const route = staticNode(`route:${r.method} ${r.path}`, { kind: 'route', label: `${r.method} ${r.path}`, sub: 'not called yet' });
    edge(prev, route, 'static');

    const h = r.handler;
    const handler = staticNode(`handler:${r.file}:${r.line}:${h.index}`, {
      kind: 'handler',
      label: h.name ?? 'inline handler',
      sub: `${short(h.file)}:${h.line}`,
      action: { code: { file: h.file, line: h.line } },
    });
    if (!route.action) route.action = handler.action;
    edge(route, handler, 'static');

    for (const q of r.queries) {
      const qn = staticNode(`query:${q.file}:${q.line}`, {
        kind: 'query',
        label: q.sql.replace(/\s+/g, ' ').trim(),
        sub: `${short(q.file)}:${q.line}`,
        action: { code: { file: q.file, line: q.line } },
      });
      edge(handler, qn, 'static');
      for (const t of q.tables) {
        const tn = staticNode(`table:${t.name}`, { kind: 'table', label: t.name, action: { table: t.name } });
        if (t.access === 'write') tn.write = true;
        edge(qn, tn, t.access === 'write' ? 'static write' : 'static');
      }
    }
  }

  // Related tables via foreign keys (both directions).
  const direct = [...nodes.values()].filter((n) => n.kind === 'table');
  for (const tn of direct) {
    const info = tableInfo.get(tn.label);
    if (!info) continue;
    decorateTable(tn, info);
    const others = [...info.references.map((f) => f.to_table), ...info.referencedBy.map((f) => f.from_table)];
    for (const name of others) {
      const other = node(`table:${name}`, { kind: 'related', label: name, action: { table: name } });
      const otherInfo = tableInfo.get(name);
      if (other.kind === 'related' && otherInfo) decorateTable(other, otherInfo);
      edge(tn, other, 'fk');
    }
  }

  return { nodes, edges };
}

// Row count, and when the table last changed (if change tracking is on).
function decorateTable(n, info) {
  const last = info.changes?.[0]?.changed_at;
  n.sub = `${info.rowCount} rows${n.write ? ' · written' : ''}`;
  if (last) {
    n.changed = Date.now() - new Date(last) < RECENT_MS;
    n.sub = `● changed ${timeAgo(last)}`;
  }
}

// --- Layout -------------------------------------------------------------------

function layout(model) {
  const nodes = [...model.nodes.values()];
  const maxDepth = (kind, plus = 0) => Math.max(0, ...nodes.filter((n) => n.kind === kind).map((n) => n.depth + plus));
  const F = maxDepth('frontend'); // frontend columns 1..F
  const HC = maxDepth('handler', 1); // handler columns

  const stage = {
    component: () => 0,
    frontend: (n) => n.depth,
    route: () => F + 1,
    handler: (n) => F + 2 + n.depth,
    query: () => F + 2 + HC,
    table: () => F + 3 + HC,
    related: () => F + 4 + HC,
  };

  // Drop empty columns so the graph stays compact.
  const used = [...new Set(nodes.map((n) => stage[n.kind](n)))].sort((a, b) => a - b);
  const columns = used.map(() => []);
  for (const n of nodes) columns[used.indexOf(stage[n.kind](n))].push(n);

  // Stack each column inside its swimlane, centred against the tallest one.
  const tallest = Math.max(...columns.map((c) => c.length));
  const laneMeta = columns.map((col, ci) => {
    const x = PAD + ci * (W + GAP);
    const offset = ((tallest - col.length) * (H + VGAP)) / 2;
    col.forEach((n, ri) => {
      n.x = x;
      n.y = PAD + LANE_HEAD + offset + ri * (H + VGAP);
    });
    const kind = col[0]?.kind ?? 'query';
    return { x: x - 10, w: W + 20, kind };
  });

  return {
    width: PAD * 2 + columns.length * W + (columns.length - 1) * GAP,
    height: PAD * 2 + LANE_HEAD + tallest * H + (tallest - 1) * VGAP,
    lanes: laneMeta,
  };
}

// --- Rendering ------------------------------------------------------------------

const KIND_LABEL = {
  component: 'Component',
  frontend: 'Frontend',
  route: 'API',
  handler: 'Backend',
  query: 'SQL',
  table: 'Table',
  related: 'Related',
};

const EDGE_LABEL = {
  read: 'read',
  write: 'write',
  fk: 'fk',
  static: 'static',
  'static write': 'write',
};

// onSelect(node) is called when a node is clicked.
export function renderGraph(model, { onSelect, activeKey }) {
  const { width, height, lanes } = layout(model);
  const wrap = el('div', { className: 'graph' });
  Object.assign(wrap.style, { width: `${width}px`, height: `${height}px` });

  // Swimlane background columns with headers (inspired by data-lineage UI)
  for (const lane of lanes) {
    const col = el(
      'div',
      { className: `glane lane-${lane.kind}` },
      el('div', { className: 'glane-head', textContent: KIND_LABEL[lane.kind] ?? lane.kind }),
    );
    Object.assign(col.style, { left: `${lane.x}px`, top: '6px', width: `${lane.w}px`, height: `${height - 12}px` });
    wrap.append(col);
  }

  // Which nodes/edges touch each node — for hover highlighting.
  const neighbours = new Map([...model.nodes.keys()].map((k) => [k, new Set([k])]));
  for (const e of model.edges.values()) {
    neighbours.get(e.from).add(e.to);
    neighbours.get(e.to).add(e.from);
  }

  // Edges (SVG layer, under the nodes)
  const svg = svgEl('svg', { width, height, class: 'edges' });
  svg.append(
    svgEl('defs', {}, svgEl('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 6, markerHeight: 6, orient: 'auto' },
      svgEl('path', { d: 'M0,0 L8,4 L0,8 z', class: 'arrowhead' }))),
  );
  const edgeEls = [];
  const pillEls = [];
  for (const e of model.edges.values()) {
    const a = model.nodes.get(e.from);
    const b = model.nodes.get(e.to);
    const geom = edgeGeometry(a, b);
    const path = svgEl('path', { d: geom.d, class: `edge ${e.kind}` });
    if (e.kind !== 'fk') path.setAttribute('marker-end', 'url(#arrow)');
    path.dataset.from = e.from;
    path.dataset.to = e.to;
    svg.append(path);
    edgeEls.push(path);

    const pillText = EDGE_LABEL[e.kind];
    if (pillText && a.x !== b.x) {
      const pill = el('span', { className: `gpill ${e.kind}`, textContent: pillText });
      Object.assign(pill.style, { left: `${geom.mx}px`, top: `${geom.my}px` });
      pill.dataset.from = e.from;
      pill.dataset.to = e.to;
      pillEls.push(pill);
    }
  }
  wrap.append(svg);
  for (const pill of pillEls) wrap.append(pill);

  // Nodes
  const nodeEls = [];
  for (const n of model.nodes.values()) {
    const kindClass = n.kind === 'table' && n.write ? 'table write' : n.lib ? 'frontend lib' : n.kind;
    const badgeText = n.warning ? 'N+1' : n.lib ? 'Library' : n.static ? 'Static' : KIND_LABEL[n.kind];
    const div = el(
      'div',
      {
        className: `gnode ${kindClass}${n.static ? ' static-node' : ''}${n.changed ? ' changed' : ''}${n.error ? ' error' : ''}${n.warning ? ' warning' : ''}${n.key === activeKey ? ' active' : ''}`,
        title: `${n.label}\n${n.sub ?? ''}`,
      },
      el('div', { className: 'k', textContent: badgeText }),
      el('div', { className: 'l', textContent: n.label }),
      el('div', { className: 's', textContent: n.sub ?? '' }),
    );
    Object.assign(div.style, { left: `${n.x}px`, top: `${n.y}px`, width: `${W}px`, height: `${H}px` });
    div.dataset.key = n.key;
    if (n.action) {
      div.setAttribute('role', 'button');
      div.tabIndex = 0;
      div.onclick = () => onSelect(n);
      div.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(n);
        }
      };
    } else div.classList.add('static');

    div.onmouseenter = () => {
      const near = neighbours.get(n.key);
      wrap.classList.add('hovering');
      nodeEls.forEach((d) => d.classList.toggle('hot', near.has(d.dataset.key)));
      edgeEls.forEach((p) => p.classList.toggle('hot', p.dataset.from === n.key || p.dataset.to === n.key));
      pillEls.forEach((p) => p.classList.toggle('hot', p.dataset.from === n.key || p.dataset.to === n.key));
    };
    div.onmouseleave = () => wrap.classList.remove('hovering');
    wrap.append(div);
    nodeEls.push(div);
  }

  return wrap;
}

// Orthogonal rounded step connector between swimlanes; right-side loop for
// two nodes in the same column (e.g. tables linked by a foreign key).
function edgeGeometry(a, b) {
  const ay = a.y + H / 2;
  const by = b.y + H / 2;
  if (a.x === b.x) {
    const x = a.x + W;
    const bulge = 26 + Math.abs(by - ay) / 7;
    return {
      d: `M${x},${ay} C${x + bulge},${ay} ${x + bulge},${by} ${x},${by}`,
      mx: x + bulge,
      my: (ay + by) / 2,
    };
  }
  const [from, to, fy, ty] = a.x < b.x ? [a, b, ay, by] : [b, a, by, ay];
  const x1 = from.x + W;
  const x2 = to.x;
  const midX = (x1 + x2) / 2;
  if (Math.abs(ty - fy) < 2) {
    return { d: `M${x1},${fy} L${x2},${ty}`, mx: midX, my: fy };
  }
  const dir = ty > fy ? 1 : -1;
  const r = Math.min(8, Math.abs(ty - fy) / 2);
  return {
    d: `M${x1},${fy} L${midX - r},${fy} Q${midX},${fy} ${midX},${fy + dir * r} L${midX},${ty - dir * r} Q${midX},${ty} ${midX + r},${ty} L${x2},${ty}`,
    mx: midX,
    my: (fy + ty) / 2,
  };
}

export const GRAPH_CSS = `
  .graph { position: absolute; top: 0; left: 0; }
  .glane {
    position: absolute; border-radius: 14px;
    background: var(--f-lane); border: 1px solid var(--f-lane-border);
    pointer-events: none;
  }
  .glane-head {
    padding: 8px 12px; font-size: 11px; font-weight: 600; letter-spacing: .03em;
    color: var(--f-muted);
  }
  .graph .edges { position: absolute; inset: 0; overflow: visible; pointer-events: none; }
  .edge { fill: none; stroke: var(--f-edge); stroke-width: 1.5; transition: opacity .15s, stroke-width .15s; }
  .edge.write { stroke: var(--f-danger); }
  .edge.fk { stroke: var(--f-edge-soft); stroke-dasharray: 4 4; }
  .edge.static { stroke: var(--f-edge-soft); stroke-dasharray: 5 4; opacity: .8; }
  .arrowhead { fill: var(--f-edge); }
  .gpill {
    position: absolute; transform: translate(-50%, -50%); pointer-events: none;
    padding: 1px 7px; border-radius: 999px; font: 10px/14px ui-monospace, monospace; font-weight: 600;
    background: var(--f-pill-bg); color: var(--f-pill-fg);
    box-shadow: var(--f-shadow); transition: opacity .15s; white-space: nowrap;
  }
  .gpill.write { background: var(--f-danger); color: #fff; }
  .gnode.static-node { border-style: dashed; opacity: .9; }
  .gnode {
    position: absolute; box-sizing: border-box; padding: 11px 10px 7px;
    background: var(--f-surface); border: 1px solid var(--f-border);
    border-radius: 12px; cursor: pointer;
    box-shadow: var(--f-shadow);
    transition: opacity .15s, border-color .15s, box-shadow .15s, transform .15s;
  }
  .gnode.static { cursor: default; }
  .gnode:hover, .gnode.active, .gnode:focus-visible {
    border-color: var(--f-accent);
    box-shadow: 0 0 0 2px var(--f-accent-ring), var(--f-shadow);
    outline: none;
  }
  .gnode .k {
    position: absolute; top: -9px; right: 10px;
    padding: 1px 7px; border-radius: 999px;
    font-size: 9.5px; line-height: 14px; font-weight: 600; letter-spacing: .02em;
    background: var(--badge-bg, var(--f-surface-2)); color: var(--badge-fg, var(--f-muted));
    border: 1px solid var(--f-border);
  }
  .gnode .l, .gnode .s { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .gnode .l { font: 12px/17px ui-monospace, monospace; font-weight: 600; color: var(--f-text); }
  .gnode .s { font-size: 10.5px; line-height: 15px; color: var(--f-muted); margin-top: 2px; }
  .gnode.component { --badge-bg: var(--b-comp-bg); --badge-fg: var(--b-comp-fg); }
  .gnode.frontend  { --badge-bg: var(--b-fe-bg);   --badge-fg: var(--b-fe-fg); }
  .gnode.lib       { --badge-bg: var(--f-surface-2); --badge-fg: var(--f-muted); cursor: default; }
  .gnode.route     { --badge-bg: var(--b-api-bg);  --badge-fg: var(--b-api-fg); }
  .gnode.handler   { --badge-bg: var(--b-sql-bg);  --badge-fg: var(--b-sql-fg); }
  .gnode.query     { --badge-bg: var(--b-sql-bg);  --badge-fg: var(--b-sql-fg); }
  .gnode.table     { --badge-bg: var(--b-db-bg);   --badge-fg: var(--b-db-fg); }
  .gnode.table.write { --badge-bg: var(--b-comp-bg); --badge-fg: var(--b-comp-fg); }
  .gnode.related   { --badge-bg: var(--f-surface-2); --badge-fg: var(--f-muted); border-style: dashed; }
  .gnode.changed .s { color: var(--f-ok); }
  .gnode.error .s { color: var(--f-danger); }
  .gnode.warning { --badge-bg: var(--b-warn-bg); --badge-fg: var(--b-warn-fg); border-color: var(--f-warn); }
  .gnode.warning .s { color: var(--f-warn); }
  .graph.hovering .gnode:not(.hot) { opacity: .35; }
  .graph.hovering .edge:not(.hot), .graph.hovering .gpill:not(.hot) { opacity: .15; }
  .graph.hovering .edge.hot { stroke-width: 2.2; }
`;

// --- Helpers ----------------------------------------------------------------------

const short = (file) => file.split(/[\\/]/).pop();

function timeAgo(date) {
  const s = Math.round((Date.now() - new Date(date)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}
