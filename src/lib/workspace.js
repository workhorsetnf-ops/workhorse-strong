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

// A consultation template body -> "Question\n\n" blocks ready to answer under.
// Lines starting with "-" are questions; everything else is a heading.
export function templateToNotes(body) {
  return String(body || '').split('\n').map(l => (l.trim().startsWith('-') ? `${l.trimEnd()}\n` : l)).join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n'
}
