// @vitest-environment jsdom
// Update 225: simple Dashboard — My Tasks, a heads-up line, Activity Feed; the rest on Needs Attention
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
const mount = async (page, path = '/coach') => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[path]}><CoachHome page={page} /></MemoryRouter>) })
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

test('dashboard is tasks, heads-up and feed; tabs switch without a reload', async () => {
  const el = await mount()
  expect(el.textContent).toContain('My Tasks'); expect(el.textContent).toContain('Front Squat')
  expect(el.textContent).not.toContain('Touchpoints'); expect(el.textContent).not.toContain('sore elbow')
  expect([...el.querySelectorAll('.rx-headsup a')].map(a => a.textContent.trim())).toEqual(expect.arrayContaining(['1 injury flag', 'See all']))
  await click(btn(el, 'Lifestyle')); expect(el.textContent).toContain('No recent activity')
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

test('everything else is on Needs Attention', async () => {
  const el = await mount('attention', '/coach/attention?show=exercise')
  expect(el.textContent).toContain('sore elbow'); expect(el.textContent).toContain('Touchpoints'); expect(el.textContent).not.toContain('Activity Feed')
  expect(btn(el, 'Exercise due').getAttribute('aria-pressed')).toBe('true')
})
