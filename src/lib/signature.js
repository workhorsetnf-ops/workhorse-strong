// Drawn signatures (Update 215). Pure helpers shared by the signature pad and tests.
// A signature is a list of strokes; each stroke is a list of {x, y} points in CSS pixels.
// What gets saved is a small PNG (black ink on transparent) as a data: URL.

export const MAX_SIGNATURE_CHARS = 200000            // ~150 KB of PNG: far more than a signature needs
export const MIN_INK = 40                            // px of line before it counts as a signature, not a tap

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/

export function isSignatureImage(s) {
  return typeof s === 'string' && s.length > 30 && s.length <= MAX_SIGNATURE_CHARS && PNG.test(s)
}

// total length of all strokes; a single dot or tap counts as nothing
export function inkLength(strokes = []) {
  let total = 0
  for (const st of strokes) for (let i = 1; i < st.length; i++) total += Math.hypot(st[i].x - st[i - 1].x, st[i].y - st[i - 1].y)
  return total
}

export const hasSignature = strokes => inkLength(strokes) >= MIN_INK

// the box around the ink, padded, so the saved image isn't mostly empty space
export function inkBounds(strokes = [], pad = 8) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const st of strokes) for (const p of st) {
    if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y
  }
  if (minX === Infinity) return null
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

// scale for the saved image: sharp (2x) but never wider than maxW pixels
export function exportScale(bounds, maxW = 640) {
  if (!bounds) return 1
  return Math.max(0.5, Math.min(2, maxW / Math.max(1, bounds.w)))
}

// draw strokes onto a 2D context, smoothed with midpoint curves
export function drawStrokes(ctx, strokes, { scale = 1, dx = 0, dy = 0, color = '#111', width = 2.6 } = {}) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width * scale
  const X = p => (p.x - dx) * scale, Y = p => (p.y - dy) * scale
  for (const st of strokes) {
    if (!st.length) continue
    if (st.length === 1) { ctx.beginPath(); ctx.arc(X(st[0]), Y(st[0]), (width * scale) / 2, 0, Math.PI * 2); ctx.fill(); continue }
    ctx.beginPath(); ctx.moveTo(X(st[0]), Y(st[0]))
    for (let i = 1; i < st.length - 1; i++) {
      const mx = (st[i].x + st[i + 1].x) / 2, my = (st[i].y + st[i + 1].y) / 2
      ctx.quadraticCurveTo(X(st[i]), Y(st[i]), (mx - dx) * scale, (my - dy) * scale)
    }
    const last = st[st.length - 1]; ctx.lineTo(X(last), Y(last)); ctx.stroke()
  }
}

// strokes -> cropped PNG data URL (null if nothing drawn or no canvas available)
export function strokesToPng(strokes, makeCanvas = () => document.createElement('canvas')) {
  if (!hasSignature(strokes)) return null
  const b = inkBounds(strokes); const s = exportScale(b)
  const c = makeCanvas(); c.width = Math.ceil(b.w * s); c.height = Math.ceil(b.h * s)
  const ctx = c.getContext && c.getContext('2d'); if (!ctx) return null
  drawStrokes(ctx, strokes, { scale: s, dx: b.x, dy: b.y })
  const url = c.toDataURL('image/png')
  return isSignatureImage(url) ? url : null
}
