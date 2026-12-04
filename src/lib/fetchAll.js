// Supabase (PostgREST) caps every response at 1,000 rows, whatever .limit()
// says. Set-level workout logs across the whole roster blow past that in a
// couple of weeks, and the rows past 1,000 silently vanish — which made real
// workouts look missed (Update 207). This pages through until it has them all.
// build: () => a fresh query WITH an .order() so pages don't overlap.
export async function fetchAll(build, pageSize = 1000) {
  const out = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1)
    if (error) return { data: out.length ? out : null, error }
    if (!data?.length) break
    out.push(...data)
    if (data.length < pageSize) break
  }
  return { data: out, error: null }
}
