// Client check-in edits (Update 199). Pure helpers.
import { scaleMax } from './checkinForms.js'

// A client can fix their check-in until the coach replies (or marks it done).
export const clientCanEdit = c => !!c && !String(c.coach_feedback || '').trim() && (c.status || 'pending') !== 'done'

// Questions left empty on the form. 1-10 sliders always have a value; 1-5 ratings are tapped, so they can be blank.
// answers: { [questionId]: value }; body questions hold { weight, waist }.
export function blankQuestions(questions, answers) {
  return (questions || []).filter(q => {
    if (q.qtype === 'scale' && scaleMax(q) === 10) return false
    const v = answers?.[q.id]
    if (q.qtype === 'body_prev' || q.qtype === 'body_now') return !String(v?.weight ?? '').trim() && !String(v?.waist ?? '').trim()
    return !String(v ?? '').trim()
  })
}
