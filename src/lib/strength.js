// Is gym performance holding? (Update 243) Used by the weekly review drafts:
// undereating on a cut is fine until strength slides 2-3 weeks in a row.
import { isMainLift } from './checkpoints.js'
import { nameKey, e1rm } from './prs.js'
import { logDate } from './weeks.js'
import { addDays } from './dashboard.js'

export const STRENGTH_WEEKS = 4       // weeks judged, plus one before to compare against
const DROP = 0.98, RISE = 1.01        // under 2% down is noise
const MIN_LIFTS = 2                   // one off lift doesn't make a bad week

// logs: workout_logs rows; monday: the reviewed week's Monday.
// Each main lift's best set (estimated max) against the last week it was done.
// -> { weeks: [{ week_of, up, down, same, verdict }] oldest first, downInARow } or null
export function strengthTrend(logs, monday) {
  const starts = Array.from({ length: STRENGTH_WEEKS + 1 }, (_, i) => addDays(monday, -7 * (STRENGTH_WEEKS - i)))
  const best = starts.map(() => ({}))
  for (const l of logs || []) {
    const d = logDate(l)
    if (!d || !isMainLift(l.exercise_name)) continue
    const i = starts.findIndex(s => d >= s && d < addDays(s, 7))
    const raw = e1rm(l.weight, l.reps)
    if (i < 0 || !raw) continue
    const cur = best[i][nameKey(l.exercise_name)] ||= { raw: 0, rir: 0 }
    cur.raw = Math.max(cur.raw, raw)
    // reps left in the tank count, so an easier planned week isn't read as weaker
    if (l.rir !== null && l.rir !== undefined && l.rir !== '') cur.rir = Math.max(cur.rir, e1rm(l.weight, Number(l.reps) + Number(l.rir)) || 0)
  }
  const weeks = starts.slice(1).map((week_of, k) => {
    const i = k + 1, n = { up: 0, down: 0, same: 0 }
    for (const [key, now] of Object.entries(best[i])) {
      let was = null
      for (let j = i - 1; j >= 0 && !was; j--) was = best[j][key] || null
      if (!was) continue
      const r = now.rir && was.rir ? now.rir / was.rir : now.raw / was.raw
      n[r < DROP ? 'down' : r > RISE ? 'up' : 'same']++
    }
    const total = n.up + n.down + n.same
    return { week_of, ...n, verdict: total < MIN_LIFTS ? 'not enough data' : n.down > total / 2 ? 'down' : 'holding' }
  })
  if (weeks.every(w => w.verdict === 'not enough data')) return null
  let downInARow = 0
  for (let i = weeks.length - 1; i >= 0 && weeks[i].verdict === 'down'; i--) downInARow++
  return { weeks, downInARow }
}
