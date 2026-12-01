// Record a voice or video reply, watch/listen back, then send or retake
// (Update 202). Video shows a live selfie preview while recording and stops on
// its own at the time limit. On a phone, "Use a video from my phone" is there
// for anyone who'd rather film with the camera app.
import { useEffect, useRef, useState } from 'react'
import { MAX_SECONDS, MAX_UPLOAD_BYTES, VIDEO_BITRATE, pickMimeType, fmtSeconds } from './checkinMedia'

export default function ReplyRecorder({ kind = 'audio', onSend, disabled }) {
  const [state, setState] = useState('idle')   // idle | starting | recording | review | sending
  const [seconds, setSeconds] = useState(0)
  const [take, setTake] = useState(null)        // { blob, mime, seconds, url }
  const [err, setErr] = useState('')
  const live = useRef(null)
  const rec = useRef(null)
  const stream = useRef(null)
  const chunks = useRef([])
  const timer = useRef(null)
  const started = useRef(0)
  const fileRef = useRef(null)
  const max = MAX_SECONDS[kind]
  const video = kind === 'video'

  const stopStream = () => { stream.current?.getTracks().forEach(t => t.stop()); stream.current = null }
  const clearTake = () => setTake(t => { if (t?.url) URL.revokeObjectURL(t.url); return null })
  useEffect(() => () => { clearInterval(timer.current); stopStream(); if (take?.url) URL.revokeObjectURL(take.url) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    setErr(''); clearTake(); setState('starting')
    try {
      const s = await navigator.mediaDevices.getUserMedia(video
        ? { audio: true, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } }
        : { audio: true })
      stream.current = s
      if (video && live.current) { live.current.srcObject = s; live.current.play?.().catch(() => {}) }
      const mime = pickMimeType(kind)
      const opts = { ...(mime ? { mimeType: mime } : {}), ...(video ? { videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: 96000 } : { audioBitsPerSecond: 64000 }) }
      const mr = new MediaRecorder(s, opts)
      chunks.current = []
      mr.ondataavailable = e => { if (e.data?.size) chunks.current.push(e.data) }
      mr.onstop = () => {
        clearInterval(timer.current)
        stopStream()
        const type = mr.mimeType || mime || (video ? 'video/webm' : 'audio/webm')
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
      timer.current = setInterval(() => {
        const s2 = Math.round((Date.now() - started.current) / 1000)
        setSeconds(s2)
        if (s2 >= max && rec.current?.state === 'recording') rec.current.stop()
      }, 500)
    } catch {
      stopStream(); setState('idle')
      setErr(video ? 'Couldn’t open the camera. Check that this site is allowed to use your camera and microphone.' : 'Couldn’t open the microphone. Check your browser permissions.')
    }
  }
  function stop() { if (rec.current?.state === 'recording') rec.current.stop() }
  function cancel() { if (rec.current?.state === 'recording') { rec.current.onstop = null; rec.current.stop() } clearInterval(timer.current); stopStream(); clearTake(); setErr(''); setState('idle') }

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
    const res = await onSend({ blob: take.blob, kind, mime: take.mime, seconds: take.seconds })
    if (res?.error) { setErr(res.error.message || 'Couldn’t send it.'); setState('review'); return }
    clearTake(); setState('idle')
  }

  const label = video ? '🎥 Video' : '🎙 Voice'
  if (state === 'idle') {
    return (
      <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={start} data-record={kind}
          title={video ? `Record a video reply (up to ${max / 60} min)` : `Record a voice reply (up to ${max / 60} min)`} style={{ padding: '7px 11px', fontSize: 13 }}>{label}</button>
        {err && <span role="alert" style={{ fontSize: 12, color: 'var(--red)', maxWidth: 260 }}>{err}</span>}
      </span>
    )
  }
  return (
    <div data-recorder={kind} style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--steel)', borderRadius: 10, padding: 10 }}>
      {video && state !== 'review' && state !== 'sending' && (
        <video ref={live} muted playsInline autoPlay style={{ width: '100%', maxWidth: 420, borderRadius: 8, background: '#000', transform: 'scaleX(-1)' }} />
      )}
      {(state === 'review' || state === 'sending') && take && (video
        ? <video src={take.url} controls playsInline style={{ width: '100%', maxWidth: 420, borderRadius: 8, background: '#000' }} />
        : <audio src={take.url} controls style={{ width: '100%', maxWidth: 420 }} />)}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {state === 'starting' && <span className="muted" style={{ fontSize: 13 }}>Starting {video ? 'camera' : 'mic'}…</span>}
        {state === 'recording' && <>
          <button type="button" className="btn" onClick={stop} style={{ padding: '7px 14px', background: 'var(--red)' }}>● {fmtSeconds(seconds)} · Stop</button>
          <span className="muted" style={{ fontSize: 12 }}>Stops on its own at {fmtSeconds(max)}</span>
        </>}
        {state === 'review' && <>
          <button type="button" className="btn" onClick={send} style={{ padding: '7px 16px', background: 'var(--blue)', color: '#04121c', fontWeight: 800 }}>Send {video ? 'video' : 'voice note'}</button>
          <button type="button" className="btn-ghost" onClick={start} style={{ padding: '7px 12px' }}>Retake</button>
        </>}
        {state === 'sending' && <span className="muted" style={{ fontSize: 13 }}>Uploading…</span>}
        {state !== 'sending' && <button type="button" className="btn-ghost" onClick={cancel} style={{ padding: '7px 12px', marginLeft: 'auto' }}>Cancel</button>}
      </div>
      {video && state !== 'recording' && state !== 'sending' && (
        <>
          <button type="button" onClick={() => fileRef.current?.click()} style={{ background: 'none', border: 0, padding: 0, color: 'var(--muted)', fontSize: 12, textDecoration: 'underline', alignSelf: 'flex-start', cursor: 'pointer' }}>Use a video from my phone instead</button>
          <input ref={fileRef} type="file" accept="video/*" hidden onChange={e => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
        </>
      )}
      {err && <span role="alert" style={{ fontSize: 12.5, color: 'var(--red)' }}>{err}</span>}
    </div>
  )
}
