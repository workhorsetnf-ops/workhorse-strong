import { NavLink } from 'react-router-dom'

// Trends · My week · Daily log — the three Progress screens (Update 221).
export default function ProgressTabs() {
  const tabs = [['/app/trends', 'Trends'], ['/app/overview', 'My week'], ['/app/progress', 'Daily log']]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4, background: 'var(--coal)', border: '1px solid var(--line)', borderRadius: 10, padding: 4 }}>
      {tabs.map(([to, label]) => (
        <NavLink key={to} to={to} end
          style={({ isActive }) => ({ textAlign: 'center', padding: '10px 4px', borderRadius: 7, fontSize: 14, fontWeight: 800, textDecoration: 'none',
            background: isActive ? 'var(--orange)' : 'transparent', color: isActive ? '#000' : 'var(--muted)' })}>{label}</NavLink>
      ))}
    </div>
  )
}
