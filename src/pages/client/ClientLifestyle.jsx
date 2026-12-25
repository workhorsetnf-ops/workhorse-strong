// "Did you reach your goal?" (Update 220): the day's macros plus weight, steps
// and sleep on one page, opened from the Lifestyle card on Home. Writes to the
// same places as the food log and the Daily Log, so check-in averages, trends
// and the coach's view all pick it up.
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { BODY, bodyForm, readBody } from '../../lib/lifestyle'
import MacroBoxes, { useDayMacros } from './MacroBoxes'
import GoalBox from './GoalBox'

export default function ClientLifestyle() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const today = localDateStr()
  const asked = params.get('d')
  const day = /^\d{4}-\d{2}-\d{2}$/.test(asked || '') && asked <= today ? asked : today
  const macros = useDayMacros(profile, day)
  const [saved, setSaved] = useState(null)   // what's in the Daily Log now
  const [body, setBody] = useState(null)
  const [source, setSource] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!profile?.id) return
    let live = true
    setSaved(null); setBody(null); setError('')
    supabase.from('daily_logs').select('weight, steps, sleep_hours, steps_source').eq('client_id', profile.id).eq('log_date', day).maybeSingle()
      .then(({ data, error: err }) => {
        if (!live) return
        if (err) { setError('Could not load this day. Check your connection and try again.'); return }
        const f = bodyForm(data)
        setSaved(f); setBody(f); setSource(data?.steps_source || null)
      })
    return () => { live = false }
  }, [profile?.id, day])

  const ready = macros.ready && !!body
  const changed = ready && (macros.dirty || BODY.some(b => body[b.key].trim() !== saved[b.key].trim()))
  function exit() {
    if (changed && !window.confirm('Leave without saving?')) return
    navigate('/app')
  }
  async function finish() {
    if (!ready || busy) return
    setError('')
    const read = readBody(body, saved)
    if (read.error) { setError(read.error); return }
    setBusy(true)
    const foodErr = await macros.save()
    if (foodErr) { setBusy(false); setError(foodErr); return }
    if (Object.keys(read.patch).length) {
      const patch = { client_id: profile.id, log_date: day, ...read.patch, ...('steps' in read.patch && source ? { steps_source: null } : {}) }
      const { error: err } = await supabase.from('daily_logs').upsert(patch, { onConflict: 'client_id,log_date' })
      if (err) { setBusy(false); setError('Could not save: ' + err.message); return }
    }
    setBusy(false)
    navigate('/app')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', borderBottom: '3px solid var(--orange)', paddingBottom: 8 }}>
        <button type="button" onClick={exit} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, background: 'none', color: 'var(--white)', fontWeight: 800, fontSize: 16, letterSpacing: '.04em' }}>EXIT <X size={22} /></button>
      </div>
      <header>
        <h1 style={{ fontSize: 27 }}>Did you reach your goal?</h1>
        <p className="muted" style={{ fontSize: 14.5, marginTop: 4 }}>{day === today ? 'Today' : new Date(day + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} · fill in what you have, you can come back later.</p>
      </header>
      <MacroBoxes macros={macros} onError={setError} />
      {body && BODY.map(b => (
        <GoalBox key={b.key} label={b.label} hint={b.unit ? `(${b.unit})` : ''} mode={b.mode} target={b.target(profile)} value={body[b.key]} onChange={v => setBody(f => ({ ...f, [b.key]: v }))} />
      ))}
      {body && source === 'shortcut' && <p style={{ fontSize: 13.5, color: 'var(--green)' }}>✓ Steps synced from Apple Health</p>}
      {error && <div role="alert" style={{ color: 'var(--red)', fontSize: 14.5, fontWeight: 700 }}>{error}</div>}
      <button type="button" className="btn" disabled={!ready || !changed || busy} onClick={finish} style={{ height: 56 }}>{busy ? 'Saving…' : 'Finish Lifestyle'}</button>
      <Link to="/app/progress" style={{ textAlign: 'center', fontSize: 14, padding: 10 }}>Log energy, hunger, stress and more</Link>
    </div>
  )
}
