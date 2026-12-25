// in-memory supabase-js stand-in for server tests
export function makeSb(tables = {}) {
  const db = tables
  const q = (table) => {
    const filters = []; let mode = 'select', payload = null, opts = {}, single = false, limitN = null, rangeAt = null
    const rows = () => (db[table] ||= [])
    const match = r => filters.every(f => f(r))
    const run = () => {
      if (mode === 'update') { const hit = rows().filter(match); hit.forEach(r => Object.assign(r, payload)); return { data: hit, error: null } }
      if (mode === 'delete') { const keep = rows().filter(r => !match(r)); const n = rows().length - keep.length; db[table] = keep; return { data: n, error: null } }
      if (mode === 'upsert') {
        const keys = (opts.onConflict || 'id').split(',')
        const written = []
        for (const p of [].concat(payload)) {
          const ex = rows().find(r => keys.every(k => r[k] === p[k]))
          if (ex) { if (!opts.ignoreDuplicates) { Object.assign(ex, p); written.push(ex) } } else { const n = { id: p.id || `id${Math.random().toString(36).slice(2, 8)}`, ...p }; rows().push(n); written.push(n) }
        }
        // like supabase-js with .select(): the rows actually written (none for skipped duplicates)
        return { data: written, error: null }
      }
      if (mode === 'insert') { const w = []; for (const p of [].concat(payload)) { const n = { id: p.id || `id${Math.random().toString(36).slice(2, 8)}`, ...p }; rows().push(n); w.push(n) } return { data: single ? w[0] : Array.isArray(payload) ? w : w[0], error: null } }
      let out = rows().filter(match); if (limitN) out = out.slice(0, limitN)
      if (rangeAt) out = out.slice(rangeAt[0], Math.min(rangeAt[1] + 1, rangeAt[0] + 1000))
      else out = out.slice(0, 1000)   // PostgREST: 1,000 rows max per response, whatever .limit() says
      return { data: single ? (out[0] || null) : out, count: rows().filter(match).length, error: null }
    }
    const api = {
      select() { return api }, or() { return api }, order() { return api }, limit(n) { limitN = n; return api }, range(a, b) { rangeAt = [a, b]; return api },
      eq(c, v) { filters.push(r => r[c] === v); return api }, neq(c, v) { filters.push(r => r[c] !== v); return api },
      gte(c, v) { filters.push(r => r[c] != null && r[c] >= v); return api }, lte(c, v) { filters.push(r => r[c] != null && r[c] <= v); return api },
      lt(c, v) { filters.push(r => r[c] != null && r[c] < v); return api },
      in(c, vs) { filters.push(r => vs.includes(r[c])); return api }, not(c, op, v) { if (op === 'is') filters.push(r => (r[c] ?? null) !== v); return api }, is(c, v) { filters.push(r => (r[c] ?? null) === v); return api },
      update(p) { mode = 'update'; payload = p; return api }, delete() { mode = 'delete'; return api },
      upsert(p, o = {}) { mode = 'upsert'; payload = p; opts = o; return api }, insert(p) { mode = 'insert'; payload = p; return api },
      maybeSingle() { single = true; return Promise.resolve(run()) }, single() { single = true; return Promise.resolve(run()) },
      then(a, b) { return Promise.resolve(run()).then(a, b) },
    }
    return api
  }
  return { from: q, db }
}
export const res = () => { const r = { code: 200 }; r.status = c => (r.code = c, r); r.json = b => (r.body = b, r); return r }
