// @vitest-environment jsdom
// Update 237: check-ins, and messages either way, count as communication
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
import { clientOverview, laterOf } from '../src/lib/clientOverview'
import { buildClientInfo } from '../src/lib/clientInfo'
import { coachDigest } from '../src/lib/reminders'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const today = localDateStr(), at = n => new Date(Date.now() - n * 864e5).toISOString()
const who = (id, full_name, more) => ({ id, role: 'client', full_name, status: 'active', plan: '1:1', compliance_start: addDays(today, -40), start_date: addDays(today, -40), ...more })
beforeEach(() => {
  document.body.innerHTML = ''; localStorage.clear()
  sb = makeSb({
    profiles: [who('a', 'Checked In'), who('b', 'Gone Dark'), who('c', 'Texted Me'), who('d', 'Two Weekly', { checkin_frequency: 'biweekly' })],
    // my last message to every one of them was 20 days ago
    messages: [...['a', 'b', 'c', 'd'].map(id => ({ id: 'm' + id, sender_id: 'coach1', recipient_id: id, created_at: at(20) })), { id: 'in', sender_id: 'c', recipient_id: 'coach1', created_at: at(0) }],
    checkins: [{ id: 'k1', client_id: 'a', submitted_at: at(6) }, { id: 'k2', client_id: 'b', submitted_at: at(25) }],
  })
})
const mount = async () => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={['/coach']}><CoachHome /></MemoryRouter>) })
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 25)) })
  return el
}

test('dashboard: a check-in or a text from them clears "silent" and "Consult due"', async () => {
  const el = await mount()
  const touch = n => el.querySelector(`[data-touch="${n}"]`).textContent, row = n => el.querySelector(`[data-attention-row="${n}"]`)?.textContent || ''
  expect(touch('Checked In')).not.toContain('silent'); expect(row('Checked In')).not.toContain('Consult due')   // 6 days ago, next one not late
  expect(touch('Texted Me')).not.toContain('silent'); expect(row('Texted Me')).not.toContain('Consult due')
  expect(touch('Texted Me')).toContain('(1)')
  expect(touch('Gone Dark')).toContain('20d silent'); expect(row('Gone Dark')).toContain('Consult due')         // their check-in is overdue
})

test("this week's check-in ticks them off under Touchpoints", async () => {
  sb.db.checkins.push({ id: 'k3', client_id: 'b', submitted_at: at(0) })
  const el = await mount()
  expect(el.querySelector('[data-touch="Gone Dark"] .rx-tick')).toBeTruthy()
  expect(el.querySelector('[data-touch="Two Weekly"] .rx-tick')).toBe(null)
})

test('client page: same rule', () => {
  const info = n => buildClientInfo({ client: who('a', 'A'), schedule: null, workouts: [], daily: [], meals: [], habits: [], moves: [], flags: [], rhr: [], checkins: n == null ? [] : [{ client_id: 'a', submitted_at: at(n) }] }, today)
  const consult = (n, contact) => clientOverview(info(n), { today, lastContact: contact }).tags.some(t => t.kind === 'consult')
  expect(consult(6, addDays(today, -6))).toBe(false)
  expect(consult(20, addDays(today, -20))).toBe(true)
  expect(consult(null, null)).toBe(true)
  expect([laterOf(null, null), laterOf('2026-12-01', null), laterOf('2026-12-01', '2026-12-05'), laterOf('2026-12-05', '2026-12-01')]).toEqual([null, '2026-12-01', '2026-12-05', '2026-12-05'])
})

test('evening Client radar: a recent check-in means not quiet', () => {
  const c = { full_name: 'Sam Holt', status: 'active', last_seen_at: '2026-12-20T10:00:00Z', created_at: '2026-01-01' }
  expect(coachDigest('co', {}, [c], '2026-12-28').body).toContain('Sam (8d)')
  expect(coachDigest('co', {}, [{ ...c, last_checkin_at: '2026-12-27T10:00:00Z' }], '2026-12-28')).toBe(null)
  expect(coachDigest('co', {}, [{ ...c, last_seen_at: null, last_checkin_at: '2026-12-27T10:00:00Z' }], '2026-12-28')).toBe(null)
})
