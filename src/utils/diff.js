// Field-level diff for the audit log (SPEC.md §12): [{ path, old, new }] on dotted paths.
const IGNORED_KEYS = new Set(['createdAt', 'updatedAt', '__v']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** Flattens an object into { 'lines.0.qty': '10', 'totals.total': '1566.83', ... }. */
function flatten(value, prefix = '', out = {}, inArray = false) {
  if (Array.isArray(value)) {
    if (value.length === 0 && prefix) out[prefix] = [];
    value.forEach((v, i) => flatten(v, prefix ? `${prefix}.${i}` : String(i), out, true));
  } else if (isPlainObject(value)) {
    for (const [key, v] of Object.entries(value)) {
      if (IGNORED_KEYS.has(key)) continue;
      if (inArray && key === '_id') continue; // sub-document ids carry no meaning
      flatten(v, prefix ? `${prefix}.${key}` : key, out, false);
    }
  } else if (prefix) {
    out[prefix] = value instanceof Date ? value.toISOString() : (value ?? null);
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function diff(before, after) {
  const a = before ? flatten(before) : {};
  const b = after ? flatten(after) : {};
  const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return paths
    .filter((p) => !same(a[p] ?? null, b[p] ?? null))
    .map((p) => ({ path: p, old: a[p] ?? null, new: b[p] ?? null }));
}
