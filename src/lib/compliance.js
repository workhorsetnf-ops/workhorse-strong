// Where a client's compliance starts counting (Update 194).
//
// Some clients were added to the app before they actually used it, so every
// window (7/14/30 days, weekly scorecard) counted weeks of "missed" sessions
// that were never really theirs. profiles.compliance_start is the first day
// that counts; anything earlier is ignored, not scored as a miss. Set for
// everyone to 2026-12-01 by the migration, editable per client in Clients > Edit.
// Falls back to the later of start_date / the day they were added.
import { localDateStr } from './weeks'

const ymd = v => (v ? String(v).slice(0, 10) : null)

export function complianceStart(c) {
  if (!c) return null
  if (c.compliance_start) return ymd(c.compliance_start)
  const added = c.created_at ? localDateStr(new Date(c.created_at)) : null
  const start = ymd(c.start_date)
  return [added, start].filter(Boolean).sort().pop() || null
}

// Of the `days` dates ending today, how many are on/after the start.
export function countedDays(dates, start) {
  return start ? dates.filter(d => d >= start).length : dates.length
}

// % over the window, counting only days on/after the start. null = nothing to
// count yet (shown as "–"). hits: Set of ymd dates.
export function pctSince(hits, dates, start) {
  const live = start ? dates.filter(d => d >= start) : dates
  if (!live.length) return null
  return Math.round((live.filter(d => hits.has(d)).length / live.length) * 100)
}
