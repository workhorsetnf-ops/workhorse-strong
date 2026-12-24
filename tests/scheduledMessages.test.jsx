// @vitest-environment jsdom
// Update 219: scheduled messages. When they go, who gets them, never twice.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'
import { dateAt, nextRun, recipientsFor, fillName, unknownTags, problemWith, audienceLabel } from '../src/lib/scheduled'
import handler, { runScheduled } from '../api/scheduled-messages.js'
import { gatherFacts } from '../src/lib/autoMessages'

let sb
const loose = o => new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => loose(t)) })
vi.mock('../src/lib/supabase', () => ({ supabase: { from: t => sb.from(t), storage: { from: () => loose({}) } } }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ inboxId: 'coach' }) }))
import ScheduledMessages from '../src/pages/coach/ScheduledMessages'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const NY = 'America/New_York'
const base = { body: 'Yo {name}', msg_type: 'text', audience: 'everyone', client_ids: [], send_date: '2026-12-28', send_time: '09:00', timezone: NY, repeat: 'none', status: 'scheduled' }
const iso = (s, after) => nextRun(s, new Date(after))?.toISOString() || null

test('when it sends', () => {
  expect(iso(base, '2026-12-28T13:59:00Z')).toBe('2026-12-28T14:00:00.000Z')
  expect(iso(base, '2026-12-28T14:00:00Z')).toBe(null)
  const w = { ...base, repeat: 'weekly' }
  expect(iso(w, '2026-12-28T14:00:00Z')).toBe('2027-01-04T14:00:00.000Z')
  expect(iso(w, '2028-06-01T00:00:00Z')).toBe('2028-06-05T13:00:00.000Z')              // still 9 AM in summer
  expect(iso({ ...base, repeat: 'biweekly' }, '2026-12-29T00:00:00Z')).toBe('2027-01-11T14:00:00.000Z')
  expect(iso({ ...base, repeat: 'daily', end_date: '2026-12-29' }, '2026-12-29T14:00:00Z')).toBe(null)
  expect(iso({ ...base, repeat: 'daily', send_time: '21:00' }, '2026-12-29T01:00:00Z')).toBe('2026-12-29T02:00:00.000Z') // same evening, next UTC day
  expect([0, 1, 2, 11].map(n => dateAt('2027-01-31', 'monthly', n))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-12-31'])
  // stepping run to run never skips or repeats, for every kind, across two years
  for (const repeat of ['daily', 'weekly', 'biweekly', 'monthly']) {
    const s = { ...base, repeat, send_date: '2026-01-31' }
    let at = new Date('2026-01-01T00:00:00Z')
    for (let n = 0; n < (repeat === 'daily' ? 730 : 24); n++) { at = nextRun(s, at); expect([repeat, n, new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(at)]).toEqual([repeat, n, dateAt(s.send_date, repeat, n)]) }
  }
})

const C = (id, o = {}) => ({ id, role: 'client', full_name: id[0].toUpperCase() + id.slice(1) + ' Smith', status: 'active', plan: 'coaching', ...o })
const roster = [C('ann', { checkin_day: 0 }), C('bob', { checkin_day: 4 }), C('pat', { status: 'paused' }), C('exx', { status: 'exited' }),
  C('uma', { plan: 'group', group_status: 'active' }), C('wes', { plan: 'group', group_status: 'active', group_tier: 'w90' }), C('due', { plan: 'group', group_status: 'cancelled' })]
const who = s => recipientsFor({ ...base, ...s }, roster).map(c => c.id)
test('who gets it', () => {
  expect(who({ audience: 'everyone' })).toEqual(['ann', 'bob', 'uma', 'wes'])
  expect(who({ audience: 'coaching' })).toEqual(['ann', 'bob'])
  expect(who({ audience: 'group' })).toEqual(['uma', 'wes'])
  expect(who({ audience: 'uprising' })).toEqual(['uma']); expect(who({ audience: 'w90' })).toEqual(['wes'])
  expect(who({ audience: 'checkin_day', checkin_day: 0 })).toEqual(['ann'])
  expect(who({ audience: 'picked', client_ids: ['pat', 'exx', 'ann'] })).toEqual(['ann', 'pat'])   // paused only by name, exited never
  expect(who({ audience: 'nonsense' })).toEqual([])
  expect(audienceLabel({ audience: 'picked', client_ids: ['ann', 'bob', 'uma', 'wes'] }, roster)).toBe('Ann Smith, Bob Smith + 2 more')
})

test('names and mistakes', () => {
  expect(fillName('Yo {name}, go', 'Kenny Garcia')).toBe('Yo Kenny, go'); expect(fillName('Yo {first_name}!', 'Kenny')).toBe('Yo Kenny!')
  expect(fillName('Yo {name}, go', '')).toBe('Yo, go')
  expect(unknownTags('Hi {name} {days} {days}')).toEqual(['{days}'])
  const now = new Date('2026-12-24T12:00:00Z'), p = o => problemWith({ ...base, ...o }, roster, now)
  expect(p({})).toBe(null)
  expect(p({ body: ' ' })).toMatch(/Write/); expect(p({ body: 'x {streak}' })).toMatch('{streak}')
  expect(p({ audience: 'picked' })).toMatch(/at least one/); expect(p({ send_date: '2026-12-01' })).toMatch(/passed/)
  expect(p({ repeat: 'weekly', end_date: '2026-12-01' })).toMatch(/before the first/)
})

const world = (rows, extra = {}) => makeSb({ profiles: [{ id: 'coach', role: 'coach', full_name: 'Anthony Henry' }, ...roster], scheduled_messages: rows, scheduled_message_sends: [], messages: [], reminder_prefs: [{ user_id: 'bob', messages: false }], ...extra })
const AT = '2026-12-28T14:00:00.000Z', now = new Date('2026-12-28T14:02:00Z')
const S = o => ({ id: 's1', ...base, next_at: AT, ...o })
const push = () => vi.fn(async () => ({ sent: 1 }))

test('sends once per client, from the coach, with a push unless muted', async () => {
  sb = world([S({ audience: 'coaching' }), S({ id: 'later', next_at: '2026-12-28T15:00:00.000Z' }), S({ id: 'off', status: 'paused' })])
  const ph = push(), r = await runScheduled(sb, now, ph)
  expect(r).toMatchObject({ due: 1, sent: 2, errors: [] })
  expect(sb.db.messages.map(m => [m.sender_id, m.recipient_id, m.body])).toEqual([['coach', 'ann', 'Yo Ann'], ['coach', 'bob', 'Yo Bob']])
  expect(ph.mock.calls.map(c => c[1])).toEqual([['ann']])
  expect(ph.mock.calls[0][2]).toMatchObject({ title: 'Message from Anthony', url: '/app/messages' })
  expect(sb.db.scheduled_messages[0]).toMatchObject({ status: 'done', next_at: null, last_count: 2, last_note: null })
  await runScheduled(sb, now, ph); expect(sb.db.messages).toHaveLength(2)
})

test('two jobs at once, or a crash half way, never double-send', async () => {
  sb = world([S({ repeat: 'weekly' })])
  const [a, b] = await Promise.all([runScheduled(sb, now, push()), runScheduled(sb, now, push())])
  expect(a.sent + b.sent).toBe(4); expect(sb.db.messages).toHaveLength(4)
  expect(sb.db.scheduled_messages[0]).toMatchObject({ status: 'scheduled', next_at: '2027-01-04T14:00:00.000Z' })
  // crashed after ann: the next run picks up with everyone else
  sb = world([S({ audience: 'coaching' })], { scheduled_message_sends: [{ id: 'z', schedule_id: 's1', run_at: AT, client_id: 'ann' }] })
  await runScheduled(sb, now, push()); expect(sb.db.messages.map(m => m.recipient_id)).toEqual(['bob'])
})

test('hours late is not sent; one failure does not stop the rest', async () => {
  sb = world([S({ repeat: 'weekly' })])
  expect(await runScheduled(sb, new Date('2026-12-28T22:00:00Z'), push())).toMatchObject({ sent: 0, late: 1 })
  expect(sb.db.scheduled_messages[0]).toMatchObject({ status: 'scheduled', next_at: '2027-01-04T14:00:00.000Z' }); expect(sb.db.scheduled_messages[0].last_note).toMatch(/Not sent/)
  const real = world([S({ audience: 'coaching' })])
  sb = { db: real.db, from: t => { const q = real.from(t); if (t !== 'messages') return q; const ins = q.insert.bind(q); q.insert = p => (p.recipient_id === 'ann' ? { select: () => ({ single: async () => ({ data: null, error: { message: 'nope' } }) }) } : ins(p)); return q } }
  expect(await runScheduled(sb, now, push())).toMatchObject({ sent: 1, errors: ['nope'] })
  expect(real.db.scheduled_messages[0].last_note).toContain("1 couldn't")
})

test('only the scheduler can trigger it', async () => {
  const res = { status(c) { this.code = c; return this }, json() { return this } }
  process.env.CRON_SECRET = 'x'; await handler({ headers: { authorization: 'Bearer y' } }, res); expect(res.code).toBe(401); delete process.env.CRON_SECRET
})

test('a scheduled message does not hold back auto nudges the way a personal one does', async () => {
  const t = Date.parse('2026-12-28T16:00:00Z')
  const w = sends => world([], { messages: [{ id: 'm1', sender_id: 'coach', recipient_id: 'ann', created_at: AT }], scheduled_message_sends: sends })
  const held = async s => (await gatherFacts(s, '2026-12-28', t)).facts.find(f => f.client.id === 'ann').coachMessaged
  expect(await held(w([]))).toBe(true)
  expect(await held(w([{ id: 'q', message_id: 'm1', created_at: AT }]))).toBe(false)
})

// ---------- the page ----------
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 20)) })
async function mount(state) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[{ pathname: '/coach/scheduled', state }]}><ScheduledMessages /></MemoryRouter>) })
  await tick(); await tick(); return el
}
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t))
const type = (n, v) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(n), 'value').set.call(n, v); n.dispatchEvent(new Event(n.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
beforeEach(() => { document.body.innerHTML = '' })

test('page: arrive from a chat, schedule it, pause, resume', async () => {
  sb = world([], { message_templates: [], coach_call_settings: [{ id: 1, timezone: NY }] })
  const el = await mount({ schedule: { body: 'Big week {name}', to: ['ann'] } })
  expect(el.textContent).toContain('Ann Smith will see: “Big week Ann”')
  await type([...el.querySelectorAll('select')].find(s => s.textContent.includes('Every week')), 'weekly')
  await act(async () => btn(el, 'Schedule it').click()); await tick()
  const row = sb.db.scheduled_messages[0]
  expect(row).toMatchObject({ body: 'Big week {name}', client_ids: ['ann'], repeat: 'weekly', status: 'scheduled', timezone: NY }); expect(new Date(row.next_at) > new Date()).toBe(true)
  expect(el.textContent).toContain('every week')
  await act(async () => btn(el, 'Pause').click()); await tick(); expect(row.status).toBe('paused')
  await act(async () => btn(el, 'Resume').click()); await tick(); expect(row.status).toBe('scheduled')
})

test('page: can’t schedule a broken one; warns when the job isn’t running', async () => {
  sb = world([S({ next_at: new Date(Date.now() - 36e5).toISOString() })], { message_templates: [], coach_call_settings: [] })
  const el = await mount()
  expect(el.querySelector('[role="alert"]').textContent).toContain('hasn’t gone out')
  await act(async () => btn(el, 'New').click())
  expect(btn(el, 'Schedule it').disabled).toBe(true); expect(el.textContent).toContain('Write the message first.')
})
