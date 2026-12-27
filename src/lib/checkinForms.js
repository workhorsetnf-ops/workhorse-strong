// Check-in form questions (Update 233): 1-5 ratings, and the ready-made
// CoachRX template. A 1-5 rating is a 'scale' question with options { max: 5 },
// so it needs no database change; answers carry the max so "4" reads as 4/5.
export const scaleMax = q => (q?.qtype === 'scale' && Number(q.options?.max) === 5 ? 5 : 10)

// form builder: one dropdown value <-> what's stored
export const typeOf = q => (scaleMax(q) === 5 && q.qtype === 'scale' ? 'scale5' : q.qtype)
export const storedType = (type, options) => (type === 'scale5' ? { qtype: 'scale', options: { max: 5 } } : { qtype: type, options })

// "4/5" for a 1-5 answer, the plain answer otherwise
export const answerText = r => (r?.max ? `${r.value}/${r.max}` : String(r?.value ?? ''))

// The form already asks for notes, so the general notes box isn't shown too.
export const asksForNotes = questions => (questions || []).some(q => q.qtype === 'text' && /\bnotes\b/i.test(q.label || ''))

export const COACHRX_NAME = 'CoachRX template'
export const COACHRX_QUESTIONS = [
  ['scale5', 'Sleep Quality This Week'],
  ['scale5', 'Training Quality This Week'],
  ['scale5', 'Nutrition Quality This Week'],
  ['scale5', 'Energy This Week'],
  ['text', 'What were some wins this week? What were some losses this week?'],
  ['text', 'Do you feel like you are moving toward your goals? If not, why?'],
  ['text', 'Any additional notes/thoughts?'],
]

// Creates the form with its questions. Never the default, assigned to nobody.
export async function addCoachRxForm(sb) {
  const { data: form, error } = await sb.from('checkin_forms').insert({ name: COACHRX_NAME }).select().single()
  if (error) return { error }
  const { error: e2 } = await sb.from('checkin_form_questions').insert(COACHRX_QUESTIONS.map(([type, label], position) => ({ form_id: form.id, position, label, ...storedType(type, []) })))
  if (e2) { await sb.from('checkin_forms').delete().eq('id', form.id); return { error: e2 } }
  return { form }
}
