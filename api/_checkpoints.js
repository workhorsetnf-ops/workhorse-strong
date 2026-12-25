// The morning part of phase checkpoints (Update 220), run by push-reminders.
// Does nothing until the coach has started the roadmap for someone.
//   - a new 1:1 client starts The Lock-Up on the next Monday
//   - someone on pause gets today written down as a day that doesn't count
//   - when a client's 6 weeks (or extra 2) are up, a task lands on the coach's list
import { addDays } from '../src/lib/dashboard.js'
import { nextMonday, offDay, onRoadmap, phaseOf, windowOf } from '../src/lib/checkpoints.js'

export async function runCheckpoints(sb, today) {
  const out = { started: 0, paused: 0, tasks: 0 }
  const { data: rows, error } = await sb.from('client_checkpoints').select('*').limit(1000)
  if (error || !rows?.length) return out
  const [{ data: people }, { data: assigns }] = await Promise.all([
    sb.from('profiles').select('*').eq('role', 'client'), sb.from('program_assignments').select('*'),
  ])
  for (const c of (people || []).filter(onRoadmap)) {
    const mine = rows.filter(r => r.client_id === c.id), row = mine.find(r => r.status === 'active')
    if (!mine.length && c.status !== 'paused') {
      const from = c.start_date && String(c.start_date) > today ? String(c.start_date).slice(0, 10) : today
      const { error: e } = await sb.from('client_checkpoints').upsert({ client_id: c.id, phase: 1, started_on: nextMonday(from) }, { onConflict: 'client_id,phase', ignoreDuplicates: true })
      if (!e) out.started++
    }
    if (!row) continue
    if (c.status === 'paused') {
      // the whole pause, not just today, in case a morning run was missed
      const since = [String(c.status_changed_at || today).slice(0, 10), row.started_on].sort()[1]
      const days = new Set((row.off_days || []).map(d => String(d).slice(0, 10)))
      for (let d = since, i = 0; d <= today && i < 400; d = addDays(d, 1), i++) days.add(d)
      if (days.size > (row.off_days || []).length) { await sb.from('client_checkpoints').update({ off_days: [...days].sort() }).eq('id', row.id); out.paused++ }
      continue
    }
    const win = windowOf(row, offDay(row, c, (assigns || []).find(a => a.client_id === c.id)), today)
    if (win.over && String(row.task_for || '').slice(0, 10) !== win.end) {
      const { error: e } = await sb.from('coach_tasks').insert({ title: `Checkpoint: ${c.full_name || 'client'} finished ${win.retry ? 'the extra 2 weeks of ' : ''}${phaseOf(row.phase).name}. Review it under Clients > Phase checkpoints`, due_date: today })
      if (!e) { await sb.from('client_checkpoints').update({ task_for: win.end }).eq('id', row.id); out.tasks++ }
    }
  }
  return out
}
