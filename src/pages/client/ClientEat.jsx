// Eat tab (Update 221): the day's macros first, with the food log, meal plan and
// shopping list one tap away. The full food log (search, photo, barcode, saved
// meals, weekly totals) is unchanged at /app/nutrition/log.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronRight, Search, ShoppingCart, Utensils } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import MacroBoxes, { useDayMacros } from './MacroBoxes'
import SelfAdjustCard from './SelfAdjustCard'
import { NutritionGuideCard } from './ClientNutritionGuide'

function Tile({ to, icon: Icon, label, sub }) {
  return (
    <Link to={to} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 16, color: 'inherit' }}>
      <Icon size={24} color="var(--orange-hot)" />
      <strong style={{ fontSize: 18, lineHeight: 1.2 }}>{label}</strong>
      <span className="muted" style={{ fontSize: 13.5, lineHeight: 1.35 }}>{sub}</span>
    </Link>
  )
}

export default function ClientEat() {
  const { profile } = useAuth()
  const today = localDateStr()
  const [day, setDay] = useState(today)
  const macros = useDayMacros(profile, day)
  const [state, setState] = useState('')   // '', 'saving', 'saved', or an error
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))

  function pick(d) {
    if (d === day) return
    if (macros.dirty && !window.confirm('Switch days without saving?')) return
    setState(''); setDay(d)
  }
  async function save() {
    setState('saving')
    const err = await macros.save()
    setState(err || 'saved')
  }
  const isError = state && state !== 'saving' && state !== 'saved'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <h1 style={{ fontSize: 28 }}>Eat</h1>

      <div role="tablist" aria-label="Day" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5 }}>
        {days.map(d => {
          const on = d === day
          return (
            <button key={d} type="button" role="tab" aria-selected={on} onClick={() => pick(d)}
              style={{ padding: '8px 0', borderRadius: 9, lineHeight: 1.25, border: '1px solid ' + (on ? 'var(--orange)' : 'var(--line)'), background: on ? 'var(--orange)' : 'var(--coal)', color: on ? '#140A02' : 'var(--white)' }}>
              <span style={{ display: 'block', fontSize: 12, fontWeight: 700 }}>{d === today ? 'Today' : new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span style={{ fontSize: 17, fontWeight: 800 }}>{Number(d.slice(8))}</span>
            </button>
          )
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Tile to="/app/nutrition/log" icon={Search} label="Log food" sub="Search, photo or barcode" />
        <Tile to="/app/nutrition/plan" icon={Utensils} label="Meal plan" sub="Your meals and swaps" />
      </div>

      {profile?.plan === 'group' && <SelfAdjustCard />}

      <MacroBoxes macros={macros} onError={setState} />
      {macros.ready && macros.items > 0 && (
        <Link to={day === today ? '/app/nutrition/log' : `/app/nutrition/log?day=${day}`} style={{ fontSize: 14.5, fontWeight: 700, padding: '4px 2px' }}>See or fix the foods you logged</Link>
      )}
      {isError && <div role="alert" style={{ color: 'var(--red)', fontSize: 14.5, fontWeight: 700 }}>{state}</div>}
      <button type="button" className="btn" disabled={!macros.dirty || state === 'saving'} onClick={save} style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        {state === 'saving' ? 'Saving…' : state === 'saved' && !macros.dirty ? <><Check size={18} /> Saved</> : 'Save totals'}
      </button>

      <Link to="/app/nutrition/shopping" className="card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 16, color: 'inherit' }}>
        <ShoppingCart size={22} color="var(--orange-hot)" /><strong style={{ flex: 1, fontSize: 17 }}>Shopping list</strong><ChevronRight size={20} color="var(--muted)" />
      </Link>
      {profile?.plan === 'group' && <NutritionGuideCard />}
      <Link to="/app/steps-sync" style={{ fontSize: 14, textAlign: 'center', padding: 8 }}>Use MyFitnessPal on iPhone? Sync it automatically</Link>
    </div>
  )
}
