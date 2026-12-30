// @vitest-environment jsdom
// Update 208 on screen: Needs Attention's "Lifestyle due" counts food/habits/
// check-ins, ignores an Apple Health steps-only sync, and shows group clients.
import { test, expect, vi } from 'vitest'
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
  rpc: async () => ({ data: [], error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: () => loose({}) }, channel: () => loose({ subscribe: () => ({}) }), removeChannel: () => {},
} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach', full_name: 'Coach' } }) }))
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}), notifyEvent: () => {} }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.scrollTo = () => {}
import CoachHome from '../src/pages/coach/CoachHome'

test('food counts, a steps-only sync does not, group clients show up', async () => {
  const today = localDateStr(), yday = addDays(today, -1)
  const start = addDays(today, -10)
  const base = { role: 'client', status: 'active', compliance_start: start, checkin_day: null }
  sb = makeSb({
    profiles: [
      { id: 'coach1', role: 'coach', full_name: 'Coach' },
      { ...base, id: 'paul', full_name: 'Paul Sync', plan: 'coaching' },
      { ...base, id: 'eli', full_name: 'Eli Food', plan: 'coaching' },
      { ...base, id: 'ism', full_name: 'Ismael Group', plan: 'group', group_status: 'active' },
    ],
    daily_logs: [{ id: 1, client_id: 'paul', log_date: yday, steps: 8737, steps_source: 'shortcut' }],
    meal_logs: [{ id: 2, client_id: 'eli', logged_on: yday, protein_g: 40 }],
    habit_logs: [], checkins: [], messages: [], workout_logs: [], program_assignments: [], client_ratings: [], exercise_flags: [],
  })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CoachHome /></MemoryRouter>) })
  await act(async () => { await new Promise(r => setTimeout(r, 80)) })
  const row = name => [...el.querySelectorAll('.card')].find(c => c.querySelector('strong')?.textContent === name)
  // Update 236: "Lifestyle due" can be folded behind "+N", so open each row's tags first
  const unfold = name => act(async () => { row(name)?.querySelector('.rx-att-more[aria-expanded="false"]')?.click() })
  await unfold('Paul Sync')
  expect(row('Paul Sync')?.textContent).toContain('Lifestyle due')        // sync alone isn't logging
  await unfold('Eli Food')
  expect(row('Eli Food')?.textContent || '').not.toContain('Lifestyle due') // food counts
  await unfold('Ismael Group')
  const ism = row('Ismael Group')
  expect(ism?.textContent).toContain('Group')
  expect(ism?.textContent).toContain('Lifestyle due')
  expect(ism?.textContent).not.toContain('Check-in')                       // no weekly check-in on group plans
})
