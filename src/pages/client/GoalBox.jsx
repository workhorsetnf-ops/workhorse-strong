// "Protein ◎ 146g / Enter your result" (Update 221): one number, its target, one box.
import { Lock, Target } from 'lucide-react'

export default function GoalBox({ label, target, unit = '', value, onChange, locked, mode = 'numeric', hint }) {
  const goal = target ? `${Number(target).toLocaleString()}${unit}` : null
  return (
    <div style={{ background: 'var(--coal)', border: '1px solid var(--line)', borderRadius: 12, padding: '14px 16px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <strong style={{ fontSize: 18 }}>{label}{hint && <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}> {hint}</span>}</strong>
        {goal && <span aria-label={`Target ${goal}`} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 16, color: 'var(--muted)', whiteSpace: 'nowrap' }}><Target size={17} color="var(--orange-hot)" /> {goal}</span>}
      </div>
      {locked
        ? <div data-locked={label} style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--steel)', borderRadius: 8, padding: '14px 16px', minHeight: 55, fontSize: 18, fontWeight: 700 }}>
            <Lock size={17} color="var(--muted)" /> {value || <span className="muted" style={{ fontSize: 15 }}>Adds up from your macros</span>}
          </div>
        : <input aria-label={label} inputMode={mode} placeholder="Enter your result" value={value} onChange={e => onChange(e.target.value)} />}
    </div>
  )
}
