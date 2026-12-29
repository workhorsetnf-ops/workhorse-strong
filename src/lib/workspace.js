// Helpers for the coach's client workspace (Update 195). Pure, so they test easily.
import { addDays } from './dashboard'
import { weekdayNumber } from './weeks'

// Superset / circuit bars in the calendar rotate through these
export const GROUP_COLORS = ['var(--pink)', 'var(--blue)', 'var(--purple)', 'var(--teal)', 'var(--gold)']

// 'YYYY-MM' -> weeks (Monday first) covering the whole month: [[ymd x7], ...]
export function monthGrid(ym) {
  const first = `${ym}-01`
  const start = addDays(first, -(weekdayNumber(first) - 1))
  const [y, m] = ym.split('-').map(Number)
  const last = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
  const end = addDays(last, 7 - weekdayNumber(last))
  const weeks = []
  for (let d = start; d <= end; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)))
  return weeks
}

// done = something logged; missed = a past day with nothing; today; planned
export function sessionState(d, today, logged) {
  if (logged) return 'done'
  if (d < today) return 'missed'
  return d === today ? 'today' : 'planned'
}

// Workouts done on a different day than planned (Update 241). Within one
// Monday-Sunday week, a session logged on a date it wasn't scheduled for is
// matched to the earliest day it was scheduled and not done.
//   week: 7 dates; sessionsOn: ymd -> sessions; loggedEx: Set of 'exerciseId|ymd';
//   exByDay: session id -> its exercises
// -> { doneOn: { 'sessionId|planned date': date done },
//      extra: { date done: [{ s, planned }] } }   planned null = done again, nothing to match
export function doneAnotherDay(week, sessionsOn, loggedEx, exByDay) {
  const doneOn = {}, extra = {}
  const plan = week.flatMap(d => sessionsOn(d).filter(s => (s.track || 'exercise') !== 'lifestyle').map(s => ({ s, d })))
  const wasLogged = (id, d) => (exByDay[id] || []).some(x => loggedEx.has(`${x.id}|${d}`))
  const ids = [...new Set(plan.map(p => p.s.id))]
  for (const d of week) for (const id of ids) {
    if (!wasLogged(id, d) || plan.some(p => p.s.id === id && p.d === d)) continue
    const mine = plan.filter(p => p.s.id === id)
    const open = mine.find(p => !wasLogged(id, p.d) && !doneOn[`${id}|${p.d}`])
    if (open) doneOn[`${id}|${open.d}`] = d
    ;(extra[d] ||= []).push({ s: (open || mine[0]).s, planned: open ? open.d : null })
  }
  return { doneOn, extra }
}

// The CoachRx goal list, plus anything custom the coach typed
export const GOAL_OPTIONS = [
  'Build muscle', 'Lose body fat', 'Get stronger', 'Improve conditioning / cardio',
  'Look TV / camera ready', 'Make weight for a show or event', 'Stay healthy on the road',
  'Recover from or work around an injury', 'Build better habits', 'More energy',
]
export function toggleGoal(list, goal) {
  const has = (list || []).includes(goal)
  return has ? list.filter(g => g !== goal) : [...(list || []), goal]
}

// ---------- consultations ----------
// Template: "-" lines are questions, ">" lines are reminders only the coach
// sees, anything else is a heading.
export const EXTRA_Q = 'Anything else?'
export function parseTemplate(body) {
  const out = []
  const section = h => { const s = { h, items: [] }; out.push(s); return s }
  for (const raw of String(body || '').split('\n')) {
    const l = raw.trim()
    if (!l) continue
    if (l.startsWith('>')) { const it = out[out.length - 1]?.items.slice(-1)[0]; if (it) it.cue = [it.cue, l.slice(1).trim()].filter(Boolean).join(' ') }
    else if (l.startsWith('-')) (out[out.length - 1] || section('')).items.push({ q: l.slice(1).trim() })
    else section(l)
  }
  return out.some(s => s.items.length) ? [...out, { h: 'Other notes', items: [{ q: EXTRA_Q }] }] : []
}

// { question: answer } -> the notes that get saved. Unanswered questions and empty sections are left out.
export function composeNotes(sections, answers) {
  return sections.map(s => {
    const qs = s.items.filter(i => String(answers[i.q] || '').trim())
    return qs.length ? [s.h, qs.map(i => `- ${i.q}\n${answers[i.q].trim()}`).join('\n\n')].filter(Boolean).join('\n') : ''
  }).filter(Boolean).join('\n\n')
}

// Saved notes -> { question: answer }, or null when they weren't written on this
// version of the template (then they're edited as plain text, so nothing is lost).
export function readNotes(sections, notes) {
  const qs = new Set(sections.flatMap(s => s.items.map(i => i.q))), heads = new Set(sections.map(s => s.h))
  const lines = String(notes || '').split('\n')
  const out = {}
  let q = null
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim()
    const asked = l.startsWith('-') ? l.slice(1).trim() : null
    if (asked && qs.has(asked)) { if (asked in out) return null; q = asked; out[q] = ''; continue }
    if (asked?.endsWith('?')) return null
    const next = lines.slice(i + 1).find(x => x.trim())?.trim() || ''
    if (heads.has(l) && !(lines[i - 1] || '').trim() && next.startsWith('-') && qs.has(next.slice(1).trim())) continue
    if (q === null) { if (l) return null; continue }
    out[q] += lines[i] + '\n'
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim()
  return out
}
