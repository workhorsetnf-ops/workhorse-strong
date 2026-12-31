// App color (Update 249): tap a color and the whole client side changes right
// away. Saved to their account, so it follows them to any phone or computer.
import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { THEMES, applyTheme, themeOf } from '../../lib/themes'
import { SubHeader } from './ProfilePages'

export default function ClientColors() {
  const { profile, refreshProfile } = useAuth()
  const saved = themeOf(profile?.theme).id
  const [pick, setPick] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const savedRef = useRef(saved)
  useEffect(() => { savedRef.current = saved; setPick(saved) }, [saved])

  async function choose(id) {
    if (busy || id === pick) return
    setPick(id); applyTheme(id); setNote(null); setBusy(true)
    let error
    try { ({ error } = await supabase.rpc('set_my_theme', { p_theme: id })) } catch (e) { error = e }
    if (error) {
      setPick(savedRef.current); applyTheme(savedRef.current); setBusy(false)
      return setNote({ ok: false, text: /set_my_theme/.test(error.message || '') ? 'App colors aren’t switched on yet. Ask your coach.' : 'Couldn’t save that. Check your signal and try again.' })
    }
    await refreshProfile?.()
    setBusy(false); setNote({ ok: true, text: 'Saved' })
  }

  return (
    <div>
      <SubHeader title="App color" />
      <p className="muted" style={{ fontSize: 14.5, marginBottom: 16 }}>Pick the color you want to see when you clock in. Only your app changes.</p>
      <div role="radiogroup" aria-label="App color" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {THEMES.map(t => {
          const on = t.id === pick
          return (
            <button key={t.id} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => choose(t.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 68, padding: '12px 14px', borderRadius: 12, textAlign: 'left', fontSize: 15.5, fontWeight: 700, lineHeight: 1.2,
                color: 'inherit', background: 'var(--coal)', border: '2px solid ' + (on ? t.accent : 'var(--line)') }}>
              <span style={{ width: 36, height: 36, borderRadius: 18, flexShrink: 0, display: 'grid', placeItems: 'center', background: `linear-gradient(180deg, ${t.hot}, ${t.accent})` }}>
                {on && <Check size={20} color="#140A02" strokeWidth={3} />}
              </span>
              {t.name}
            </button>
          )
        })}
      </div>
      <p role="status" style={{ minHeight: 22, marginTop: 14, fontSize: 14, color: note?.ok ? 'var(--green)' : 'var(--red)' }}>{note?.text}</p>
    </div>
  )
}
