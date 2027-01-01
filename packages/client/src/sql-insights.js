// Lightweight SQL pattern analysis for spotting repeated / N+1 queries inside a single request.

const MIN_REPEATS = 3;

export function normalizeSql(sql) {
  return String(sql ?? '')
    .replace(/'(?:[^'\\]|\\.|'')*'/g, '?')
    .replace(/(?<![\w$@])[$@:][A-Za-z_]\w*/g, '?')
    .replace(/\$\d+/g, '?')
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function duplicateQueryCounts(queries = []) {
  const counts = new Map();
  for (const q of queries) {
    if (!q?.sql) continue;
    const key = normalizeSql(q.sql);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of counts) {
    if (count < MIN_REPEATS) counts.delete(key);
  }
  return counts;
}
