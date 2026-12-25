import { NavLink } from 'react-router-dom'

// Macros · Food Log · Meal Plan · Shopping
export default function NutritionTabs() {
  const tabs = [['/app/nutrition', 'Macros'], ['/app/nutrition/log', 'Food log'], ['/app/nutrition/plan', 'Meal plan'], ['/app/nutrition/shopping', 'Shop']]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, background: 'var(--coal)', border: '1px solid var(--line)', borderRadius: 10, padding: 4 }}>
      {tabs.map(([to, label]) => (
        <NavLink key={to} to={to} end
          style={({ isActive }) => ({ textAlign: 'center', padding: '10px 2px', borderRadius: 7, fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap', textDecoration: 'none',
            background: isActive ? 'var(--orange)' : 'transparent', color: isActive ? '#000' : 'var(--muted)' })}>{label}</NavLink>
      ))}
    </div>
  )
}
