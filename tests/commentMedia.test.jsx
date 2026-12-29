// @vitest-environment jsdom
// Update 240: recordings and Loom links on workout comments and form checks,
// and the client's answers next to the coach's check-in feedback.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'

let sb, profile, failInsert
const uploads = [], removed = [], pushed = []
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => {
    if (k === 'insert' && failInsert === t) return () => { const r = { data: null, error: { message: 'column "media" does not exist' } }; const p = Promise.resolve(r); return Object.assign(p, { select: () => ({ single: () => p }) }) }
    return k in o ? o[k] : () => q
  } }) },
  rpc: async () => ({ data: null, error: null }),
  auth: { getSession: async () => ({ data: { session: null } }) },
  storage: { from: bucket => ({
    upload: async path => { uploads.push({ bucket, path }); return { error: null } },
    remove: async p => { removed.push(...p); return {} },
    createSignedUrl: async p => ({ data: { signedUrl: 'https://signed/' + p } }) }) },
} }))
vi.mock('../src/lib/push', () => ({ notifyEvent: (...a) => pushed.push(a), badgesChanged: () => {}, callApi: async () => ({}) }))
vi.mock('../src/lib/coachBadges', () => ({ coachBadgesChanged: () => {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile, inboxId: 'coach' }) }))
import SessionThread from '../src/pages/SessionThread'
import CoachFormChecks from '../src/pages/coach/CoachFormChecks'
import FormCheckClip from '../src/pages/client/FormCheckClip'
import ClientCheckin from '../src/pages/client/ClientCheckin'
import { loomIds, withoutLoom, loomEmbed } from '../src/lib/loom'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

class FakeRecorder {
  static isTypeSupported(t) { return t === 'video/mp4' || t === 'audio/mp4' }
  constructor(s, o) { this.mimeType = o?.mimeType || ''; this.state = 'inactive' }
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob([new Uint8Array(9000)], { type: this.mimeType }) }); this.onstop?.() }
}
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(t))
const click = async b => { await act(async () => b.click()); await tick() }
async function mount(node, at = '/') {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>) })
  for (let i = 0; i < 4; i++) await tick()
  return el
}
async function record(el, label, what) {
  await click(btn(el, label)); await click(btn(el, 'Stop')); await click(btn(el, 'Send ' + what)); await tick(); await tick()
}
beforeEach(() => {
  document.body.innerHTML = ''; uploads.length = removed.length = pushed.length = 0; failInsert = null
  profile = { id: 'c1', role: 'client', full_name: 'Test Client' }
  globalThis.MediaRecorder = FakeRecorder
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
  URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {}
  HTMLMediaElement.prototype.play = () => Promise.resolve()
})
const thread = <SessionThread me="coach" clientId="c1" recipientId="c1" kind="workout" refDate="2026-12-28" title="Upper A" clientName="Test Client" />

test('Loom links are found, embedded and taken out of the text', () => {
  const t = 'Watch this https://www.loom.com/share/abc123?sid=9 then retry'
  expect(loomIds(t)).toEqual(['abc123']); expect(withoutLoom(t)).toBe('Watch this  then retry')
  expect(loomEmbed('https://loom.com/share/abc123')).toBe('https://www.loom.com/embed/abc123')
  expect(loomIds('https://youtube.com/x')).toEqual([]); expect(loomEmbed('')).toBeNull()
})
test('coach records a video on a workout: saved on that workout, client is notified', async () => {
  sb = makeSb({ session_comments: [], messages: [] })
  const el = await mount(thread)
  await record(el, '🎥 Video', 'video')
  expect(uploads[0].bucket).toBe('checkin-replies'); expect(uploads[0].path).toMatch(/^c1\/workout-2026-12-28-\d+\.mp4$/)
  expect(sb.db.session_comments[0]).toMatchObject({ client_id: 'c1', kind: 'workout', body: '🎥 Video reply', media: [{ kind: 'video' }] })
  expect(sb.db.messages[0].body).toContain('Coach comments')
  expect(pushed).toEqual([['message', { to: 'c1' }]])
  expect(el.querySelector('[data-comment] video').src).toContain('https://signed/c1/')
})
test('migration not run: the clip is cleaned up and the recording is kept for another try', async () => {
  sb = makeSb({ session_comments: [], messages: [] }); failInsert = 'session_comments'
  const el = await mount(thread)
  await record(el, '🎙 Voice', 'voice note')
  expect(removed).toHaveLength(1); expect(sb.db.messages).toHaveLength(0)
  expect(el.textContent).toContain('does not exist'); expect(btn(el, 'Send voice note')).toBeTruthy()
})
test('clients can comment but get no recorder', async () => {
  sb = makeSb({ session_comments: [] })
  const el = await mount(<SessionThread side="client" me="c1" clientId="c1" recipientId="coach" kind="workout" refDate="2026-12-28" />)
  expect(el.querySelector('[data-record-reply]')).toBeNull()
})
test('coach answers a form video with a recording; the client plays it under the clip', async () => {
  sb = makeSb({ profiles: [{ id: 'c1', full_name: 'Test Client', role: 'client', status: 'active' }], form_checks: [{ id: 'f1', client_id: 'c1', exercise_name: 'Squat', video_path: 'c1/a.mov', reviewed: false, created_at: '2026-12-28T12:00:00Z' }], form_check_comments: [], workout_logs: [] })
  const el = await mount(<CoachFormChecks />)
  await click([...el.querySelectorAll('strong')].find(x => x.textContent === 'Test Client'))
  await record(el, '🎥 Video', 'video')
  expect(sb.db.form_check_comments[0]).toMatchObject({ form_check_id: 'f1', sender_id: 'coach', media: [{ kind: 'video' }] })
  expect(sb.db.form_checks[0].reviewed).toBe(true)
  expect(pushed).toEqual([['form_check_reply', { to: 'c1', id: 'f1' }]])
  sb.db.form_check_comments.push({ id: 'l', form_check_id: 'f1', sender_id: 'coach', body: 'https://www.loom.com/share/zz9' })
  const c = await mount(<FormCheckClip item={sb.db.form_checks[0]} me="c1" />)
  expect(c.querySelector('.bubble video')).toBeTruthy()
  expect(c.querySelector('iframe').src).toBe('https://www.loom.com/embed/zz9')
})
test('client sees feedback with their own answers; a notification opens the right check-in', async () => {
  sb = makeSb({ checkins: [
    { id: 'k2', client_id: 'c1', submitted_at: '2026-12-27T12:00:00Z', form_responses: [{ label: 'Wins?', value: 'Newest win' }] },
    { id: 'k1', client_id: 'c1', submitted_at: '2026-12-20T12:00:00Z', form_responses: [{ label: 'Energy', value: '4', max: 5 }], notes: 'Rough travel', coach_feedback: 'Proud of you https://www.loom.com/share/qq1', status: 'done' }] })
  const a = await mount(<ClientCheckin />, '/app/checkin')
  expect(a.textContent).toContain('Newest win'); expect(a.textContent).not.toContain('Rough travel')
  const b = await mount(<ClientCheckin />, '/app/checkin?open=k1')
  const card = b.querySelector('#ck-k1')
  expect(card.textContent).toContain('Proud of you'); expect(card.textContent).toContain('4/5'); expect(card.textContent).toContain('Rough travel')
  expect(card.querySelector('iframe').src).toContain('qq1')
  await click(btn(card, 'Hide my answers')); expect(card.textContent).not.toContain('Rough travel')
})
