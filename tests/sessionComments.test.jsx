// @vitest-environment jsdom
// Update 201: comments that stay on the workout / daily log / insights.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { makeSb } from './helpers/fakeSupabase'

const h = vi.hoisted(() => ({ sb: null, rpcCalls: [], failTable: false }))
vi.mock('../src/lib/supabase', () => ({
  supabase: {
    from: t => {
      if (h.failTable && t === 'session_comments') {
        const err = { data: null, error: { message: 'relation "session_comments" does not exist' } }
        const api = new Proxy({}, { get: (_, k) => k === 'then' ? (a, b) => Promise.resolve(err).then(a, b) : (k === 'single' || k === 'maybeSingle') ? () => Promise.resolve(err) : () => api })
        return api
      }
      return h.sb.from(t)
    },
    rpc: name => { h.rpcCalls.push(name); return Promise.resolve({ data: 1, error: null }) },
  },
}))
import { groupThreads, threadLabel, postComment } from '../src/lib/sessionComments'
import SessionThread from '../src/pages/SessionThread'
import CoachCommentsCard from '../src/pages/client/CoachCommentsCard'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 10)) })
async function mount(node) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(node) }); await tick()
  return el
}
const type = async (el, v) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === t)
const now = () => new Date().toISOString()

beforeEach(() => { h.sb = makeSb({ session_comments: [], messages: [], profiles: [{ id: 'coach', role: 'coach' }] }); h.rpcCalls = []; h.failTable = false })

test('labels and grouping: waiting-on-me threads first, insights collapse into one', () => {
  expect(threadLabel('workout', '2026-11-30', 'Upper A')).toMatch(/^Upper A · .*30/)
  expect(threadLabel('insights', '2026-11-30')).toBe('Your insights')
  const rows = [
    { kind: 'workout', ref_date: '2026-11-28', author_id: 'coach', created_at: '2026-11-28T10:00Z' },
    { kind: 'workout', ref_date: '2026-11-28', author_id: 'me', created_at: '2026-11-28T11:00Z' },
    { kind: 'lifestyle', ref_date: '2026-11-27', author_id: 'coach', created_at: '2026-11-27T09:00Z' },
    { kind: 'insights', ref_date: '2026-11-20', author_id: 'coach', created_at: '2026-11-20T09:00Z' },
    { kind: 'insights', ref_date: '2026-11-29', author_id: 'coach', created_at: '2026-11-29T09:00Z' },
  ]
  const t = groupThreads(rows, 'me')
  expect(t).toHaveLength(3)
  expect(t.map(x => x.kind)).toEqual(['insights', 'lifestyle', 'workout'])   // I replied last on the workout, so it sinks
  expect(t[0].ref_date).toBe('2026-11-29'); expect(t[0].unread).toBe(true)
})

test('coach comment stays on the session and (by default) copies to chat', async () => {
  const el = await mount(<SessionThread me="coach" clientId="c1" recipientId="c1" kind="workout" refDate="2026-11-30" title="Upper A" clientName="Brett Johnson" />)
  expect(el.textContent).toContain("Also send to Brett's chat")
  await type(el.querySelector('textarea'), 'Squats looked strong')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(h.sb.db.session_comments).toMatchObject([{ client_id: 'c1', author_id: 'coach', kind: 'workout', ref_date: '2026-11-30', body: 'Squats looked strong' }])
  expect(h.sb.db.messages).toHaveLength(1)
  expect(h.sb.db.messages[0]).toMatchObject({ sender_id: 'coach', recipient_id: 'c1' })
  expect(h.sb.db.messages[0].body).toMatch(/^Re: Upper A · .* — Squats looked strong$/)
  expect(el.querySelectorAll('[data-comment]')).toHaveLength(1)
  expect(el.textContent).toContain('You ·')
})

test('unticking "also send to chat" keeps it on the session only', async () => {
  const el = await mount(<SessionThread me="coach" clientId="c1" recipientId="c1" kind="lifestyle" refDate="2026-11-30" clientName="Brett" initial={[]} />)
  await act(async () => el.querySelector('input[type=checkbox]').click())
  await type(el.querySelector('textarea'), 'Nice step count')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(h.sb.db.session_comments).toHaveLength(1); expect(h.sb.db.messages).toHaveLength(0)
})

test('before migration 201 it falls back to a plain message, like before', async () => {
  h.failTable = true
  const el = await mount(<SessionThread me="coach" clientId="c1" recipientId="c1" kind="workout" refDate="2026-11-30" title="Workout logged" clientName="Brett" initial={null} />)
  expect(el.querySelector('input[type=checkbox]')).toBeNull()
  expect(el.textContent).toContain('Sends to Brett as a message')
  await type(el.querySelector('textarea'), 'Good session')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(h.sb.db.messages).toHaveLength(1)
  expect(el.textContent).toContain('run migration 201')
})

test('insights thread ignores the date and shows recent comments', async () => {
  h.sb.db.session_comments.push(
    { id: 'i1', client_id: 'c1', author_id: 'coach', kind: 'insights', ref_date: '2026-11-20', body: 'Protein is up', created_at: '2026-11-20T10:00Z' },
    { id: 'w1', client_id: 'c1', author_id: 'coach', kind: 'workout', ref_date: '2026-11-20', body: 'not this one', created_at: '2026-11-20T10:00Z' })
  const el = await mount(<SessionThread me="coach" clientId="c1" recipientId="c1" kind="insights" refDate="2026-12-01" clientName="Brett" />)
  expect(el.textContent).toContain('Protein is up'); expect(el.textContent).not.toContain('not this one')
})

test('client Home card: coach comments with reply, marks read, hidden when empty', async () => {
  const empty = await mount(<CoachCommentsCard profile={{ id: 'me' }} />)
  expect(empty.textContent).toBe('')
  h.sb.db.session_comments.push({ id: 'a', client_id: 'me', author_id: 'coach', kind: 'workout', ref_date: '2026-11-30', body: 'Big squat PR!', created_at: now(), read_at: null })
  const el = await mount(<CoachCommentsCard profile={{ id: 'me' }} />)
  expect(el.textContent).toContain('Coach comments'); expect(el.textContent).toContain('1 new'); expect(el.textContent).toContain('Big squat PR!')
  expect(el.textContent).toContain('Coach ·')
  expect(h.rpcCalls).toEqual(['mark_session_comments_read'])
  await type(el.querySelector('textarea'), 'Thanks coach')
  await act(async () => btn(el, 'Send').click()); await tick()
  expect(h.sb.db.session_comments.at(-1)).toMatchObject({ client_id: 'me', author_id: 'me', kind: 'workout', ref_date: '2026-11-30', body: 'Thanks coach' })
  expect(h.sb.db.messages[0]).toMatchObject({ sender_id: 'me', recipient_id: 'coach' })   // client replies always reach the coach's inbox
})

test('postComment refuses an empty comment', async () => {
  const r = await postComment({ me: 'coach', clientId: 'c1', kind: 'workout', refDate: '2026-11-30', body: '   ' })
  expect(r.error).toBeTruthy(); expect(h.sb.db.session_comments).toHaveLength(0)
})
