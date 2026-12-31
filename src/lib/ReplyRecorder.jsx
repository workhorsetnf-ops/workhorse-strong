// Record a voice, video or screen reply, watch/listen back, then send or retake
// (Update 202).
//   audio  — mic only
//   video  — selfie camera with a live preview; on a phone, "Use a video from
//            my phone" is there for anyone who'd rather use the camera app
//   screen — Loom-style (computers only; phones can't share their screen):
//            the screen + mic, and the face cam pops out into a floating
//            bubble that sits on top of everything, so it's in the recording
//            when the whole screen is shared. Stops if they hit the browser's
//            "Stop sharing" bar.
// Update 213: in Chrome/Edge the bubble is its own little always-on-top
// window (Document Picture-in-Picture): round face cam, timer and Stop, so
// the coach can switch tabs, sites or apps and still see and stop the
// recording. Other browsers keep the plain floating video. The share picker
// opens on Entire screen, since a shared single tab stays put when you leave it.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MAX_SECONDS, MAX_UPLOAD_BYTES, VIDEO_BITRATE, SCREEN_BITRATE, pickMimeType, fmtSeconds } from './checkinMedia'

export const canShareScreen = () => {
  try { return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function' } catch { return false }
}
const canDocPip = () => { try { return typeof window !== 'undefined' && !!window.documentPictureInPicture?.requestWindow } catch { return false } }
const canPip = () => { try { return canDocPip() || !!document.pictureInPictureEnabled } catch { return false } }

export default function ReplyRecorder({ kind = 'audio', onSend, disabled }) {
  const [state, setState] = useState('idle')   // idle | setup | starting | recording | review | sending
  const [seconds, setSeconds] = useState(0)
  const [take, setTake] = useState(null)        // { blob, mime, seconds, url }
  const [err, setErr] = useState('')
  const [bubble, setBubble] = useState(false)   // face cam popped out (screen mode)
  const [pipWin, setPipWin] = useState(null)    // the floating bubble window (Chrome/Edge)
  const camStream = useRef(null)
  const live = useRef(null)
  const rec = useRef(null)
  const streams = useRef([])
  const chunks = useRef([])
  const timer = useRef(null)
  const started = useRef(0)
  const fileRef = useRef(null)
  const screen = kind === 'screen'
  const visual = kind !== 'audio'
  const max = MAX_SECONDS[kind]

  const stopStreams = () => {
    streams.current.forEach(s => s?.getTracks?.().forEach(t => t.stop()))
    streams.current = []
    camStream.current = null
    try { if (document.pictureInPictureElement) document.exitPictureInPicture?.() } catch { /* not open */ }
    try { window.documentPictureInPicture?.window?.close() } catch { /* not open */ }
    setPipWin(null)
    setBubble(false)
  }
  const clearTake = () => setTake(t => { if (t?.url) URL.revokeObjectURL(t.url); return null })
  useEffect(() => () => { clearInterval(timer.current); stopStreams(); if (take?.url) URL.revokeObjectURL(take.url) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  function showLive(s) {
    if (live.current && s) { live.current.srcObject = s; live.current.play?.().catch(() => {}) }
  }

  // screen mode, step 1: turn the face cam on so it can be popped out first
  async function setup() {
    setErr(''); clearTake(); setState('setup')
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } } })
      streams.current.push(cam)
      camStream.current = cam
      showLive(cam)
    } catch { /* no camera is fine: screen + voice only */ }
  }
  async function popBubble() {
    if (canDocPip()) {
      try {
        const w = await window.documentPictureInPicture.requestWindow({ width: 220, height: 280 })
        const b = w.document.body
        b.style.cssText = 'margin:0;background:#0b0b0b;color:#fff;font-family:system-ui,sans-serif;overflow:hidden'
        w.document.title = 'Workhorse recording'
        // closing the bubble window (its X) just puts the camera back in the page
        w.addEventListener('pagehide', () => { setPipWin(null); setBubble(false) })
        setPipWin(w); setBubble(true)
        return
      } catch { /* fall through to the plain floating video */ }
    }
    try { await live.current?.requestPictureInPicture?.(); setBubble(true) } catch { setErr('Your browser wouldn’t pop the camera out. You can still record the screen and your voice.') }
  }

  function record(s, mime, opts) {
    const mr = new MediaRecorder(s, { ...(mime ? { mimeType: mime } : {}), ...opts })
    chunks.current = []
    mr.ondataavailable = e => { if (e.data?.size) chunks.current.push(e.data) }
    mr.onstop = () => {
      clearInterval(timer.current)
      stopStreams()
      const type = mr.mimeType || mime || (visual ? 'video/webm' : 'audio/webm')
      const blob = new Blob(chunks.current, { type })
      const secs = Math.round((Date.now() - started.current) / 1000)
      if (blob.size < 500) { setErr('That recording came out empty. Try again.'); setState('idle'); return }
      setTake({ blob, mime: type, seconds: secs, url: URL.createObjectURL(blob) })
      setState('review')
    }
    rec.current = mr
    mr.start(1000)
    started.current = Date.now()
    setSeconds(0); setState('recording')
    // setInterval keeps ticking (about once a second) even while they're on another tab
    timer.current = setInterval(() => {
      const s2 = Math.round((Date.now() - started.current) / 1000)
      setSeconds(s2)
      if (s2 >= max && rec.current?.state === 'recording') rec.current.stop()
    }, 500)
  }

  async function start() {
    setErr(''); clearTake()
    if (screen) {
      // step 2: pick what to share, then record it with the mic
      let display
      try {
        // open the picker on Entire screen: a shared tab stays behind when you switch away
        display = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'monitor', frameRate: { ideal: 30 }, width: { max: 1920 }, height: { max: 1080 } },
          audio: false, monitorTypeSurfaces: 'include', selfBrowserSurface: 'include', surfaceSwitching: 'include',
        })
      } catch { setErr('Screen sharing was cancelled or blocked.'); return }
      streams.current.push(display)
      let mic = null
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); streams.current.push(mic) } catch { setErr('No microphone, so this one will be silent.') }
      const combined = new MediaStream([...display.getVideoTracks(), ...(mic ? mic.getAudioTracks() : [])])
      // browser's own "Stop sharing" button ends the recording too
      display.getVideoTracks()[0]?.addEventListener('ended', () => { if (rec.current?.state === 'recording') rec.current.stop() })
      record(combined, pickMimeType('video'), { videoBitsPerSecond: SCREEN_BITRATE, audioBitsPerSecond: 96000 })
      return
    }
    setState('starting')
    try {
      const s = await navigator.mediaDevices.getUserMedia(visual
        ? { audio: true, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } }
        : { audio: true })
      streams.current.push(s)
      if (visual) showLive(s)
      record(s, pickMimeType(kind), visual ? { videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: 96000 } : { audioBitsPerSecond: 64000 })
    } catch {
      stopStreams(); setState('idle')
      setErr(visual ? 'Couldn’t open the camera. Check that this site is allowed to use your camera and microphone.' : 'Couldn’t open the microphone. Check your browser permissions.')
    }
  }
  function stop() { if (rec.current?.state === 'recording') rec.current.stop() }
  function cancel() {
    if (rec.current?.state === 'recording') { rec.current.onstop = null; rec.current.stop() }
    clearInterval(timer.current); stopStreams(); clearTake(); setErr(''); setState('idle')
  }
  function pickFile(file) {
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) { setErr(`That video is ${Math.round(file.size / 1048576)} MB. The limit is 100 MB, so trim it or record here instead (recordings here are much smaller).`); return }
    clearTake(); setErr('')
    setTake({ blob: file, mime: file.type || 'video/mp4', seconds: null, url: URL.createObjectURL(file) })
    setState('review')
  }
  async function send() {
    if (!take) return
    setState('sending'); setErr('')
    const res = await onSend({ blob: take.blob, kind: visual ? 'video' : 'audio', source: kind, mime: take.mime, seconds: take.seconds })
    if (res?.error) { setErr(res.error.message || 'Couldn’t send it.'); setState('review'); return }
    clearTake(); setState('idle')
  }

  // the bubble window's contents: face cam, and while recording a timer + Stop
  const bubbleUi = pipWin && createPortal(
    <div data-bubble style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, height: '100vh', padding: 8, boxSizing: 'border-box' }}>
      <video muted playsInline autoPlay
        ref={el => { if (el && camStream.current && el.srcObject !== camStream.current) { el.srcObject = camStream.current; el.play?.().catch(() => {}) } }}
        style={{ width: 170, height: 170, objectFit: 'cover', borderRadius: '50%', background: '#000', transform: 'scaleX(-1)', border: `3px solid ${state === 'recording' ? '#e53935' : '#ff6a00'}` }} />
      {state === 'recording'
        ? <button type="button" onClick={stop} style={{ background: '#e53935', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>● {fmtSeconds(seconds)} · Stop</button>
        : <div style={{ fontSize: 12, color: '#aaa', textAlign: 'center', lineHeight: 1.35 }}>{state === 'setup' ? 'Go back and hit Choose screen & record' : 'Bubble ready'}</div>}
    </div>,
    pipWin.document.body)

  if (screen && !canShareScreen()) return null   // phones and tablets can't share their screen
  const label = screen ? '🖥 Screen' : visual ? '🎥 Video' : '🎙 Voice'
  const what = screen ? 'screen recording' : visual ? 'video' : 'voice note'
  if (state === 'idle') {
    return (
      <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={screen ? setup : start} data-record={kind}
          title={screen ? `Record your screen with your face in a bubble, like Loom (up to ${max / 60} min)` : `Record a ${what} (up to ${max / 60} min)`}
          style={{ padding: '7px 11px', fontSize: 13 }}>{label}</button>
        {err && <span role="alert" style={{ fontSize: 12, color: 'var(--red)', maxWidth: 260 }}>{err}</span>}
      </span>
    )
  }
  const showCam = visual && (screen ? (state === 'setup' || state === 'recording') : (state === 'starting' || state === 'recording'))
  return (
    <div data-recorder={kind} style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--steel)', borderRadius: 10, padding: 10 }}>
      {bubbleUi}
      {showCam && (
        <video ref={live} muted playsInline autoPlay
          style={screen
            ? { width: 150, height: 150, objectFit: 'cover', borderRadius: '50%', background: '#000', transform: 'scaleX(-1)', opacity: bubble ? 0.35 : 1, display: pipWin ? 'none' : undefined }
            : { width: '100%', maxWidth: 420, borderRadius: 8, background: '#000', transform: 'scaleX(-1)' }} />
      )}
      {(state === 'review' || state === 'sending') && take && (visual
        ? <video src={take.url} controls playsInline style={{ width: '100%', maxWidth: screen ? 640 : 420, borderRadius: 8, background: '#000' }} />
        : <audio src={take.url} controls style={{ width: '100%', maxWidth: 420 }} />)}
      {screen && state === 'setup' && (
        <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.45 }}>
          {canPip() ? <>Pop your camera out first. It floats on top of everything, even when you switch tabs, sites or apps{canDocPip() ? ', and you can stop the recording from the bubble' : ''}. </> : null}
          When the browser asks what to share, pick <strong>Entire screen</strong>. If you share just one tab, the recording stays on that tab when you switch away.
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {state === 'setup' && <>
          {canPip() && !bubble && <button type="button" className="btn-ghost" onClick={popBubble} style={{ padding: '7px 12px' }}>Pop out face bubble</button>}
          <button type="button" className="btn" onClick={start} style={{ padding: '7px 14px', background: 'var(--red)', color: '#fff' }}>● Choose screen & record</button>
        </>}
        {state === 'starting' && <span className="muted" style={{ fontSize: 13 }}>Starting {visual ? 'camera' : 'mic'}…</span>}
        {state === 'recording' && <>
          <button type="button" className="btn" onClick={stop} style={{ padding: '7px 14px', background: 'var(--red)', color: '#fff' }}>● {fmtSeconds(seconds)} · Stop</button>
          <span className="muted" style={{ fontSize: 12 }}>Stops on its own at {fmtSeconds(max)}</span>
        </>}
        {state === 'review' && <>
          <button type="button" className="btn" onClick={send} style={{ padding: '7px 16px', background: 'var(--blue)', color: '#04121c', fontWeight: 800 }}>Send {what}</button>
          <button type="button" className="btn-ghost" onClick={screen ? setup : start} style={{ padding: '7px 12px' }}>Retake</button>
        </>}
        {state === 'sending' && <span className="muted" style={{ fontSize: 13 }}>Uploading…</span>}
        {state !== 'sending' && <button type="button" className="btn-ghost" onClick={cancel} style={{ padding: '7px 12px', marginLeft: 'auto' }}>Cancel</button>}
      </div>
      {kind === 'video' && state !== 'recording' && state !== 'sending' && (
        <>
          <button type="button" onClick={() => fileRef.current?.click()} style={{ background: 'none', border: 0, padding: 0, color: 'var(--muted)', fontSize: 12, textDecoration: 'underline', alignSelf: 'flex-start', cursor: 'pointer' }}>Use a video from my phone instead</button>
          <input ref={fileRef} type="file" accept="video/*" hidden onChange={e => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
        </>
      )}
      {err && <span role="alert" style={{ fontSize: 12.5, color: 'var(--red)' }}>{err}</span>}
    </div>
  )
}
