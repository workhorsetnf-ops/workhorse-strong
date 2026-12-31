import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { CONDITIONING_COLOR, LIFESTYLE_COLOR, trackColor, loadProgramSchedule, sessionsOnDate } from '../../lib/conditioning'
import { eventsOn, eventIcons, EVENT_KINDS } from '../../lib/clientEvents'
import ShowsTravel from './ShowsTravel'
import TrainingDays from '../../components/TrainingDays'

export default function ClientCalendar() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [schedule, setSchedule] = useState(undefined) // undefined = loading, null = no program
  const [daysOpen, setDaysOpen] = useState(false)
  const [dailyLogDates, setDailyLogDates] = useState(new Set())
  const [lastCheckin, setLastCheckin] = useState(null)
  const [checkinFormId, setCheckinFormId] = useState(null)
  const [month, setMonth] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() } })
  const [selected, setSelected] = useState(null)
  const [moves, setMoves] = useState([]) // conditioning sessions the client moved
  const [events, setEvents] = useState([]) // shows & travel
  const loadEvents = () => profile && supabase.from('client_events').select('*').eq('client_id', profile.id).order('start_date')
    .then(({ data, error }) => setEvents(error ? [] : data || []))

  useEffect(() => {
    if (!profile) return
    // Same block, week and A/B rotation as the Train tab; Day 1 = Monday (Update 162)
    loadProgramSchedule(supabase, profile.id).then(setSchedule).catch(() => setSchedule(null))
    loadEvents()
    supabase.from('session_moves').select('*').eq('client_id', profile.id)
      .then(({ data }) => setMoves(data || []))
    supabase.from('daily_logs').select('log_date').eq('client_id', profile.id)
      .then(({ data }) => setDailyLogDates(new Set((data || []).map(d => d.log_date))))
    supabase.from('checkins').select('submitted_at').eq('client_id', profile.id).order('submitted_at', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => setLastCheckin(data?.submitted_at || null))
  }, [profile])

  const { y, m } = month
  const first = new Date(y, m, 1)
  const offset = (first.getDay() + 6) % 7
  const numDays = new Date(y, m + 1, 0).getDate()
  const cells = [...Array(offset).fill(null), ...Array.from({ length: numDays }, (_, i) => i + 1)]
  const monthName = first.toLocaleString('default', { month: 'long', year: 'numeric' })
  const startDate = schedule?.assignment?.start_date || null
  const sd = startDate ? new Date(startDate + 'T00:00:00') : null
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const lastCheckinDate = lastCheckin ? new Date(lastCheckin) : (sd || null)

  function daySessions(dayNum) {
    return sessionsOnDate(localDateStr(new Date(y, m, dayNum)), schedule, moves)
  }

  function isCheckinDue(dayNum) {
    if (!lastCheckinDate) return false
    const date = new Date(y, m, dayNum)
    const diff = Math.round((date - lastCheckinDate) / 864e5)
    return diff > 0 && diff % 7 === 0
  }
  function loggedThatDay(dayNum) {
    const date = new Date(y, m, dayNum)
    return dailyLogDates.has(localDateStr(date))
  }

  const sel = selected ? daySessions(selected) : []
  const selDate = selected ? new Date(y, m, selected) : null

  function openWorkout(s) {
    // the date goes too, so a past session opens on what was logged that day (Update 201)
    navigate('/app/training', { state: { targetBlockId: s.block_id, targetWeek: s.wk, targetDayNumber: s.day_number, targetDayId: s.id, targetDate: selDate ? localDateStr(selDate) : undefined } })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header>
        <div className="eyebrow">Everything, one view</div>
        <h1 style={{ fontSize: 24, marginTop: 4 }}>Calendar</h1>
      </header>

      <ShowsTravel profile={profile} events={events} onChange={loadEvents} />

      {schedule?.assignment && (daysOpen
        ? <TrainingDays programId={schedule.assignment.program_id} initialMap={schedule.assignment.day_map} onClose={() => setDaysOpen(false)}
            onSaved={m => setSchedule(sc => ({ ...sc, assignment: { ...sc.assignment, day_map: m } }))} />
        : <button className="btn-ghost" onClick={() => setDaysOpen(true)} style={{ alignSelf: 'flex-start', padding: '8px 14px', fontSize: 13 }}>
            🗓 {schedule.assignment.day_map ? 'Change my training days' : 'Train on different days?'}</button>)}

      <div className="card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <button className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => setMonth(({ y, m }) => m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 })}>‹</button>
          <strong style={{ fontSize: 14, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{monthName}</strong>
          <button className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => setMonth(({ y, m }) => m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 })}>›</button>
        </div>
        {schedule === null && <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>No program assigned yet. Ask your coach.</p>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, fontSize: 10, fontWeight: 800, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 4 }}>
          {['M','T','W','T','F','S','S'].map((d, i) => <div key={i} style={{ textAlign: 'center' }}>{d}</div>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, gridAutoRows: '68px' }}>
          {cells.map((dayNum, i) => {
            if (dayNum === null) return <div key={i} />
            const sessions = daySessions(dayNum)
            const shown = sessions.slice(0, 2)
            const extra = sessions.length - shown.length
            const checkinDue = isCheckinDue(dayNum)
            const isToday = today.getTime() === new Date(y, m, dayNum).getTime()
            const logged = loggedThatDay(dayNum)
            return (
              <div key={i} onClick={() => setSelected(dayNum)}
                style={{ background: selected === dayNum ? 'var(--steel)' : 'var(--coal)', borderRadius: 6, padding: '3px 4px', border: isToday ? '1px solid var(--orange)' : '1px solid var(--line)', overflow: 'hidden', cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 10, fontWeight: 800, color: isToday ? 'var(--orange-hot)' : 'var(--muted)' }}>{dayNum}</span>
                  <span style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                    {eventIcons(events, localDateStr(new Date(y, m, dayNum))) && <span style={{ fontSize: 9, lineHeight: 1 }}>{eventIcons(events, localDateStr(new Date(y, m, dayNum)))}</span>}
                    {logged && <span title="Logged" style={{ width: 5, height: 5, borderRadius: '50%', background: '#4A6FA5' }} />}
                    {checkinDue && <span title="Check-in due" style={{ width: 5, height: 5, borderRadius: '50%', background: '#9B7FE0' }} />}
                  </span>
                </div>
                {shown.map(s => (
                  <div key={s.id} style={{ fontSize: 8, fontWeight: 800, textTransform: 'uppercase', lineHeight: 1.3, color: trackColor(s.track), overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                    {s.movedFrom ? '↪ ' : ''}{s.day_label}
                  </div>
                ))}
                {extra > 0 && <div className="muted" style={{ fontSize: 7.5 }}>+{extra}</div>}
              </div>
            )
          })}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 10, flexWrap: 'wrap', fontSize: 10.5 }} className="muted">
          <span><span style={{ color: 'var(--orange-hot)' }}>■</span> Training</span>
          <span><span style={{ color: CONDITIONING_COLOR }}>■</span> Conditioning</span>
          <span><span style={{ color: LIFESTYLE_COLOR }}>■</span> Lifestyle</span>
          <span>↪ Moved</span>
          <span>🎤 Show · 📺 TV · ✈️ Travel</span>
          <span><span style={{ width: 6, height: 6, borderRadius: '50%', background: '#4A6FA5', display: 'inline-block', marginRight: 3 }} />Logged</span>
          <span><span style={{ width: 6, height: 6, borderRadius: '50%', background: '#9B7FE0', display: 'inline-block', marginRight: 3 }} />Check-in due</span>
        </div>
      </div>

      {selected && (
        <div className="card">
          <strong style={{ fontSize: 14 }}>{selDate?.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
            {eventsOn(events, localDateStr(selDate)).map(e => (
              <div key={e.id} style={{ fontSize: 13, fontWeight: 700 }}>{EVENT_KINDS[e.kind]?.icon} {e.title || EVENT_KINDS[e.kind]?.label}{e.location ? ` · ${e.location}` : ''}</div>
            ))}
            {sel.map(s => (
              <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', background: 'var(--steel)', borderRadius: 6, padding: '8px 10px' }}>
                <div>
                  <span style={{ fontSize: 13, fontWeight: 700, color: trackColor(s.track) }}>{s.day_label}</span>
                  <span className="muted" style={{ fontSize: 11.5, marginLeft: 8 }}>
                    {s.blockName} · Wk {s.wk}
                    {s.movedFrom && ` · moved from ${new Date(s.movedFrom + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' })}`}
                  </span>
                </div>
                <button className="btn" style={{ padding: '7px 14px', fontSize: 12 }} onClick={() => openWorkout(s)}>
                  {(s.track || 'exercise') === 'lifestyle' ? 'Open day →' : s.track === 'conditioning' ? 'Start session →' : 'Start workout →'}
                </button>
              </div>
            ))}
            {sel.length === 0 && <p className="muted" style={{ fontSize: 13 }}>Nothing scheduled.</p>}
            {isCheckinDue(selected) && (
              <div style={{ background: 'rgba(124,92,191,0.15)', borderRadius: 6, padding: '8px 10px', fontSize: 13, color: 'var(--purple)', fontWeight: 700 }}>Check-in due today</div>
            )}
            {loggedThatDay(selected) && (
              <div className="muted" style={{ fontSize: 12 }}>✓ Weight/steps logged this day</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
