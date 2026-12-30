// @vitest-environment jsdom
// Update 247: cancelled / unpaid group members drop off the lists, a failed
// payment stays with a flag, and deleting a member cancels their subscription.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb, res } from './helpers/fakeSupabase.js'

let sb
const calls = []
vi.mock('../src/lib/supabase', () => ({ get supabase() { return sb } }))
vi.mock('../src/lib/push', () => ({ callApi: async (p, b) => { calls.push([p, b]); return p.includes('delete') ? { ok: true, subscriptionCancelled: true } : {} }, notifyEvent: () => {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach', role: 'coach', full_name: 'Coach' } }) }))
import CoachGroup, { activityLabel } from '../src/pages/coach/CoachGroup'
import CoachClients from '../src/pages/coach/CoachClients'
import CoachHome from '../src/pages/coach/CoachHome'
import TextBlast from '../src/pages/coach/TextBlast'
import { runDeleteClient } from '../api/delete-client.js'
import { gatherFacts } from '../src/lib/autoMessages.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const DAY = 864e5
const g = (id, name, x) => ({ id, role: 'client', full_name: name, email: `${id}@x.com`, phone: '5551234567', status: 'active', plan: 'group', group_tier: 'monthly', created_at: '2026-11-30T12:00:00Z', ...x })
const people = () => [
  g('a', 'Active Al', { group_status: 'active' }), g('f', 'Failed Fred', { group_status: 'past_due' }),
  g('c', 'Cancelled Cy', { group_status: 'canceled' }), g('p', 'Pending Pat', { group_status: 'pending' }),
  g('w', 'Ninety Ned', { group_status: 'active', group_tier: 'w90', group_access_until: new Date(Date.now() - DAY).toISOString() }),
  { id: 'o', role: 'client', full_name: 'One Oscar', email: 'o@x.com', phone: '5550001111', status: 'active', plan: 'coaching' },
]
const GONE = ['Cancelled Cy', 'Pending Pat', 'Ninety Ned'], HERE = ['Active Al', 'Failed Fred']
const mount = async n => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter>{n}</MemoryRouter>) }); await act(async () => { await new Promise(r => setTimeout(r, 60)) })
  return el
}
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t))
const click = async b => { await act(async () => { b.click() }); await act(async () => { await new Promise(r => setTimeout(r, 30)) }) }
beforeEach(() => { document.body.innerHTML = ''; calls.length = 0; sb = makeSb({ profiles: people() }) })
const check = el => { for (const n of HERE) expect(el.textContent).toContain(n); for (const n of GONE) expect(el.textContent).not.toContain(n) }

test('Group page: current members only, others under their own tab, delete by name', async () => {
  const el = await mount(<CoachGroup />); check(el)
  expect(btn(el, 'Current members').textContent).toBe('Current members (2)')
  await click(btn(el, 'Ended')); expect(el.textContent).toContain('Cancelled Cy'); expect(el.textContent).toContain('Ninety Ned')
  await click(btn(el, 'Not paid')); expect(el.textContent).toContain('Pending Pat')
  window.prompt = () => 'Pending Pat'; window.alert = () => {}
  await click(btn(el, 'Delete'))
  expect(calls.at(-1)).toEqual(['/api/delete-client', { id: 'p', confirm: 'Pending Pat' }]); expect(el.textContent).not.toContain('Pending Pat')
})
test('Text Blast leaves them out', async () => {
  const el = await mount(<TextBlast />); check(el); expect(btn(el, 'Select group members').textContent).toContain('(2)')
})
test('Home: group list leaves them out and flags the failed payment', async () => {
  const el = await mount(<CoachHome />); expect(btn(el, 'Group (').textContent).toBe('Group (2)')
  for (const n of GONE) expect(el.textContent).not.toContain(n)
})
test('auto messages skip them', async () => {
  const { facts } = await gatherFacts(sb)
  expect(facts.map(f => f.client.id).sort()).toEqual(['a', 'f', 'o'])
})
test('Clients cards: hidden from Current, under Archived with the reason', async () => {
  sb.db.profiles[0].tags = []
  const el = document.createElement('div'); document.body.appendChild(el); window.scrollTo = () => {}
  Element.prototype.scrollIntoView = () => {}
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={['/?edit=o']}><CoachClients /></MemoryRouter>) }); await act(async () => { await new Promise(r => setTimeout(r, 400)) })
  await click(btn(el, 'Group members')); check(el); expect(btn(el, 'Group members').textContent).toBe('Group members (2)'); expect(el.textContent).toContain('Payment failed')
  await click(btn(el, 'Archived')); for (const n of GONE) expect(el.textContent).toContain(n); expect(el.textContent).toContain('90 days up')
})

// ---- deleting
const setup = () => { process.env.STRIPE_SECRET_KEY = 'sk_test_x'; const s = makeSb({ profiles: [g('t', 'Anthony Henry', { stripe_subscription_id: 'sub_1', group_status: 'active' })] }); s.deleted = []; s.auth = { admin: { deleteUser: async id => { s.deleted.push(id); return {} } } }; return s }
const coach = { id: 'coach', role: 'coach' }, body = { id: 't', confirm: 'anthony henry' }
const fetcher = (log, sub, code = 200) => async (u, o) => { log.push(`${o.method} ${u.split('/v1/')[1]}`); return { ok: code < 400, status: code, json: async () => sub } }
test('delete cancels a live subscription first', async () => {
  const s = setup(), log = [], r = res(); await runDeleteClient(s, coach, body, r, { fetchFn: fetcher(log, { status: 'active' }) })
  expect(log).toEqual(['GET subscriptions/sub_1', 'DELETE subscriptions/sub_1']); expect(r.body).toEqual({ ok: true, subscriptionCancelled: true }); expect(s.deleted).toEqual(['t'])
})
test('already cancelled, or unknown to Stripe: just deletes', async () => {
  let s = setup(), log = [], r = res(); await runDeleteClient(s, coach, body, r, { fetchFn: fetcher(log, { status: 'canceled' }) })
  expect(log.length).toBe(1); expect(s.deleted).toEqual(['t'])
  s = setup(); r = res(); await runDeleteClient(s, coach, body, r, { fetchFn: fetcher([], { error: { message: "No such subscription: 'sub_1'" } }, 404) }); expect(s.deleted).toEqual(['t'])
})
test('Stripe down, wrong name or not the coach: nothing deleted', async () => {
  for (const [who, b, code] of [[coach, body, 502], [coach, { id: 't', confirm: 'nope' }, 400], [{ id: 'va', role: 'assistant' }, body, 403]]) {
    const s = setup(), r = res(); await runDeleteClient(s, who, b, r, { fetchFn: fetcher([], { error: { message: 'down' } }, 500) })
    expect(r.code).toBe(code); expect(s.deleted).toEqual([]); expect(s.db.profiles.length).toBe(1)
  }
})

test('Group page shows last opened and last workout, red when quiet', async () => {
  const ago = n => new Date(Date.now() - n * DAY).toISOString()
  sb.db.profiles[0].last_seen_at = ago(0); sb.db.profiles[1].last_seen_at = ago(9)
  sb.db.workout_logs = [{ client_id: 'a', logged_at: ago(3) }]
  const el = await mount(<CoachGroup />)
  const cells = n => [...[...el.querySelectorAll('tr')].find(r => r.textContent.includes(n)).querySelectorAll('td')].slice(4, 6)
  expect(cells('Active Al').map(c => c.textContent)).toEqual(['Today', '3d ago'])
  expect(cells('Failed Fred').map(c => c.textContent)).toEqual(['9d ago', 'Never'])
  expect(cells('Failed Fred').every(c => c.style.color)).toBe(true); expect(cells('Active Al').some(c => c.style.color)).toBe(false)
  expect(activityLabel(undefined).quiet).toBe(false)
})
