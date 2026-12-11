// @vitest-environment jsdom
// Drawn signatures + coach countersignature on contracts (Update 215).
import { test, expect, vi, beforeAll } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { isSignatureImage, inkLength, hasSignature, inkBounds, exportScale, strokesToPng, MIN_INK, MAX_SIGNATURE_CHARS } from '../src/lib/signature'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const rpcCalls = []
vi.mock('../src/lib/supabase', () => ({ supabase: {
  from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ order: async () => ({ data: [] }) }) }) }) }),
  rpc: async (name, args) => { rpcCalls.push([name, args]); return { data: null, error: null } },
} }))
vi.mock('../src/lib/push', () => ({ callApi: async () => ({}) }))
import SignaturePad from '../src/components/SignaturePad'
import { ContractGate } from '../src/pages/client/Onboarding'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const ctxCalls = []
beforeAll(() => {
  // jsdom has no canvas: a recording stand-in is enough to check the drawing and export path
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => ctxCalls.push([k, ...a])), set: (o, k, v) => { o[k] = v; return true } })
  HTMLCanvasElement.prototype.getContext = () => ctx
  HTMLCanvasElement.prototype.toDataURL = () => PNG
})

const line = (x0, y0, x1, y1, n = 10) => Array.from({ length: n + 1 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / n, y: y0 + ((y1 - y0) * i) / n }))

// ---------- helpers
test('only a real PNG data URL of sane size counts as a signature image', () => {
  expect(isSignatureImage(PNG)).toBe(true)
  expect(isSignatureImage('data:image/jpeg;base64,AAAA')).toBe(false)
  expect(isSignatureImage('data:image/png;base64,<script>')).toBe(false)
  expect(isSignatureImage('javascript:alert(1)')).toBe(false)
  expect(isSignatureImage(null)).toBe(false)
  expect(isSignatureImage('data:image/png;base64,' + 'A'.repeat(MAX_SIGNATURE_CHARS))).toBe(false)
})
test('a tap or tiny scribble is not a signature; a real stroke is', () => {
  expect(inkLength([[{ x: 5, y: 5 }]])).toBe(0)
  expect(hasSignature([[{ x: 5, y: 5 }]])).toBe(false)
  expect(hasSignature([line(0, 0, 20, 0)])).toBe(false)
  expect(inkLength([line(0, 0, 30, 0), line(0, 10, 0, 40)])).toBeCloseTo(60)
  expect(hasSignature([line(0, 0, MIN_INK, 0)])).toBe(true)
})
test('saved image is cropped to the ink, sharp but capped in width', () => {
  expect(inkBounds([])).toBe(null)
  expect(inkBounds([line(50, 40, 150, 60)], 8)).toEqual({ x: 42, y: 32, w: 116, h: 36 })
  expect(exportScale({ w: 100 })).toBe(2)
  expect(exportScale({ w: 640 })).toBe(1)
  expect(exportScale({ w: 4000 })).toBe(0.5)
  let made
  const url = strokesToPng([line(50, 40, 150, 60)], () => (made = document.createElement('canvas')))
  expect(url).toBe(PNG)
  expect([made.width, made.height]).toEqual([232, 72])
  expect(strokesToPng([[{ x: 1, y: 1 }]])).toBe(null)
})

// ---------- the pad
async function mount(node) {
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => createRoot(el).render(node))
  return el
}
async function draw(canvas, pts) {
  const fire = (type, p) => canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y }))
  await act(async () => { fire('pointerdown', pts[0]); for (const p of pts.slice(1)) fire('pointermove', p); fire('pointerup', pts[pts.length - 1]) })
}

test('pad: drawing reports a PNG, a tap reports nothing, Clear resets', async () => {
  const seen = []
  const el = await mount(<SignaturePad onChange={v => seen.push(v)} />)
  const canvas = el.querySelector('[data-testid="signature-pad"]')
  expect(canvas.style.touchAction).toBe('none')                  // finger draws instead of scrolling the page
  expect(el.textContent).toContain('Sign here')
  await draw(canvas, [{ x: 10, y: 10 }])
  expect(seen.at(-1)).toBe(null)
  await draw(canvas, line(10, 50, 200, 80))
  expect(seen.at(-1)).toBe(PNG)
  expect(el.textContent).not.toContain('Sign here')
  expect(ctxCalls.some(c => c[0] === 'quadraticCurveTo')).toBe(true)
  await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === 'Clear').click())
  expect(seen.at(-1)).toBe(null)
  expect(el.textContent).toContain('Sign here')
})

// ---------- onboarding gate
test('new client must draw a signature before signing; the drawing goes with the signature', async () => {
  rpcCalls.length = 0
  const onSigned = vi.fn()
  const contracts = [{ id: 'k1', title: 'Coaching Agreement', body: 'Terms…' }]
  const el = await mount(<ContractGate contracts={contracts} profile={{ id: 'c1', full_name: 'Jay Lethal' }} onSigned={onSigned} />)
  const signBtn = () => [...el.querySelectorAll('button')].find(b => b.textContent.startsWith('Sign and continue'))
  await act(async () => { el.querySelector('input[type="checkbox"]').click() })
  await act(async () => signBtn().click())
  expect(el.textContent).toContain('Draw your signature')
  expect(rpcCalls).toHaveLength(0)
  await draw(el.querySelector('[data-testid="signature-pad"]'), line(10, 50, 200, 80))
  await act(async () => signBtn().click())
  expect(rpcCalls).toEqual([['sign_contract', { target_contract_id: 'k1', signer_name: 'Jay Lethal', signer_image: PNG }]])
  expect(onSigned).toHaveBeenCalled()
})
