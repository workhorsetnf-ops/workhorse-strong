import { Link } from 'react-router-dom'
import { EFFORT } from '../../lib/clientRx'

// Activity feed card body, CoachRx-style (Update 190): client effort, duration,
// and a 7-day load trend (weight × reps per day) ending on the session's day.
export function WorkoutStats({ w, clientId, date }) {
  const e = w.effort ? EFFORT[w.effort] : null
  const top = Math.max(1, ...w.trend.map(p => p.value))
  return (
    <div data-workout-stats style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div style={{ background: 'var(--steel)', borderRadius: 10, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 8 }}>
          {e ? <>
            <span style={{ width: 32, height: 32, borderRadius: 16, border: `2px solid ${e.color}`, color: e.color, display: 'grid', placeItems: 'center', fontWeight: 900 }}>{w.effort}</span>
            <span style={{ lineHeight: 1.15 }}><strong style={{ fontSize: 12.5, display: 'block' }}>{e.label}</strong><span className="muted" style={{ fontSize: 11.5 }}>{e.sub}</span></span>
          </> : <span className="muted" style={{ fontSize: 12 }}>No effort rating</span>}
        </div>
        <div style={{ background: 'var(--steel)', borderRadius: 10, padding: '8px 10px', textAlign: 'center' }}>
          <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{w.minutes || '–'}</div>
          <div className="muted" style={{ fontSize: 11.5 }}>Minutes</div>
        </div>
      </div>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', color: 'var(--muted)', marginBottom: 4 }}>
          <span>LOAD TREND · 7 DAY</span>
          <Link to={`/coach/day/${clientId}${date ? '?date=' + date : ''}`} style={{ color: 'var(--orange-hot)', textDecoration: 'none' }}>DAY VIEW →</Link>
        </div>
        <div aria-label="Load trend" style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 40, background: 'var(--steel)', borderRadius: 8, padding: '6px 8px' }}>
          {/* brand orange, newest day brightest (white bars were too loud) */}
          {w.trend.map((p, i) => (
            <span key={p.date} data-bar-day={p.date} title={`${p.date}: ${Math.round(p.value).toLocaleString()} lb moved`}
              style={{ flex: 1, height: p.value ? `${Math.max(12, (p.value / top) * 100)}%` : 2, borderRadius: 2,
                background: !p.value ? 'var(--line)' : i === w.trend.length - 1 ? 'var(--orange-hot)' : 'rgba(255, 122, 51, 0.5)' }} />
          ))}
        </div>
      </div>
    </div>
  )
}
