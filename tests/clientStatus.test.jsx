// @vitest-environment jsdom
// Update 231: the client page's status card (tags, compliance), Activity, and
// the simpler calendar.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr, mondayOf } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
import { clientOverview, missedLifestyle, agoText } from '../src/lib/clientOverview'
import { setsText } from '../src/pages/coach/ClientActivity'

let sb, wide = true
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), rpc: async () => ({ data: [], error: null }), channel: () => ({ on() { return this }, subscribe() { return this } }), removeChannel() {}, storage: { from: () => ({}) } } }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} })
import ClientWorkspace from '../src/pages/coach/ClientWorkspace'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const click = async b => { await act(async () => b.click()); for (let i = 0; i < 5; i++) await tick() }
const today = localDateStr(), D = n => addDays(today, n), noon = d => new Date(d + 'T12:00:00').toISOString()
const tag = (el, t) => [...el.querySelectorAll('[data-tag]')].find(b => b.textContent.includes(t))

beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear(); wide = true
  sb = makeSb({
    profiles: [{ id: 'c1', role: 'client', full_name: 'Izzy Quinn', protein_g: 185, carbs_g: 225, fat_g: 65, compliance_start: D(-20), start_date: D(-20) }],
    program_assignments: [{ id: 'as1', client_id: 'c1', program_id: 'p1', week_mode: 'auto', start_date: addDays(mondayOf(today), -28), current_week: 1, programs: { id: 'p1', name: 'P', weeks: 12 } }],
    programs: [{ id: 'p1', name: 'P' }],
    program_blocks: [{ id: 'b1', program_id: 'p1', name: 'Block 1', weeks: 12, position: 0 }],
    program_days: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'd' + n, block_id: 'b1', program_id: 'p1', day_number: n, day_label: 'Full Body', position: n, track: 'exercise' })),
    program_exercises: [], exercise_flags: [], session_moves: [], metric_results: [], messages: [{ sender_id: 'coach1', recipient_id: 'c1', created_at: noon(D(-9)) }],
    workout_logs: [1, 2].map(n => ({ id: 'w' + n, client_id: 'c1', exercise_id: 'x1', exercise_name: 'Hack Squat', set_number: n, weight: 225, reps: 6 - n, logged_date: D(-10), logged_at: noon(D(-10)) })),
    session_feedback: [{ client_id: 'c1', day_label: 'Full Body', session_date: D(-10), effort: 4, minutes: 50 }],
    daily_logs: [{ client_id: 'c1', log_date: D(-10), weight: 191 }], meal_logs: [], habit_logs: [], client_events: [], session_comments: [],
    checkins: [{ id: 'k', client_id: 'c1', submitted_at: noon(D(-9)), energy: 8, form_responses: [{ label: 'Wins this week?', value: 'Hit every session' }] }],
  })
})
async function mount(path = '/coach/client/c1') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/coach/client/:clientId" element={<ClientWorkspace />} /></Routes></MemoryRouter>) })
  for (let i = 0; i < 8; i++) await tick()
  return el
}

test('tags, summary and compliance panel', async () => {
  const el = await mount()
  for (const t of ['Lifestyle due', 'Consult due', 'Missed workouts 9x in a row', '<50% lifestyle compliance', '<50% exercise compliance']) expect(tag(el, t), t).toBeTruthy()
  const card = el.querySelector('[data-status-card]')
  expect(card.textContent).toContain('0 of last 7 workouts hit')
  expect(card.textContent).toContain('Last touchpoint: 9 days ago')
  expect(card.querySelector(`[data-day="${D(-10)}"]`).dataset.state).toBe('done')
  expect(card.querySelector(`[data-day="${D(-2)}"]`).dataset.state).toBe('missed')
  expect(card.querySelector(`[data-day="${today}"]`).dataset.state).toBe('today')
  expect(card.querySelectorAll('[data-ring]')).toHaveLength(3)
  await click(card.querySelector('.cs-sum')); expect(el.querySelector('[data-compliance-panel]')).toBe(null)
  document.body.innerHTML = ''; expect((await mount()).querySelector('[data-compliance-panel]')).toBe(null)   // remembered
})

test('tags open what they are about; Activity shows sets, lifestyle and check-ins', async () => {
  const el = await mount()
  await click(tag(el, '<50% exercise'))
  const w = el.querySelector(`[data-feed-day="${D(-10)}"]`)
  expect(w.textContent).toContain('Full Body'); expect(w.textContent).toContain('225×5, 225×4'); expect(w.textContent).toContain('HARD')
  await click(tag(el, 'Lifestyle due'))
  expect(el.querySelector(`[data-feed-day="${D(-10)}"]`).textContent).toContain('191 lb')
  await click([...el.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Weekly Check-Ins'))
  expect(el.textContent).toContain('Hit every session')
  await click(tag(el, 'Consult due')); expect(el.querySelector('.cw-panel[aria-label="Chat"]')).toBeTruthy()
})

test('a day in the grid opens that day', async () => {
  const el = await mount()
  await click(el.querySelector(`[data-day="${D(-10)}"]`))
  expect(el.querySelector('[data-due="lifestyle"]')).toBeTruthy()
  expect(el.textContent).toContain(new Date(D(-10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }))
})

test('phone: compliance folded, no Calendar tab, no week grid', async () => {
  wide = false
  const el = await mount()
  expect([...el.querySelectorAll('.cs-views button')].map(b => b.textContent)).toEqual(['Day', 'Activity'])
  expect(el.querySelector('[data-compliance-panel]')).toBe(null)
  expect(el.querySelector('[data-month]')).toBe(null)
})

test('calendar: lifestyle targets per day and comments on a session', async () => {
  const el = await mount()
  await click([...el.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Lifestyle'))
  const c = el.querySelector(`[data-date="${today}"]`)
  expect(c.textContent).toContain('2,225'); expect(c.querySelector('[data-life]').dataset.life).toBe('planned')
  await click(c.querySelector('.cw-talk'))
  const dlg = document.querySelector('[role="dialog"][aria-label="Comments"]')
  await act(async () => { const t = dlg.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'Log it tonight'); t.dispatchEvent(new Event('input', { bubbles: true })) })
  await click([...dlg.querySelectorAll('button')].find(b => b.textContent === 'Send'))
  expect(sb.db.session_comments[0]).toMatchObject({ kind: 'lifestyle', ref_date: today, body: 'Log it tonight' })
  expect(el.querySelector(`[data-date="${today}"] .cw-talk`).textContent).toContain('(1)')
})

test('rules: show days are never a miss, paused has no due tags, short windows are not judged', () => {
  const t = '2026-12-26'
  const base = { counts: { '2026-12-24': 1, '2026-12-25': 1 }, logged: new Set(), lifeDays: new Set(['2026-12-25']), start: '2026-12-01', paused: false, group: false, attention: [], exercise: [0, 0, 0], lifestyle: [90, 90, 90], workouts: 0 }
  expect(clientOverview(base, { today: t, lastContact: t }).tags.map(x => x.text)).toEqual(['Missed workouts 2x in a row', '<50% exercise compliance'])
  const show = clientOverview(base, { today: t, lastContact: t, events: [{ kind: 'show', start_date: '2026-12-24', end_date: '2026-12-25' }] })
  expect(show.tags.map(x => x.text)).toEqual(['<50% exercise compliance'])
  expect(show.grid.flat().find(d => d.date === '2026-12-25').state).toBe('rest')
  expect(show.grid.flat().find(d => d.date === '2026-12-24').state).toBe('life')
  expect(clientOverview({ ...base, paused: true }, { today: t, lastContact: null }).tags).toEqual([])
  expect(clientOverview({ ...base, start: '2026-12-25' }, { today: t, lastContact: t }).tags).toEqual([])
  expect(clientOverview(base, { today: t, lastContact: undefined }).tags.some(x => x.kind === 'consult')).toBe(false)
  expect(clientOverview({ ...base, group: true }, { today: t, lastContact: null }).tags.some(x => x.kind === 'consult')).toBe(false)
  expect(missedLifestyle(new Set(['2026-12-22']), t, null)).toBe(3)
  expect([null, 0, 1, 4].map(agoText)).toEqual(['never', 'today', 'a day ago', '4 days ago'])
  expect(setsText([{ set_number: 2, reps: 8 }, { set_number: 1, weight: 50, reps: 10 }])).toBe('50×10, 8 reps')
})
