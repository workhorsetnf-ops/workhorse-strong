// The morning part of Update 229, run by push-reminders: every group program
// (Uprising, both tracks, 3 and 4 day) gets its next 6-week cycle before the
// furthest-along member needs it, and the coach is told so he can edit it first.
import { cyclesDue, addNextCycle } from '../src/lib/groupCycles.js'

const rows = ({ data, error }) => { if (error) throw new Error(error.message); return data || [] }

export async function runGroupCycles(sb, today, { notify = async () => {} } = {}) {
  const tracks = rows(await sb.from('tracks').select('*').eq('group_offer', true))
  const ids = [...new Set(tracks.flatMap(t => [t.program_id, t.program_3day_id]).filter(Boolean))]
  if (!ids.length) return { built: [], failed: [] }
  const [programs, blocks, assignments, members] = (await Promise.all([
    sb.from('programs').select('*').in('id', ids),
    sb.from('program_blocks').select('*').in('program_id', ids),
    sb.from('program_assignments').select('*').in('program_id', ids),
    sb.from('profiles').select('id, plan, status, group_status').eq('plan', 'group'),
  ])).map(rows)

  const built = [], failed = []
  for (const d of cyclesDue({ tracks, programs, blocks, assignments, members }, today)) {
    try {
      const r = await addNextCycle(sb, d.program)
      built.push({ program: d.program.name, cycle: r.cycle, daysLeft: d.daysLeft })
    } catch (e) { failed.push({ program: d.program.name, daysLeft: d.daysLeft, error: e.message }) }
  }
  const when = d => (d < 0 ? 'Members are on it now.' : `First member starts it in ${d + 1} day${d === 0 ? '' : 's'}.`)
  try {
    for (const b of built) await notify({ title: `🏗️ ${b.program}: next 6 weeks added`, body: `Cycle ${b.cycle} is a copy of the last one. ${when(b.daysLeft)} Want new exercises? Edit it in Programs.`, url: '/coach/programs', tag: `group-cycle-${b.program}` })
    for (const f of failed) await notify({ title: `⚠️ ${f.program} needs its next 6 weeks`, body: `It couldn't be added automatically: ${f.error}. Add the next block in Programs.`, url: '/coach/programs', tag: `group-cycle-${f.program}` })
  } catch { /* the push is a bonus, the program is already built */ }
  return { built, failed }
}
