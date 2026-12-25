// @vitest-environment jsdom
// Update 226: check-ins and consultations together, question-by-question form
import { test, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) }, storage: { from: () => loose({}) } } }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {} }))
import CoachCheckins from '../src/pages/coach/CoachCheckins'
import { Panel } from '../src/pages/coach/ClientPanels'
import { checkinSlots } from '../src/lib/dashboard'
import { parseTemplate, composeNotes, readNotes, EXTRA_Q } from '../src/lib/workspace'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.confirm = () => true
window.scrollTo = () => {}
const body = readFileSync('migration_update226_initial_consultation.sql', 'utf8').split('$t$')[1]
const client = { id: 'c1', full_name: 'Izzy Quinn', role: 'client', status: 'active', plan: '1:1' }
const wait = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 20)) })
const mount = async node => { const el = document.createElement('div'); document.body.appendChild(el); await act(async () => { createRoot(el).render(<MemoryRouter>{node}</MemoryRouter>) }); await wait(); return el }
const click = async (el, t) => { await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t)).click()); await wait() }
const set = (n, v) => act(async () => { const P = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[n.tagName]; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(n, v); n.dispatchEvent(new Event(n.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
const box = (el, q) => [...el.querySelectorAll('[data-consult-form] label')].find(l => l.textContent.startsWith(q)).querySelector('textarea')
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear()
  const ci = (id, d) => ({ id, client_id: 'c1', submitted_at: d + 'T12:00:00', status: 'done', coach_feedback: 'ok' })
  sb = makeSb({ profiles: [client], checkins: [ci('k2', '2026-12-20'), ci('k1', '2026-12-01')], program_assignments: [],
    consultation_templates: [{ id: 't1', name: 'Initial Consultation', body, position: 0 }, { id: 't2', name: 'Monthly Consultation', body: 'Training\n- How was your training?', position: 1 }],
    consultations: [{ id: 'x', client_id: 'c1', consult_date: '2026-12-10', template_name: 'Monthly Consultation', notes: 'Old free notes', shared: true }] })
})

test("Anthony's template: 5 sections, 22 questions, the cue is for the coach only", () => {
  const s = parseTemplate(body)
  expect(s.map(x => [x.h, x.items.length])).toEqual([['General', 2], ['Exercise', 4], ['Priorities and Values', 5], ['Nutrition/Behavior', 8], ['Goals', 3], ['Other notes', 1]])
  expect(s[4].items[0]).toEqual({ q: 'What are your goals?', cue: 'Begin linking priorities/values to their goals.' })
  const a = { 'What are your goals?': 'TV by June\n\n- lean\nExercise', 'What type of fitness do you enjoy doing?': 'Lifting', [EXTRA_Q]: 'bad knee' }
  const notes = composeNotes(s, a)
  expect(notes).not.toContain('Begin linking'); expect(notes).not.toContain('sunshine'); expect(readNotes(s, notes)).toEqual(a)
  expect(readNotes(s, 'Typed before\n- Old question?\nyes')).toBe(null)
})

test('due dates: sent ones, skipped ones, today; none before the start or while paused', () => {
  const o = { checkinDay: 4, frequency: 'weekly', today: '2026-12-25' }   // Fridays
  const s = ['2026-11-27', '2026-12-05'].map(ymd => ({ ymd, row: ymd }))
  expect(checkinSlots(s, o).map(x => [x.due, !!x.row])).toEqual([['2026-12-25', false], ['2026-12-18', false], ['2026-12-11', false], ['2026-12-04', true], ['2026-11-27', true]])
  expect(checkinSlots(s, { ...o, from: '2026-12-15' }).filter(x => !x.row).map(x => x.due)).toEqual(['2026-12-25', '2026-12-18'])
  expect(checkinSlots(s, { ...o, paused: true })).toHaveLength(2)
  expect(checkinSlots(s, { ...o, frequency: 'biweekly' }).filter(x => !x.row).map(x => x.due)).toEqual(['2026-12-18'])
  expect(checkinSlots([s[0], { ymd: '2026-12-18', row: 1 }], o).filter(x => !x.row).map(x => x.due)).toEqual(['2026-12-25', '2026-12-11', '2026-12-04'])
  expect(checkinSlots([], { ...o, startDate: '2026-12-22' })).toEqual([])
})

test('check-ins tab: change the day and form, see the questions', async () => {
  sb.db.checkin_forms = [{ id: 'f1', name: 'Weekly', is_default: true }, { id: 'f2', name: 'Cut' }]
  sb.db.checkin_form_questions = [{ id: 'q', form_id: 'f2', label: 'Sleep quality', qtype: 'scale' }]
  const el = await mount(<Panel id="checkins" client={client} />)
  expect(el.querySelectorAll('[data-item="checkin"]')).toHaveLength(2)
  await set(el.querySelector('[aria-label="Check-in day"]'), '4'); await set(el.querySelector('[aria-label="Check-in form"]'), 'f2')
  expect(el.textContent).toContain('Sending Cut every Friday')
  await click(el, 'Sending'); expect(el.textContent).toContain('1 question'); expect(el.textContent).toContain('Sleep quality')
  await click(el, 'Save'); expect(sb.db.profiles[0].checkin_day).toBe(4); expect(sb.db.checkin_form_assignments[0]).toMatchObject({ client_id: 'c1', form_id: 'f2' })
})

test('consultations tab: unsaved answers survive closing', async () => {
  let el = await mount(<Panel id="checkins" client={client} />)
  await click(el, 'Consultations'); expect(el.querySelectorAll('[data-item="consult"]')).toHaveLength(1)
  await click(el, 'Add consultation'); expect(el.querySelector('select').value).toBe('Monthly Consultation')
  await set(el.querySelector('select'), 'Initial Consultation')
  await set(box(el, 'What is the quality'), '6 hours, broken')
  el.remove(); el = await mount(<Panel id="checkins" client={client} />)
  await click(el, 'Consultations'); await click(el, 'Continue unsaved'); expect(box(el, 'What is the quality').value).toBe('6 hours, broken')
  await click(el, 'Save consultation')
  expect(sb.db.consultations).toHaveLength(2); expect(sb.db.consultations[1].notes).toBe('Nutrition/Behavior\n- What is the quality of your sleep?\n6 hours, broken')
  expect(el.textContent).toContain('Add consultation')
})

test('check-ins page: add one there, shown in date order; old notes open as plain text', async () => {
  const el = await mount(<CoachCheckins />)
  await click(el, 'Needs review'); await act(async () => [...el.querySelectorAll('strong')].find(n => n.textContent.includes('Izzy Quinn')).click()); await wait()
  const t = el.textContent; const at = s => t.lastIndexOf(s)
  expect(at('Dec 20')).toBeLessThan(at('Dec 10, 2026')); expect(at('Dec 10, 2026')).toBeLessThan(at('Dec 1'+'Edit'))
  await act(async () => [...el.querySelectorAll('[data-item="consult"] button')].find(b => b.textContent.includes('Edit')).click()); await wait()
  expect(el.querySelector('[aria-label="Consultation notes"]').value).toBe('Old free notes')
  await click(el, 'Close consultation'); await click(el, 'Add consultation'); await set(el.querySelector('[aria-label="Consultation client"]'), 'c1'); await wait()
  await set(box(el, 'How was your training?'), 'Solid'); await click(el, 'Save consultation')
  expect(sb.db.consultations.map(c => c.notes)).toContain('Training\n- How was your training?\nSolid')
})
