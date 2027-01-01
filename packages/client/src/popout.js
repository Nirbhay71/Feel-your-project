// Open Feel's inspector in a standalone same-origin browser tab so developers
// can keep the full-screen swimlane graph, code, and schema open alongside their app.
//
// Uses window.open('about:blank', '_blank') synchronously inside the click handler
// (no popup blocker issues, inherits the app's exact origin for /__feel/* fetches,
// works identically on Vite and Next.js including basePath).

export function buildPopoutHtml({ styleText, title }) {
  const safeTitle = String(title ?? 'Feel Inspector').replace(/[<>]/g, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Feel · ${safeTitle}</title>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
    ${styleText}
    .panel {
      position: static !important;
      display: flex !important;
      width: 100vw !important;
      height: 100vh !important;
      border-left: 0 !important;
      box-shadow: none !important;
    }
    .flow { max-height: none !important; height: var(--f-split, 52%); flex: none; }
    .code { flex: 1; min-height: 0; }
    .popout-tab, .close, .width-control { display: none !important; }
  </style>
</head>
<body>
  <div id="mount"></div>
  <script>
    (() => {
      const state = window.__feelState;
      if (!state) return;

      const mount = document.getElementById('mount');
      const el = (tag, props = {}, ...children) => {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...children);
        return node;
      };
      const agentUrl = (route) => (state.base || '') + '/__feel/' + route;

      let theme = state.theme === 'dark' ? 'dark' : 'light';
      let mode = state.mode === 'graph' ? 'graph' : 'list';
      let showDots = state.showDots !== false;
      let filter = state.filter || '';
      let index = Math.max(0, Math.min(state.activeIndex || 0, Math.max(0, state.chain.length - 1)));
      let splitPct = 52;
      let zoom = 1;
      let shown = state.shown || null;
      let possible = state.possible || [];
      let activeKey = null;

      const panel = el('div', { className: 'panel open', 'data-theme': theme });
      panel.dataset.theme = theme;
      panel.style.setProperty('--f-split', splitPct + '%');

      const titleName = el('b', { textContent: state.chain[index]?.component || 'Feel' });
      const titleFile = el('code', { textContent: state.chain[index] ? state.chain[index].file + ':' + state.chain[index].line : '' });
      const titleBox = el('div', { className: 'title' }, titleName, titleFile);

      const splitVal = el('span', { className: 'muted mono', textContent: splitPct + '%' });
      const splitSlider = el('input', {
        type: 'range', min: '20', max: '80', value: String(splitPct),
        title: 'Adjust flow / inspector split height',
        oninput: (e) => {
          splitPct = Number(e.target.value);
          splitVal.textContent = splitPct + '%';
          panel.style.setProperty('--f-split', splitPct + '%');
        },
      });
      splitSlider.setAttribute('aria-label', 'Split height');
      const splitCtrl = el('label', { className: 'size-control' }, el('span', { textContent: 'Split' }), splitSlider, splitVal);

      const themeBtn = el('button', {
        className: 'theme-toggle',
        textContent: theme === 'dark' ? 'Light' : 'Dark',
        onclick: async () => {
          theme = theme === 'dark' ? 'light' : 'dark';
          panel.dataset.theme = theme;
          themeBtn.textContent = theme === 'dark' ? 'Light' : 'Dark';
          if (shown?.code) await renderCode(shown);
        },
      });
      const openBtn = el('button', {
        className: 'open-editor',
        textContent: 'Open in editor ↗',
        onclick: () => {
          if (!shown?.absPath) return;
          fetch(shown.openUrl || '/__open-in-editor?file=' + encodeURIComponent(shown.absPath + ':' + shown.highlightLine)).catch(() => {});
        },
      });

      const header = el('header', {}, titleBox, splitCtrl, themeBtn, openBtn);
      const nav = el('nav');
      const flowBox = el('div', { className: 'flow' });
      const codeBox = el('div', { className: 'code' });
      panel.append(header, nav, flowBox, codeBox);
      mount.append(panel);

      function renderNav() {
        nav.replaceChildren();
        state.chain.forEach((entry, i) => {
          if (i > 0) nav.append(el('span', { className: 'sep', textContent: '›' }));
          nav.append(el('button', {
            textContent: entry.component,
            className: i === index ? 'active' : '',
            onclick: () => selectEntry(i),
          }));
        });
      }

      function matches(parts) {
        const q = filter.trim().toLowerCase();
        return !q || parts.filter(Boolean).join(' ').toLowerCase().includes(q);
      }

      function reqMatches(r) {
        const parts = [r.method, r.url];
        if (r.supabase) parts.push('supabase', r.supabase.operation, r.supabase.table, r.supabase.rpc);
        if (r.backend) {
          parts.push(r.backend.method, r.backend.path);
          (r.backend.handlers || []).forEach((h) => parts.push(h.name, h.file));
          (r.backend.queries || []).forEach((q) => {
            parts.push(q.sql, q.file);
            (q.tables || []).forEach((t) => parts.push(t.name));
          });
        }
        return matches(parts);
      }

      function possibleMatches(c) {
        const parts = [c.method, c.url];
        (c.chain || []).forEach((n) => parts.push(n.fn, n.file));
        if (c.route) {
          parts.push(c.route.method, c.route.path, c.route.handler?.name, c.route.handler?.file);
          (c.route.queries || []).forEach((q) => {
            parts.push(q.sql, q.file);
            (q.tables || []).forEach((t) => parts.push(t.name));
          });
        }
        return matches(parts);
      }

      function renderFlowHeader() {
        const input = el('input', {
          className: 'flow-filter', type: 'search', value: filter,
          placeholder: 'Filter route, SQL, table…',
          oninput: (e) => {
            filter = e.target.value;
            const caret = e.target.selectionStart;
            renderFlow();
            const next = flowBox.querySelector('.flow-filter');
            next?.focus();
            if (next && caret != null) next.setSelectionRange(caret, caret);
          },
        });
        const toggleBtn = (m, label) => el('button', {
          textContent: label, className: mode === m ? 'active' : '',
          onclick: () => { mode = m; renderFlow(); },
        });
        return el('div', { className: 'flow-head' },
          el('h4', { textContent: 'DATA FLOW' }),
          el('div', { className: 'flow-controls' }, input, el('div', { className: 'toggle' }, toggleBtn('list', 'List'), toggleBtn('graph', 'Graph'))),
        );
      }

      function renderListFlow(reqs, calls) {
        const out = [];
        for (const req of reqs) {
          const ok = req.status >= 200 && req.status < 400;
          const card = el('div', { className: 'req' },
            el('div', { className: 'req-head' },
              el('span', { className: 'method', textContent: req.method }),
              el('span', { textContent: req.url }),
              el('span', { className: 'status ' + (ok ? 'ok' : 'bad'), textContent: String(req.status || 'failed') }),
              el('span', { className: 'muted', textContent: Math.round(req.duration || 0) + ' ms' }),
            ),
          );
          if (req.supabase) {
            const s = req.supabase;
            const row = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Supabase' }));
            if (s.rpc) row.append(el('span', { textContent: 'rpc ' }), el('span', { className: 'mono', textContent: s.rpc }));
            else row.append(el('span', { textContent: s.operation + ' ' }), el('button', { className: 'db read', textContent: s.table, onclick: () => loadTable(s.table) }));
            card.append(row);
          }
          if (req.backend) {
            const be = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Backend' }), el('span', { textContent: req.backend.method + ' ' + req.backend.path }));
            (req.backend.handlers || []).forEach((h) => {
              be.append(el('button', {
                className: 'be', textContent: h.name || 'inline handler',
                onclick: () => loadCode({ file: h.file, line: h.line, resolve: h.direct ? undefined : 'handler', index: h.index }),
              }));
            });
            card.append(be);
            (req.backend.queries || []).forEach((q) => {
              const qr = el('div', { className: 'hop' }, el('span', { className: 'tag', textContent: 'Database' }));
              if (q.file) qr.append(el('button', { className: 'be', textContent: q.file.split(/[\\\\/]/).pop() + ':' + q.line, onclick: () => loadCode({ file: q.file, line: q.line }) }));
              qr.append(el('code', { className: 'sql', textContent: (q.sql || '').replace(/\\s+/g, ' ').trim(), title: q.sql || '' }));
              (q.tables || []).forEach((t) => qr.append(el('button', { className: 'db ' + t.access, textContent: t.access === 'write' ? t.name + ' ✎' : t.name, onclick: () => loadTable(t.name) })));
              card.append(qr);
            });
          }
          out.push(card);
        }
        if (calls.length) {
          out.push(el('h4', { className: 'possible-head', textContent: 'POSSIBLE CALLS' }));
          for (const c of calls) {
            const row = el('div', { className: 'req possible' },
              el('div', { className: 'req-head' },
                el('span', { className: 'method', textContent: c.method }),
                el('span', { textContent: c.url }),
                el('span', { className: 'static-tag', textContent: 'static' }),
              ),
            );
            if (c.route?.handler) {
              row.append(el('div', { className: 'hop' },
                el('span', { className: 'tag', textContent: 'Backend' }),
                el('button', { className: 'be', textContent: c.route.handler.name || 'inline handler', onclick: () => loadCode({ file: c.route.handler.file, line: c.route.handler.line }) }),
              ));
            }
            out.push(row);
          }
        }
        if (!out.length) out.push(el('div', { className: 'empty', textContent: filter.trim() ? 'No calls match "' + filter.trim() + '".' : 'No API calls detected yet.' }));
        return out;
      }

      function renderGraphFlow(entry, reqs, calls) {
        const nodes = new Map();
        const edges = [];
        const addNode = (key, props) => {
          if (!nodes.has(key)) nodes.set(key, { key, ...props });
          return nodes.get(key);
        };
        const addEdge = (from, to, kind = '') => {
          if (from === to) return;
          if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, kind });
        };

        addNode('component', { col: 0, kind: 'component', label: entry.component, sub: entry.file.split(/[\\\\/]/).pop() + ':' + entry.line, code: { file: entry.file, line: entry.line } });
        reqs.forEach((r) => {
          const routeKey = r.supabase ? 'sb:' + (r.supabase.rpc || r.supabase.table) : r.backend ? 'rt:' + r.backend.method + r.backend.path : 'rq:' + r.method + r.url;
          addNode(routeKey, { col: 1, kind: 'route', label: r.supabase ? 'Supabase ' + r.supabase.operation : r.method + ' ' + (r.backend?.path || r.url), sub: String(r.status || 'failed') + ' · ' + Math.round(r.duration || 0) + ' ms' });
          addEdge('component', routeKey);
          if (r.supabase?.table) {
            addNode('tb:' + r.supabase.table, { col: 3, kind: 'table', label: r.supabase.table, sub: r.supabase.operation, table: r.supabase.table });
            addEdge(routeKey, 'tb:' + r.supabase.table, r.supabase.operation === 'select' ? 'read' : 'write');
          }
          (r.backend?.queries || []).forEach((q, qi) => {
            const qk = 'q:' + (q.file ? q.file + ':' + q.line : qi + (q.sql || ''));
            addNode(qk, { col: 2, kind: 'query', label: (q.sql || '').replace(/\\s+/g, ' ').trim(), sub: q.file ? q.file.split(/[\\\\/]/).pop() + ':' + q.line : 'ORM', code: q.file ? { file: q.file, line: q.line } : null });
            addEdge(routeKey, qk);
            (q.tables || []).forEach((t) => {
              addNode('tb:' + t.name, { col: 3, kind: t.access === 'write' ? 'table write' : 'table', label: t.name, sub: t.access, table: t.name });
              addEdge(qk, 'tb:' + t.name, t.access);
            });
          });
        });
        calls.forEach((c) => {
          const rk = 'st:' + c.method + c.url;
          addNode(rk, { col: 1, kind: 'route', label: c.method + ' ' + c.url, sub: 'static', static: true, code: c.route?.handler ? { file: c.route.handler.file, line: c.route.handler.line } : null });
          addEdge('component', rk, 'static');
        });

        const W = 172, H = 60, GAP = 56, VGAP = 22, PAD = 18, TOP = 36;
        const usedCols = [...new Set([...nodes.values()].map((n) => n.col))].sort((a, b) => a - b);
        const cols = usedCols.map((c) => [...nodes.values()].filter((n) => n.col === c));
        const tallest = Math.max(1, ...cols.map((c) => c.length));
        const width = PAD * 2 + cols.length * W + Math.max(0, cols.length - 1) * GAP;
        const height = PAD * 2 + TOP + tallest * H + (tallest - 1) * VGAP;
        const wrap = el('div', { className: 'graph' });
        wrap.style.width = width + 'px';
        wrap.style.height = height + 'px';

        const LABELS = ['Component', 'API', 'SQL', 'Table'];
        cols.forEach((col, ci) => {
          const x = PAD + ci * (W + GAP);
          const off = ((tallest - col.length) * (H + VGAP)) / 2;
          col.forEach((n, ri) => { n.x = x; n.y = PAD + TOP + off + ri * (H + VGAP); });
          const lane = el('div', { className: 'glane' }, el('div', { className: 'glane-head', textContent: LABELS[col[0].col] || '' }));
          Object.assign(lane.style, { left: (x - 10) + 'px', top: '6px', width: (W + 20) + 'px', height: (height - 12) + 'px' });
          wrap.append(lane);
        });

        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('width', String(width));
        svg.setAttribute('height', String(height));
        svg.setAttribute('class', 'edges');
        edges.forEach((e) => {
          const a = nodes.get(e.from), b = nodes.get(e.to);
          const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mx = (x1 + x2) / 2;
          const p = document.createElementNS(svgNS, 'path');
          p.setAttribute('class', 'edge ' + e.kind);
          if (Math.abs(y2 - y1) < 2) p.setAttribute('d', 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2);
          else {
            const dir = y2 > y1 ? 1 : -1, r = Math.min(8, Math.abs(y2 - y1) / 2);
            p.setAttribute('d', 'M' + x1 + ',' + y1 + ' L' + (mx - r) + ',' + y1 + ' Q' + mx + ',' + y1 + ' ' + mx + ',' + (y1 + dir * r) + ' L' + mx + ',' + (y2 - dir * r) + ' Q' + mx + ',' + y2 + ' ' + (mx + r) + ',' + y2 + ' L' + x2 + ',' + y2);
          }
          svg.append(p);
          if (e.kind) {
            const pill = el('span', { className: 'gpill ' + e.kind, textContent: e.kind });
            Object.assign(pill.style, { left: mx + 'px', top: ((y1 + y2) / 2) + 'px' });
            wrap.append(pill);
          }
        });
        wrap.append(svg);

        for (const n of nodes.values()) {
          const card = el('div', {
            className: 'gnode ' + n.kind + (n.static ? ' static-node' : '') + (n.key === activeKey ? ' active' : ''),
          },
            el('div', { className: 'k', textContent: n.static ? 'Static' : (LABELS[n.col] || '') }),
            el('div', { className: 'l', textContent: n.label }),
            el('div', { className: 's', textContent: n.sub || '' }),
          );
          Object.assign(card.style, { left: n.x + 'px', top: n.y + 'px', width: W + 'px', height: H + 'px' });
          if (n.table || n.code) {
            card.setAttribute('role', 'button');
            card.tabIndex = 0;
            card.onclick = () => { activeKey = n.key; renderFlow(); n.table ? loadTable(n.table) : loadCode(n.code); };
          }
          wrap.append(card);
        }

        const scaler = el('div', { className: 'graph-scaler' }, wrap);
        const scrollEl = el('div', { className: 'graph-scroll' + (showDots ? ' dotted' : '') }, scaler);
        const zoomLabel = el('span', { className: 'muted zoom-label', textContent: Math.round(zoom * 100) + '%' });
        const apply = () => {
          wrap.style.transform = 'scale(' + zoom + ')';
          scaler.style.width = (width * zoom) + 'px';
          scaler.style.height = (height * zoom) + 'px';
          zoomLabel.textContent = Math.round(zoom * 100) + '%';
        };
        const dotsBtn = el('button', {
          textContent: showDots ? 'Dots' : 'Plain', className: showDots ? 'active' : '',
          onclick: () => { showDots = !showDots; scrollEl.classList.toggle('dotted', showDots); dotsBtn.textContent = showDots ? 'Dots' : 'Plain'; dotsBtn.classList.toggle('active', showDots); },
        });
        const controls = el('div', { className: 'zoom' },
          dotsBtn,
          el('button', { textContent: '−', onclick: () => { zoom = Math.max(0.4, Math.round((zoom - 0.1) * 10) / 10); apply(); } }),
          zoomLabel,
          el('button', { textContent: '+', onclick: () => { zoom = Math.min(1.5, Math.round((zoom + 0.1) * 10) / 10); apply(); } }),
          el('button', { textContent: '100%', onclick: () => { zoom = 1; apply(); } }),
        );
        apply();
        return [controls, scrollEl];
      }

      function renderFlow() {
        const entry = state.chain[index];
        const reqs = (state.requests || []).filter(reqMatches);
        const calls = (possible || []).filter(possibleMatches);
        const body = mode === 'graph' ? renderGraphFlow(entry, reqs, calls) : renderListFlow(reqs, calls);
        flowBox.replaceChildren(renderFlowHeader(), ...body);
      }

      async function renderCode(src) {
        shown = src;
        panel.classList.remove('table-mode');
        titleName.textContent = src.name || src.file.split('/').pop();
        titleFile.textContent = src.file + ':' + src.highlightLine;
        const highlighter = window.opener && window.opener.__feelHighlight;
        if (typeof highlighter === 'function') {
          try {
            codeBox.innerHTML = await highlighter(src, theme);
            const hl = codeBox.querySelector('.line.hl');
            if (hl) codeBox.scrollTop = hl.offsetTop - codeBox.clientHeight / 3;
            return;
          } catch {}
        }
        const pre = el('pre');
        (src.code || '').split('\\n').forEach((text, idx) => {
          const n = idx + 1;
          const cls = 'line' + (n === src.highlightLine ? ' hl' : n >= src.startLine && n <= src.endLine ? ' in' : '');
          const line = el('span', { className: cls, textContent: text || ' ' });
          line.setAttribute('data-line', String(n));
          pre.append(line, '\\n');
        });
        codeBox.replaceChildren(pre);
      }

      async function loadCode(params) {
        codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: 'Loading…' }));
        try {
          const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
          const res = await fetch(agentUrl('source?' + q));
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || res.statusText);
          await renderCode(data);
        } catch (err) {
          codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: "Couldn't load source: " + err.message }));
        }
      }

      function renderTable(t) {
        const view = el('div', { className: 'table-view' });
        view.append(el('h4', { textContent: 'STRUCTURE' }));
        const fkByCol = new Map((t.references || []).map((f) => [f.from_column, f]));
        const grid = el('table', { className: 'cols' });
        grid.append(el('tr', {}, ...['Column', 'Type', 'Null', 'Default', 'Key'].map((h) => el('th', { textContent: h }))));
        for (const c of t.columns || []) {
          const key = el('td');
          if ((t.primaryKey || []).includes(c.name)) key.append(el('span', { className: 'pk', textContent: 'PK' }));
          const fk = fkByCol.get(c.name);
          if (fk) key.append(el('button', { className: 'db read', textContent: '→ ' + fk.to_table + '.' + fk.to_column, onclick: () => loadTable(fk.to_table) }));
          grid.append(el('tr', {},
            el('td', { className: 'mono', textContent: c.name }),
            el('td', { className: 'muted', textContent: c.type }),
            el('td', { className: 'muted', textContent: c.nullable ? 'yes' : '' }),
            el('td', { className: 'mono muted', textContent: c.default == null ? '' : String(c.default) }),
            key,
          ));
        }
        view.append(grid);
        if (Array.isArray(t.indexes)) {
          view.append(el('h4', { textContent: 'INDEXES' }));
          const idxBox = el('div', { className: 'relations' });
          if (!t.indexes.length) idxBox.append(el('div', { className: 'muted', textContent: 'No indexes.' }));
          for (const idx of t.indexes) {
            const row = el('div', {});
            if (idx.primary) row.append(el('span', { className: 'pk', textContent: 'PK' }));
            else if (idx.unique) row.append(el('span', { className: 'pk', textContent: 'UNIQUE' }));
            row.append(el('span', { className: 'mono', textContent: idx.name }), el('span', { className: 'muted', textContent: ' (' + idx.columns.join(', ') + ')' }));
            idxBox.append(row);
          }
          view.append(idxBox);
        }
        return view;
      }

      async function loadTable(name) {
        shown = { table: name };
        panel.classList.add('table-mode');
        titleName.textContent = name;
        titleFile.textContent = 'table · loading…';
        codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: 'Loading…' }));
        try {
          const res = await fetch(agentUrl('db/table?name=' + encodeURIComponent(name)));
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || res.statusText);
          titleFile.textContent = 'table · ' + data.rowCount + ' rows · ' + data.columns.length + ' columns';
          codeBox.replaceChildren(renderTable(data));
        } catch (err) {
          codeBox.replaceChildren(el('div', { className: 'status-msg', textContent: "Couldn't load table: " + err.message }));
        }
      }

      async function selectEntry(i) {
        index = i;
        renderNav();
        const entry = state.chain[i];
        try {
          const q = new URLSearchParams({ file: entry.file, component: entry.component }).toString();
          const res = await fetch(agentUrl('possible?' + q));
          if (res.ok) possible = (await res.json()).calls || [];
        } catch {}
        renderFlow();
        loadCode({ file: entry.file, line: entry.line });
      }

      renderNav();
      renderFlow();
      if (shown?.table) loadTable(shown.table);
      else if (shown?.code) renderCode(shown);
      else if (state.chain[index]) loadCode({ file: state.chain[index].file, line: state.chain[index].line });
      if (!possible.length && state.chain[index]) {
        const entry = state.chain[index];
        const q = new URLSearchParams({ file: entry.file, component: entry.component }).toString();
        fetch(agentUrl('possible?' + q))
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (Array.isArray(data?.calls) && data.calls.length) {
              possible = data.calls;
              renderFlow();
            }
          })
          .catch(() => {});
      }
    })();
  </script>
</body>
</html>`;
}

export function openInNewTab({ styleText, state }) {
  // Must run synchronously inside the user's click handler so browsers allow the new tab.
  const tab = window.open('about:blank', '_blank');
  if (!tab) return false;
  tab.__feelState = state;
  tab.document.open();
  tab.document.write(buildPopoutHtml({ styleText, title: state.chain[state.activeIndex]?.component ?? 'Inspector' }));
  tab.document.close();
  return true;
}
