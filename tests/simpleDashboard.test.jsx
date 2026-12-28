// @vitest-environment jsdom
// Update 232: one Dashboard — My Tasks, Needs Attention, Touchpoints, More, Activity Feed
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { localDateStr } from '../src/lib/weeks'
import { addDays } from '../src/lib/dashboard'
let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  rpc: async () => ({ data: [], error: null }), storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' }, inboxId: 'coach1' }) }))
vi.mock('../src/lib/push', () => ({ notifyEvent: () => {}, callApi: async () => ({}) }))
import CoachHome from '../src/pages/coach/CoachHome'
import { loadDone } from '../src/lib/agenda'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const today = localDateStr(), ago = n => addDays(today, -n)
const mount = async (path = '/coach') => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><CoachHome /></MemoryRouter>) })
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 25)) })
  return el
}
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t))
const click = b => act(async () => { b.click(); await new Promise(r => setTimeout(r, 40)) })
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear()
  sb = makeSb({
    profiles: [{ id: 'c1', role: 'client', full_name: 'Izzy Quinn', status: 'active', plan: '1:1' }, { id: 'coach1', role: 'coach' }],
    workout_logs: [{ id: 'w', client_id: 'c1', exercise_name: 'Front Squat', logged_at: today + 'T12:00:00', logged_date: today, weight: 100, reps: 5 }],
    checkins: [{ id: 'k', client_id: 'c1', submitted_at: today + 'T12:00:00', energy: 8 }],
    coach_tasks: [{ id: 't1', title: 'Post reel', recurring: true }, { id: 't2', title: 'Old errand', due_date: ago(3) }, { id: 't3', title: 'Call bank', due_date: today }],
    coach_task_completions: [{ task_id: 't1', completed_date: ago(1) }, { task_id: 't2', completed_date: ago(2) }],
    exercise_flags: [{ id: 'f', client_id: 'c1', resolved: false, note: 'sore elbow' }],
  })
})

test('dashboard has everything on one page, in order; tabs switch without a reload', async () => {
  const el = await mount()
  expect(el.textContent).toContain('My Tasks'); expect(el.textContent).toContain('Front Squat')
  expect([...el.querySelectorAll('section[aria-label]')].map(x => x.getAttribute('aria-label')).filter(x => /Needs|Touch|More|Feed/.test(x))).toEqual(['Needs Attention', 'Touchpoints', 'More', 'Activity Feed'])
  expect(el.textContent).toContain('sore elbow')
  await click([...el.querySelectorAll('.rx-feed [role="tab"]')].find(b => b.textContent === 'Lifestyle')); expect(el.textContent).toContain('No recent activity')
  await click(btn(el, 'Weekly Check-Ins')); expect(el.querySelector('[data-checkin-card="Izzy Quinn"]')).toBeTruthy()
})

test('tasks: folded by default, a one-time task stays done, a daily one comes back', async () => {
  const el = await mount()
  expect(btn(el, 'In Progress').textContent).toContain('2'); expect(el.textContent).not.toContain('Call bank')
  await click(el.querySelector('.rx-fold')); expect(el.textContent).toContain('Post reel'); expect(el.textContent).toContain('Call bank'); expect(el.textContent).not.toContain('Old errand')
  await click(btn(el, 'Completed')); expect(el.textContent).toContain('Old errand'); expect(el.textContent).not.toContain('Call bank')
  await click(el.querySelector('[aria-label="Mark not done"]'))
  expect(sb.db.coach_task_completions.some(c => c.task_id === 't2')).toBe(false)
  expect((await loadDone(sb, sb.db.coach_tasks, today)).size).toBe(0)
})

test('an old Needs Attention link opens with its filter on', async () => {
  const el = await mount('/coach?show=exercise')
  expect(btn(el, 'Exercise due').getAttribute('aria-pressed')).toBe('true')
})

test('needs attention: solid tags, 5 rows then Show all, a row opens compliance; touchpoints count this week', async () => {
  const now = new Date().toISOString()
  sb.db.profiles.push(...[1, 2, 3, 4, 5, 6].map(n => ({ id: 'q' + n, role: 'client', full_name: 'Quiet ' + n, status: 'active', plan: '1:1', compliance_start: ago(20) })))
  // over 1,000 old messages must not hide today's
  sb.db.messages = [...Array.from({ length: 1100 }, (_, i) => ({ id: 'o' + i, sender_id: 'coach1', recipient_id: 'q1', created_at: ago(40) + 'T12:00:00Z' })), ...[1, 2].map(i => ({ id: 'z' + i, sender_id: 'coach1', recipient_id: 'q1', created_at: now }))]
  const el = await mount()
  const rows = () => [...el.querySelectorAll('[data-attention-row]')]
  expect(rows()).toHaveLength(5)
  await click(btn(el, 'Show all')); expect(rows().length).toBeGreaterThan(5)
  const row = n => rows().find(r => r.dataset.attentionRow === n)
  expect(row('Quiet 2').textContent).toContain('Consult due'); expect(row('Quiet 1').textContent).not.toContain('Consult due')
  // Update 236: the worst lifestyle tag shows, the rest unfold with "+2"
  const folded = ['Lifestyle due', '<50% lifestyle compliance'], more = () => row('Quiet 2').querySelector('.rx-att-more')
  expect(row('Quiet 2').textContent).toContain('Missed lifestyle 20x in a row'); for (const t of folded) expect(row('Quiet 2').textContent).not.toContain(t)
  expect(more().textContent).toBe('+2'); await click(more())
  for (const t of folded) expect(row('Quiet 2').textContent).toContain(t)
  expect(row('Quiet 3').textContent).not.toContain('Lifestyle due')   // only that row opened
  await click(more()); for (const t of folded) expect(row('Quiet 2').textContent).not.toContain(t)
  const touch = n => el.querySelector(`[data-touch="${n}"]`)
  expect(touch('Quiet 1').textContent).toContain('Quiet 1 (2)'); expect(touch('Quiet 1').querySelector('.rx-tick')).toBeTruthy(); expect(touch('Quiet 2').querySelector('.rx-tick')).toBe(null)
  await click(row('Quiet 2').querySelector('.rx-att-name')); await click(document.body)
  expect(row('Quiet 2').querySelector('[data-compliance-panel]')).toBeTruthy()
})
