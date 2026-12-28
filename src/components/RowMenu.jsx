// ⋮ menu for a table row (Update 235). It's placed against the button on screen,
// so a scrolling or rounded table can't cut it off, and opens upward near the bottom.
// items: [{ label, onClick, danger?, disabled? }] — falsy entries are skipped.
import { useEffect, useRef, useState } from 'react'
import { MoreVertical } from 'lucide-react'

export default function RowMenu({ label, items, width = 210, button, className = 'cs-icon' }) {
  const [at, setAt] = useState(null)
  const wrap = useRef(null)
  const list = items.filter(Boolean)
  useEffect(() => {
    if (!at) return
    const out = e => { if (!wrap.current?.contains(e.target)) setAt(null) }
    const esc = e => { if (e.key === 'Escape') setAt(null) }
    const shut = () => setAt(null)
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc)
    window.addEventListener('scroll', shut, true); window.addEventListener('resize', shut)
    return () => {
      document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', shut, true); window.removeEventListener('resize', shut)
    }
  }, [at])
  function toggle(e) {
    if (at) return setAt(null)
    const r = e.currentTarget.getBoundingClientRect(), tall = list.length * 46 + 8
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
    setAt(r.bottom + tall > window.innerHeight && r.top > tall ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
  }
  return (
    <span ref={wrap} style={{ display: 'inline-flex' }}>
      <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={!!at} onClick={toggle}>{button || <MoreVertical size={18} />}</button>
      {at && (
        <span className="dd-panel rx-rowmenu" role="menu" aria-label={label} style={{ position: 'fixed', right: 'auto', width, top: 'auto', ...at }}>
          {list.map(i => (
            <button key={i.label} type="button" role="menuitem" className="dd-row" disabled={i.disabled} style={i.danger ? { color: 'var(--red)' } : undefined}
              onClick={() => { setAt(null); i.onClick() }}>{i.label}</button>
          ))}
        </span>
      )}
    </span>
  )
}
