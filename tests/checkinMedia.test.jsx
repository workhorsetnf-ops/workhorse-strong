// @vitest-environment jsdom
// Update 202: voice and video replies to check-ins.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { makeSb } from './helpers/fakeSupabase.js'

let sb
const uploads = []
const storage = {
  from: bucket => ({
    upload: async (path, blob, opts) => { uploads.push({ bucket, path, size: blob.size, type: opts?.contentType }); return { error: null } },
    remove: async () => ({ error: null }),
    createSignedUrl: async path => ({ data: { signedUrl: 'https://signed/' + path } }),
  }),
}
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: t => { const q = sb.from(t); return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => q) }) },
  get storage() { return storage },
} }))
const pushed = []
vi.mock('../src/lib/push', () => ({ notifyEvent: (t, x) => pushed.push([t, x]), callApi: async () => ({}) }))
vi.mock('../src/lib/coachBadges', () => ({ coachBadgesChanged: () => {} }))
vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'coach1', role: 'coach' } }) }))

import { replyPatch, pickMimeType, extFor, sendReplyMedia, isMediaLabel, MAX_UPLOAD_BYTES } from '../src/lib/checkinMedia'
import CheckinFeedCard, { needsReply } from '../src/pages/coach/CheckinFeedCard'
import ReplyMedia from '../src/lib/ReplyMedia'
import AiCheckinCard from '../src/pages/coach/AiCheckinCard'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const btn = (el, t) => [...el.querySelectorAll('button')].find(b => b.textContent.trim() === t || b.textContent.includes(t))

// ---------- helpers ----------
test('first recording counts as the reply; later ones just add on', () => {
  const v = { kind: 'video', path: 'c1/k1-1.mp4', seconds: 42 }
  expect(replyPatch({ coach_feedback: '' }, v)).toEqual({ feedback_media: [v], coach_feedback: '🎥 Video reply', status: 'done' })
  const a = { kind: 'audio', path: 'c1/k1-2.webm' }
  expect(replyPatch({ coach_feedback: 'Great week', feedback_media: [v] }, a)).toEqual({ feedback_media: [v, a] })
  expect(needsReply({ ...replyPatch({}, a) })).toBe(false)
  expect(isMediaLabel('🎙 Voice reply')).toBe(true)
  expect(isMediaLabel('Great week')).toBe(false)
})
test('records mp4 on iPhone, webm elsewhere', () => {
  expect(pickMimeType('video', t => t === 'video/mp4')).toBe('video/mp4')
  expect(pickMimeType('video', t => t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus')
  expect(pickMimeType('audio', t => t === 'audio/mp4')).toBe('audio/mp4')
  expect(pickMimeType('audio', () => false)).toBe('')
  expect(extFor('video/mp4', 'video')).toBe('mp4')
  expect(extFor('audio/mp4', 'audio')).toBe('m4a')
  expect(extFor('video/webm;codecs=vp8', 'video')).toBe('webm')
})
test('sendReplyMedia: uploads under the client\'s folder and saves on the check-in', async () => {
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', coach_feedback: null, status: 'pending', feedback_media: [] }] })
  uploads.length = 0
  const blob = new Blob([new Uint8Array(4000)], { type: 'video/mp4' })
  const res = await sendReplyMedia(await import('../src/lib/supabase').then(m => m.supabase), sb.db.checkins[0], { blob, kind: 'video', mime: 'video/mp4', seconds: 61 })
  expect(res.error).toBeUndefined()
  expect(uploads[0]).toMatchObject({ bucket: 'checkin-replies', type: 'video/mp4' })
  expect(uploads[0].path).toMatch(/^c1\/k1-\d+\.mp4$/)
  expect(sb.db.checkins[0]).toMatchObject({ coach_feedback: '🎥 Video reply', status: 'done' })
  expect(sb.db.checkins[0].feedback_media[0]).toMatchObject({ kind: 'video', seconds: 61 })
})
test('sendReplyMedia refuses empty and oversized files', async () => {
  const s = (await import('../src/lib/supabase')).supabase
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1' }] })
  expect((await sendReplyMedia(s, sb.db.checkins[0], { blob: new Blob([]), kind: 'audio' })).error.message).toMatch(/empty/)
  const big = { size: MAX_UPLOAD_BYTES + 1, type: 'video/mp4' }
  expect((await sendReplyMedia(s, sb.db.checkins[0], { blob: big, kind: 'video' })).error.message).toMatch(/100 MB/)
})

// ---------- on screen: record a video on the check-in card ----------
class FakeRecorder {
  static isTypeSupported(t) { return t === 'video/mp4' || t === 'audio/mp4' }
  constructor(stream, opts) { this.mimeType = opts?.mimeType || ''; this.state = 'inactive'; FakeRecorder.last = this }
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob([new Uint8Array(9000)], { type: this.mimeType }) }); this.onstop?.() }
}
beforeEach(() => {
  document.body.innerHTML = ''; pushed.length = 0; uploads.length = 0
  globalThis.MediaRecorder = FakeRecorder
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
  globalThis.URL.createObjectURL = () => 'blob:take'; globalThis.URL.revokeObjectURL = () => {}
  HTMLMediaElement.prototype.play = () => Promise.resolve()
})

test('coach records a video reply on the check-in card: review, send, client gets it on the check-in', async () => {
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', submitted_at: '2026-11-28T15:00:00', coach_feedback: '', feedback_media: [], form_responses: [] }], messages: [], ai_replies: [] })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CheckinFeedCard c={sb.db.checkins[0]} client={{ id: 'c1', full_name: 'Devin Rintelmann' }} me="coach1" onChanged={() => {}} /></MemoryRouter>) })
  expect(el.textContent).toContain('Needs reply')

  await act(async () => btn(el, '🎥 Video').click()); await tick()
  expect(el.querySelector('[data-recorder="video"] video')).toBeTruthy()      // live selfie preview
  await act(async () => btn(el, 'Stop').click()); await tick()
  expect(btn(el, 'Retake')).toBeTruthy()                                       // watch it back first
  await act(async () => btn(el, 'Send video').click()); for (let i = 0; i < 4; i++) await tick()

  expect(uploads[0].path).toMatch(/^c1\/k1-\d+\.mp4$/)
  expect(sb.db.checkins[0]).toMatchObject({ coach_feedback: '🎥 Video reply', status: 'done' })
  expect(sb.db.messages).toEqual([])                                           // on the check-in, not lost in Messages
  expect(pushed).toContainEqual(['checkin_reply', { to: 'c1', checkin: 'k1' }])
  expect(el.textContent).toContain('Replied')
  expect(el.textContent).toContain('Devin sees it under their check-in')
  expect(el.querySelector('[data-reply-media="video"] video').getAttribute('src')).toMatch(/^https:\/\/signed\/c1\//)
})

test('voice note after a written reply adds on and keeps the text', async () => {
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', submitted_at: '2026-11-28T15:00:00', coach_feedback: 'Big week.', status: 'done', feedback_media: [], form_responses: [] }], messages: [], ai_replies: [] })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CheckinFeedCard c={sb.db.checkins[0]} client={{ id: 'c1', full_name: 'Devin R' }} me="coach1" /></MemoryRouter>) })
  await act(async () => btn(el, '🎙 Voice').click()); await tick()
  await act(async () => btn(el, 'Stop').click()); await tick()
  await act(async () => btn(el, 'Send voice note').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.checkins[0].coach_feedback).toBe('Big week.')
  expect(sb.db.checkins[0].feedback_media).toHaveLength(1)
  expect(el.querySelector('[data-reply]').textContent).toContain('Big week.')
  expect(el.querySelector('[data-reply-media="audio"] audio')).toBeTruthy()
})

test('no camera permission: says so instead of failing silently', async () => {
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { throw new Error('denied') } } })
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', submitted_at: '2026-11-28T15:00:00', coach_feedback: '', form_responses: [] }], messages: [] })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CheckinFeedCard c={sb.db.checkins[0]} client={{ id: 'c1', full_name: 'Devin R' }} me="coach1" /></MemoryRouter>) })
  await act(async () => btn(el, '🎥 Video').click()); await tick()
  expect(el.textContent).toContain('Couldn’t open the camera')
})

test('client side: replies play from signed links', async () => {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<ReplyMedia items={[{ kind: 'audio', path: 'c1/a.m4a', seconds: 75 }, { kind: 'video', path: 'c1/v.mp4' }]} />) }); await tick()
  expect(el.textContent).toContain('Voice note · 1:15')
  expect(el.querySelector('audio').getAttribute('src')).toBe('https://signed/c1/a.m4a')
  expect(el.querySelector('video').getAttribute('src')).toBe('https://signed/c1/v.mp4')
})

// ---------- screen recording, Loom-style ----------
function fakeTrack() {
  const t = { listeners: {}, stop() {}, addEventListener(e, f) { this.listeners[e] = f } }
  return t
}
function fakeStream(tracks) { return { getTracks: () => tracks, getVideoTracks: () => tracks.filter(t => t.v), getAudioTracks: () => tracks.filter(t => t.a) } }
async function mountCard(row) {
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', submitted_at: '2026-11-28T15:00:00', coach_feedback: '', feedback_media: [], form_responses: [], ...row }], messages: [], ai_replies: [] })
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<MemoryRouter><CheckinFeedCard c={sb.db.checkins[0]} client={{ id: 'c1', full_name: 'Devin R' }} me="coach1" /></MemoryRouter>) })
  return el
}

test('screen: face bubble pops out, pick a screen, browser "Stop sharing" ends it, sends as a screen recording', async () => {
  const screenTrack = { ...fakeTrack(), v: true }
  let pipped = false
  globalThis.MediaStream = class { constructor(tracks) { this.tracks = tracks } getTracks() { return this.tracks } }
  Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true })
  HTMLVideoElement.prototype.requestPictureInPicture = async function () { pipped = true; return {} }
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async c => fakeStream(c.video ? [{ ...fakeTrack(), v: true }] : [{ ...fakeTrack(), a: true }]),
    getDisplayMedia: async () => fakeStream([screenTrack]),
  } })
  const el = await mountCard()
  await act(async () => btn(el, '🖥 Screen').click()); await tick()
  expect(el.textContent).toContain('Entire screen')
  await act(async () => btn(el, 'Pop out face bubble').click()); await tick()
  expect(pipped).toBe(true)
  await act(async () => btn(el, 'Choose screen & record').click()); await tick()
  // the recording gets the screen video and the mic, not the camera (that's in the bubble)
  const rec = FakeRecorder.last
  expect(rec.mimeType).toBe('video/mp4')
  await act(async () => screenTrack.listeners.ended()); await tick()          // browser's own Stop sharing bar
  await act(async () => btn(el, 'Send screen recording').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.checkins[0].feedback_media[0]).toMatchObject({ kind: 'video', source: 'screen' })
  expect(sb.db.checkins[0].coach_feedback).toBe('🎥 Video reply')
  expect(el.textContent).toContain('Screen recording sent')
  expect(el.querySelector('[data-reply-media]').textContent).toContain('🖥 Screen recording')
})

test('screen button is hidden where screen sharing isn\'t possible (phones)', async () => {
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => fakeStream([]) } })
  const el = await mountCard()
  expect(btn(el, '🎥 Video')).toBeTruthy()
  expect(btn(el, '🖥 Screen')).toBeFalsy()
})

test('Week review page: record a voice reply under the AI draft', async () => {
  sb = makeSb({ checkins: [{ id: 'k1', client_id: 'c1', coach_feedback: null, feedback_media: [] }], ai_replies: [], coach_voice: [] })
  let saved = null
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<AiCheckinCard profile={{ id: 'c1', full_name: 'Devin R' }} review={{}} checkin={sb.db.checkins[0]} weekStart="2026-11-23" onFeedbackSaved={fb => { saved = fb }} />) })
  expect(el.querySelector('[data-record-reply]')).toBeTruthy()
  await act(async () => btn(el, '🎙 Voice').click()); await tick()
  await act(async () => btn(el, 'Stop').click()); await tick()
  await act(async () => btn(el, 'Send voice note').click()); for (let i = 0; i < 4; i++) await tick()
  expect(sb.db.checkins[0]).toMatchObject({ coach_feedback: '🎙 Voice reply', status: 'done' })
  expect(saved).toBe('🎙 Voice reply')
  expect(el.textContent).toContain('Voice note sent')
})
