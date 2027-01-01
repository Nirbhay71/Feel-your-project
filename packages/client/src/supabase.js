const OPERATIONS = {
  GET: 'select',
  HEAD: 'select',
  POST: 'insert',
  PATCH: 'update',
  DELETE: 'delete',
};

// PostgREST exposes tables at https://<project>.supabase.co/rest/v1/<table>.
export function parseSupabaseRequest(url, method) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!/^[^.]+\.supabase\.co$/i.test(parsed.hostname)) return null;
  const match = parsed.pathname.match(/^\/rest\/v1\/([^/]+)$/);
  const operation = OPERATIONS[String(method).toUpperCase()];
  if (!match || !operation) return null;

  // URL accepts malformed percent escapes; decoding them must never stop
  // the fetch/XHR wrapper from sending the app's request.
  let table;
  try {
    table = decodeURIComponent(match[1]);
  } catch {
    return null;
  }

  const params = [...parsed.searchParams.entries()];
  const columns = parsed.searchParams.get('select')?.split(',').filter(Boolean) ?? [];
  const modifiers = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
  const filters = params.filter(([name]) => !modifiers.has(name)).map(([name, value]) => ({ name, value }));

  return {
    table,
    columns,
    filters,
    operation,
  };
}
