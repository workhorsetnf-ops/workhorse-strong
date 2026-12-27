// @vitest-environment jsdom
// Update 233: 1-5 ratings and the CoachRX template, from the Forms page to the
// client's check-in to the Dashboard card.
import { test, expect, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { checkinCard } from '../src/lib/coachRoster'
import { answerText, COACHRX_NAME, typeOf } from '../src/lib/checkinForms'
import { editorRows, toResponses } from '../src/pages/CheckinEditor'
import { blankQuestions } from '../src/lib/checkinEdit'
let sb
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: async () => ({ data: [], error: null }), storage: { from: () => ({}) } } }))
const auth = { profile: { id: 'c1', role: 'client', full_name: 'Izzy Quinn' } }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
import CoachForms from '../src/pages/coach/CoachForms'
import ClientCheckin from '../src/pages/client/ClientCheckin'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const asked = []; window.confirm = m => { asked.push(m); return true }; window.alert = m => { throw new Error(m) }
const mount = async node => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter>{node}</MemoryRouter>) })
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  return el
}
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === t)
const click = async b => act(async () => { b.click(); await new Promise(r => setTimeout(r, 60)) })

test('save the template, client answers it, coach card shows 4/5 bars', async () => {
  sb = makeSb({ profiles: [{ id: 'c1', role: 'client', full_name: 'Izzy Quinn' }], checkin_forms: [{ id: 'def', name: 'Weekly Check-in', is_default: true }], checkin_form_questions: [], checkin_form_assignments: [], checkins: [], daily_logs: [], workout_logs: [] })
  let el = await mount(<CoachForms />)
  await click(btn(el, 'Save to my forms'))
  const form = sb.db.checkin_forms.find(f => f.name === COACHRX_NAME)
  expect(form.is_default).toBeFalsy(); expect(sb.db.checkin_forms.find(f => f.id === 'def').is_default).toBe(true)
  const qs = sb.db.checkin_form_questions
  expect(qs).toHaveLength(7); expect(qs[0]).toMatchObject({ qtype: 'scale', options: { max: 5 }, label: 'Sleep Quality This Week' })
  expect(el.textContent).toContain('Rating 1–5'); expect(btn(el, 'Save to my forms')).toBeUndefined()

  sb.db.checkin_form_assignments.push({ client_id: 'c1', form_id: form.id, checkin_forms: form })
  document.body.innerHTML = ''; el = await mount(<ClientCheckin />)
  const rate = (label, n) => click([...el.querySelector(`[aria-label="${label}"]`).querySelectorAll('button')][n - 1])
  await rate('Sleep Quality This Week', 5); await rate('Training Quality This Week', 4); await rate('Energy This Week', 4)
  expect(el.querySelector('textarea[placeholder^="How did the week go"]')).toBe(null)   // the form has its own notes question
  await click(btn(el, 'Submit weekly check-in'))
  expect(asked[0]).toContain('Nutrition Quality This Week')                             // a skipped rating is called out
  const sent = sb.db.checkins[0]
  expect(sent.form_responses).toEqual([{ label: 'Sleep Quality This Week', max: 5, value: '5' }, { label: 'Training Quality This Week', max: 5, value: '4' }, { label: 'Energy This Week', max: 5, value: '4' }])
  expect(checkinCard({ ...sent, energy: 7, sleep_avg: 7.2, stress: 3 })).toEqual({
    bars: [{ label: 'Sleep Quality This Week', value: 5, max: 5 }, { label: 'Training Quality This Week', value: 4, max: 5 }, { label: 'Energy This Week', value: 4, max: 5 }, { label: 'Stress this week', value: 3, max: 10 }],
    qa: [], facts: ['7.2 h sleep/night'] })
})

test('editing keeps 1-5; old 1-10 questions behave as before', () => {
  const five = { id: 'a', label: 'Energy', qtype: 'scale', options: { max: 5 } }, ten = { id: 'b', label: 'Plan', qtype: 'scale', options: [] }
  const res = [{ label: 'Energy', value: '4', max: 5 }, { label: 'Plan', value: '8' }]
  expect(toResponses(editorRows([five, ten], res))).toEqual(res)
  expect(toResponses(editorRows([], res))).toEqual(res)
  expect(blankQuestions([five, ten], {}).map(q => q.id)).toEqual(['a'])
  expect([typeOf(five), typeOf(ten)]).toEqual(['scale5', 'scale'])
  expect(res.map(answerText)).toEqual(['4/5', '8'])
})
