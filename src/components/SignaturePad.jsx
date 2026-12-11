// Draw-your-signature box (Update 215). Finger, stylus or mouse.
// Calls onChange(pngDataUrl) after each stroke, or onChange(null) when it's cleared / too small to count.
import { useEffect, useRef, useState } from 'react'
import { drawStrokes, hasSignature, strokesToPng } from '../lib/signature'

export default function SignaturePad({ onChange, height = 170, hint = 'Sign here with your finger or mouse' }) {
  const canvasRef = useRef(null)
  const strokes = useRef([])
  const drawing = useRef(null)
  const [empty, setEmpty] = useState(true)

  function redraw() {
    const c = canvasRef.current; if (!c) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth || 300
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(height * dpr) }
    const ctx = c.getContext && c.getContext('2d'); if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height)
    drawStrokes(ctx, strokes.current, { scale: dpr })
  }

  useEffect(() => {
    redraw()
    if (typeof ResizeObserver === 'undefined' || !canvasRef.current) return
    const ro = new ResizeObserver(() => redraw())   // phone rotated / panel resized: keep the ink, re-fit the canvas
    ro.observe(canvasRef.current)
    return () => ro.disconnect()
  }, [])

  const point = e => { const r = canvasRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }

  function down(e) {
    e.preventDefault()
    try { canvasRef.current.setPointerCapture(e.pointerId) } catch { /* old browsers */ }
    drawing.current = [point(e)]; strokes.current.push(drawing.current); redraw()
  }
  function move(e) {
    if (!drawing.current) return
    e.preventDefault(); drawing.current.push(point(e)); redraw()
  }
  function up() {
    if (!drawing.current) return
    drawing.current = null
    const ok = hasSignature(strokes.current)
    setEmpty(!strokes.current.length)
    onChange?.(ok ? strokesToPng(strokes.current) : null)
  }
  function clear() { strokes.current = []; drawing.current = null; setEmpty(true); redraw(); onChange?.(null) }

  return (
    <div style={{ position: 'relative', background: '#fff', borderRadius: 10, border: '1px solid var(--line, #ccc)', overflow: 'hidden' }}>
      <canvas ref={canvasRef} aria-label="Signature pad" data-testid="signature-pad"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
        style={{ display: 'block', width: '100%', height, touchAction: 'none', cursor: 'crosshair' }} />
      <div style={{ position: 'absolute', left: 16, right: 16, bottom: 34, borderBottom: '1.5px solid #bbb', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', left: 16, bottom: 36, color: '#999', fontSize: 18, pointerEvents: 'none' }}>✕</div>
      {empty && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#999', fontSize: 14, pointerEvents: 'none' }}>{hint}</div>}
      <button type="button" onClick={clear} style={{ position: 'absolute', top: 8, right: 8, background: '#f1f1f1', color: '#333', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Clear</button>
    </div>
  )
}
