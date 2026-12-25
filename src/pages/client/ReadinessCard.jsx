// "How are you feeling today?" 1-5. Moved off Home in Update 220; it feeds the
// Readiness chart on Trends.
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { localDateStr } from '../../lib/weeks'

export default function ReadinessCard({ profile }) {
  const [readiness, setReadiness] = useState(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    supabase.from('daily_logs').select('readiness').eq('client_id', profile.id).eq('log_date', localDateStr()).maybeSingle()
      .then(({ data }) => setReadiness(data?.readiness ?? null))
  }, [profile.id])
  async function save(v) {
    const before = readiness
    setReadiness(v)
    const { error } = await supabase.from('daily_logs').upsert({ client_id: profile.id, log_date: localDateStr(), readiness: v }, { onConflict: 'client_id,log_date' })
    if (error) { setReadiness(before); setNote('Not saved, try again'); return }
    setNote('Saved ✓'); setTimeout(() => setNote(''), 1500)
  }
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}><strong style={{ fontSize: 17 }}>How are you feeling today?</strong><span className="muted" role="status" style={{ fontSize: 13 }}>{note}</span></div>
      <div style={{ display: 'flex', gap: 8 }}>
        {[1, 2, 3, 4, 5].map(v => (
          <button key={v} type="button" aria-pressed={readiness === v} onClick={() => save(v)}
            style={{ flex: 1, minHeight: 46, borderRadius: 8, fontSize: 17, fontWeight: 800, background: readiness === v ? 'var(--orange)' : 'var(--steel)', color: readiness === v ? '#140A02' : 'var(--muted)' }}>{v}</button>
        ))}
      </div>
      <div className="muted" style={{ fontSize: 13, marginTop: 6, display: 'flex', justifyContent: 'space-between' }}><span>Rough</span><span>Great</span></div>
    </div>
  )
}
