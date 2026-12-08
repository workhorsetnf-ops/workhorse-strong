// @vitest-environment jsdom
// Update 213: the screen-recording face bubble floats in its own window, with Stop.
import { test, expect, vi, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import ReplyRecorder from '../src/lib/ReplyRecorder'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const track = () => ({ stop: vi.fn(), addEventListener: vi.fn() })
const stream = () => { const t = track(); return { getTracks: () => [t], getVideoTracks: () => [t], getAudioTracks: () => [t] } }
let pip, displayArgs
beforeEach(() => {
  pip = null; displayArgs = null
  const pipDoc = document.implementation.createHTMLDocument('pip')
  window.documentPictureInPicture = {
    requestWindow: vi.fn(async () => {
      pip = { document: pipDoc, listeners: {}, addEventListener(e, f) { this.listeners[e] = f }, close: vi.fn(function () { this.listeners.pagehide?.() }) }
      window.documentPictureInPicture.window = pip
      return pip
    }),
  }
  globalThis.MediaStream = class { constructor(t) { this.t = t } getTracks() { return this.t } }
  globalThis.MediaRecorder = class {
    constructor() { this.state = 'inactive'; this.mimeType = 'video/webm' }
    static isTypeSupported() { return true }
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['x'.repeat(1000)]) }); this.onstop?.() }
  }
  globalThis.URL.createObjectURL = () => 'blob:x'; globalThis.URL.revokeObjectURL = () => {}
  HTMLMediaElement.prototype.play = () => Promise.resolve()
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: vi.fn(async () => stream()),
    getDisplayMedia: vi.fn(async a => { displayArgs = a; return stream() }),
  } })
})

const click = async el => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
const btn = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(text))

test('bubble pops into its own window, records, and stops from the bubble', async () => {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<ReplyRecorder kind="screen" onSend={() => ({})} />) })
  await click(btn(host, 'Screen'))
  await click(btn(host, 'Pop out face bubble'))
  expect(window.documentPictureInPicture.requestWindow).toHaveBeenCalled()
  const body = pip.document.body
  expect(body.querySelector('[data-bubble] video')).toBeTruthy()
  expect(body.textContent).toContain('Choose screen & record')

  await click(btn(host, 'Choose screen & record'))
  expect(displayArgs.video.displaySurface).toBe('monitor')
  const stopInBubble = btn(body, 'Stop')
  expect(stopInBubble).toBeTruthy()           // timer + Stop live in the floating bubble

  await click(stopInBubble)                    // stopping from the bubble ends the recording
  expect(btn(host, 'Send screen recording')).toBeTruthy()
  expect(pip.close).toHaveBeenCalled()         // and the bubble window closes itself
  act(() => root.unmount())
})

test('browsers without the bubble window still use the plain floating video', async () => {
  delete window.documentPictureInPicture
  Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true })
  HTMLVideoElement.prototype.requestPictureInPicture = vi.fn(async () => ({}))
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<ReplyRecorder kind="screen" onSend={() => ({})} />) })
  await click(btn(host, 'Screen'))
  await click(btn(host, 'Pop out face bubble'))
  expect(HTMLVideoElement.prototype.requestPictureInPicture).toHaveBeenCalled()
  act(() => root.unmount())
})
