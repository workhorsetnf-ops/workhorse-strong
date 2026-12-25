// One tappable row under "Your Daily Rx" (Update 221): closed it's an icon and a
// name, open it shows what's inside. Workout, Lifestyle, Check In and Rest Day
// all use it, so Home reads the same from top to bottom.
import { Fragment, useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'

export default function RxCard({ icon: Icon, title, sub, pill, done, color = 'var(--orange-hot)', defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', minHeight: 74, padding: '14px 16px', background: 'none', color: 'inherit', textAlign: 'left', font: 'inherit' }}>
        <Icon size={26} color={color} style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ display: 'block', fontSize: 20, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{String(title).split('/').map((part, i) => <Fragment key={i}>{i > 0 && <>/<wbr /></>}{part}</Fragment>)}</strong>
          {sub && <span className="muted" style={{ display: 'block', fontSize: 13.5, marginTop: 2 }}>{sub}</span>}
        </span>
        {pill && <span style={{ flexShrink: 0, padding: '4px 11px', borderRadius: 14, fontSize: 13, fontWeight: 800, background: done ? 'rgba(76,175,109,0.16)' : 'var(--steel)', color: done ? 'var(--green)' : 'var(--muted)' }}>{pill}</span>}
        <ChevronDown size={20} color="var(--muted)" aria-hidden="true" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </button>
      {open && <div id={id} style={{ padding: '2px 16px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>}
    </section>
  )
}
