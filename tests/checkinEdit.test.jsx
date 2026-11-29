// @vitest-environment jsdom
// Update 199: clients can fix a check-in until the coach replies; blank answers are flagged on submit.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { clientCanEdit, blankQuestions } from '../src/lib/checkinEdit'

test('who can edit, and what counts as blank', () => {
  expect(clientCanEdit({ coach_feedback: '', status: 'pending' })).toBe(true)
  expect(clientCanEdit({ coach_feedback: 'Nice', status: 'pending' })).toBe(false)
  expect(clientCanEdit({ coach_feedback: null, status: 'done' })).toBe(false)
  const qs = [{ id: 'a', qtype: 'text' }, { id: 'b', qtype: 'scale' }, { id: 'c', qtype: 'number' }, { id: 'd', qtype: 'body_now' }, { id: 'e', qtype: 'choice' }]
  expect(blankQuestions(qs, { a: '  ', c: '3', d: { weight: '' }, e: 'Yes' }).map(q => q.id)).toEqual(['a', 'd'])
  expect(blankQuestions(qs, { a: 'x', c: '0', d: { waist: '34' }, e: 'No' })).toEqual([])
})

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  storage: { from: () => loose({}) }, rpc: async () => ({ data: [], error: null }),
} }))
const auth = { profile: { id: 'me', role: 'client', full_name: 'Nero DelRey', checkin_day: 4 } }
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
window.scrollTo = () => {}
import ClientCheckin from '../src/pages/client/ClientCheckin'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 25)) })
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === t)

async function mount(checkins) {
  sb = makeSb({ checkins, daily_logs: [], workout_logs: [], checkin_form_assignments: [], checkin_forms: [], checkin_form_questions: [], profiles: [{ id: 'me', role: 'client' }] })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><ClientCheckin /></MemoryRouter>) })
  for (let i = 0; i < 5; i++) await tick()
  return el
}
beforeEach(() => { document.body.innerHTML = '' })

test('latest check-in: "Edit check-in" until the coach replies, then gone', async () => {
  let el = await mount([{ id: 'k1', client_id: 'me', submitted_at: new Date().toISOString(), coach_feedback: '', status: 'pending', form_responses: [] }])
  expect(el.querySelector('[data-can-edit]')).toBeTruthy()
  await act(async () => btn(el, 'Edit check-in').click()); await tick()
  expect(el.querySelector('[data-can-edit]')).toBeNull()      // editor open instead
  expect(btn(el, 'Cancel') || btn(el, 'Save changes') || btn(el, 'Save')).toBeTruthy()

  document.body.innerHTML = ''
  el = await mount([{ id: 'k1', client_id: 'me', submitted_at: new Date().toISOString(), coach_feedback: 'Nice week', status: 'done', form_responses: [] }])
  expect(el.querySelector('[data-can-edit]')).toBeNull()
  expect(btn(el, 'Edit answers & photos')).toBeUndefined()
  expect(el.textContent).toContain('Nice week')
})
