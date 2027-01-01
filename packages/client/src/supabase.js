const OPERATIONS = {
  GET: 'select',
  HEAD: 'select',
  POST: 'insert',
  PATCH: 'update',
  DELETE: 'delete',
};

const RPC_METHODS = new Set(['GET', 'HEAD', 'POST']);
const LOCAL_SUPABASE = /^(?:localhost|127\.0\.0\.1|\[::1\]):54321$/i;

function isSupabaseHost(parsed, customHosts) {
  if (/^[^.]+\.supabase\.co$/i.test(parsed.hostname)) return true;
  if (LOCAL_SUPABASE.test(parsed.host)) return true;
  const hosts = customHosts ?? globalThis.__FEEL_SUPABASE_HOSTS__ ?? [];
  const hostname = parsed.hostname.toLowerCase();
  const host = parsed.host.toLowerCase();
  return hosts.some((h) => {
    const target = String(h).toLowerCase();
    return target === host || target === hostname;
  });
}

// PostgREST exposes tables at /rest/v1/<table> and functions at /rest/v1/rpc/<fn>.
export function parseSupabaseRequest(url, method, { hosts } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!isSupabaseHost(parsed, hosts)) return null;
  const upperMethod = String(method).toUpperCase();

  const decodeName = (raw) => {
    // URL accepts malformed percent escapes; decoding them must never stop
    // the fetch/XHR wrapper from sending the app's request.
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  };

  const rpcMatch = parsed.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
  if (rpcMatch) {
    if (!RPC_METHODS.has(upperMethod)) return null;
    const fn = decodeName(rpcMatch[1]);
    if (!fn) return null;
    const params = [...parsed.searchParams.entries()];
    return { rpc: fn, columns: [], filters: params.map(([name, value]) => ({ name, value })), operation: 'rpc' };
  }

  const match = parsed.pathname.match(/^\/rest\/v1\/([^/]+)$/);
  const operation = OPERATIONS[upperMethod];
  if (!match || !operation) return null;

  const table = decodeName(match[1]);
  if (!table) return null;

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
