// Case-insensitive search helper for filtering runtime requests and static possible calls.

function normalize(query) {
  return String(query ?? '').trim().toLowerCase();
}

function haystackForRequest(req) {
  const parts = [req.method, req.url];
  for (const f of req.frames ?? []) parts.push(f.fn, f.file, f.lib);
  if (req.supabase) parts.push('supabase', req.supabase.operation, req.supabase.table, req.supabase.rpc);
  if (req.backend) {
    parts.push(req.backend.method, req.backend.path);
    for (const h of req.backend.handlers ?? []) parts.push(h.name, h.file);
    for (const q of req.backend.queries ?? []) {
      parts.push(q.sql, q.file);
      for (const t of q.tables ?? []) parts.push(t.name);
    }
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

function haystackForPossible(call) {
  const parts = [call.method, call.url];
  for (const n of call.chain ?? []) parts.push(n.fn, n.file);
  if (call.route) {
    parts.push(call.route.method, call.route.path, call.route.handler?.name, call.route.handler?.file);
    for (const q of call.route.queries ?? []) {
      parts.push(q.sql, q.file);
      for (const t of q.tables ?? []) parts.push(t.name);
    }
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

export function matchesRequest(req, query) {
  const q = normalize(query);
  return !q || haystackForRequest(req).includes(q);
}

export function matchesPossible(call, query) {
  const q = normalize(query);
  return !q || haystackForPossible(call).includes(q);
}
