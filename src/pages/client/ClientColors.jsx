// App colors (Update 249): Night or Day, and an accent color. The whole client
// side changes on the tap. Saved to their account, so it follows them to any
// phone or computer.
import { useEffect, useRef, useState } from 'react'
import { Check, Moon, Sun } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { THEMES, applyTheme, modeOf, themeOf } from '../../lib/themes'
import { SubHeader } from './ProfilePages'

const MODES = [['night', 'Night', Moon], ['day', 'Day', Sun]]

export default function ClientColors() {
  const { profile, refreshProfile } = useAuth()
  const theme = themeOf(profile?.theme).id, mode = modeOf(profile?.theme_mode)
  const [pick, setPick] = useState({ theme, mode })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const saved = useRef({ theme, mode })
  useEffect(() => { saved.current = { theme, mode }; setPick({ theme, mode }) }, [theme, mode])

  async function choose(change) {
    const next = { ...pick, ...change }
    if (busy || (next.theme === pick.theme && next.mode === pick.mode)) return
    const show = p => { setPick(p); applyTheme(p.theme, p.mode) }
    show(next); setNote(null); setBusy(true)
    let error
    try { ({ error } = await supabase.rpc('set_my_theme', { p_theme: next.theme, p_mode: next.mode })) } catch (e) { error = e }
    if (error) {
      show(saved.current); setBusy(false)
      return setNote({ ok: false, text: /set_my_theme/.test(error.message || '') ? 'App colors aren’t switched on yet. Ask your coach.' : 'Couldn’t save that. Check your signal and try again.' })
    }
    await refreshProfile?.()
    setBusy(false); setNote({ ok: true, text: 'Saved' })
  }

  return (
    <div>
      <SubHeader title="App colors" />
      <p className="muted" style={{ fontSize: 14.5, marginBottom: 16 }}>Pick how you want the app to look when you clock in. Only your app changes.</p>
      <div role="radiogroup" aria-label="Night or day" style={{ display: 'flex', gap: 4, padding: 4, borderRadius: 12, background: 'var(--steel)', marginBottom: 18 }}>
        {MODES.map(([k, label, Icon]) => {
          const on = pick.mode === k
          return (
            <button key={k} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => choose({ mode: k })}
              style={{ flex: 1, minHeight: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 9, fontSize: 16, fontWeight: 800,
                background: on ? 'var(--orange)' : 'transparent', color: on ? '#140A02' : 'var(--muted)' }}><Icon size={19} />{label}</button>
          )
        })}
      </div>
      <div role="radiogroup" aria-label="Color" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {THEMES.map(t => {
          const on = t.id === pick.theme
          return (
            <button key={t.id} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => choose({ theme: t.id })}
              style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 68, padding: '12px 14px', borderRadius: 12, textAlign: 'left', fontSize: 15.5, fontWeight: 700, lineHeight: 1.2,
                color: 'var(--white)', background: 'var(--coal)', border: '2px solid ' + (on ? 'var(--orange)' : 'var(--line)') }}>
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
