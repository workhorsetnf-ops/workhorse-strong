// Coach: everything besides the workout a client has due on one date (Update
// 230), as closed cards under Daily Rx: cardio plan, Lifestyle (food, weight,
// steps, sleep, habits, supplements), the check-in and any booked call.
// Same rules as the client's own Home, so both sides see the same day.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, Check, HeartPulse, Salad, Video } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { addDays } from '../../lib/dashboard'
import { localDateStr, weekdayNumber } from '../../lib/weeks'
import { CONDITIONING_COLOR } from '../../lib/conditioning'
import { onPause } from '../../lib/compliance'
import { lifestyleCount } from '../../lib/lifestyle'
import { callName } from '../../lib/agenda'
import { checkinOn, ticksOn } from '../../lib/dayDue'
import { lifestyleRows } from '../client/DailyRx'
import RxCard from '../client/RxCard'
import SessionThread from '../SessionThread'

const short = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const time = iso => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const row = { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 2px', borderBottom: '1px solid var(--line)', fontSize: 15.5 }

export default function DayDue({ client, assignment, day, today, me, comments = 0, onCommented }) {
  const id = client.id
  const [base, setBase] = useState(null)   // doesn't change with the day
  const [log, setLog] = useState(null)     // { day, ... } what they logged that day

  useEffect(() => {
    let gone = false
    setBase(null)
    Promise.all([
      supabase.from('checkins').select('submitted_at').eq('client_id', id).order('submitted_at', { ascending: false }).limit(60),
      supabase.from('client_cardio_plan').select('*').eq('client_id', id),
      supabase.from('meal_plans').select('*').eq('client_id', id).maybeSingle(),
      supabase.from('client_habits').select('*').eq('client_id', id).eq('active', true).order('position'),
      supabase.from('client_supplements').select('*').eq('client_id', id).eq('active', true).order('position'),
    ]).then(([ck, cp, mp, hb, sp]) => {
      if (gone) return
      setBase({ sent: ck.error ? null : (ck.data || []).map(c => localDateStr(new Date(c.submitted_at))), cardio: cp.data || [], plan: mp.data || null, habits: hb.data || [], supps: sp.data || [] })
    })
    return () => { gone = true }
  }, [id])

  useEffect(() => {
    let gone = false
    const start = new Date(day + 'T00:00:00').toISOString(), end = new Date(addDays(day, 1) + 'T00:00:00').toISOString()
    Promise.all([
      supabase.from('meal_logs').select('*').eq('client_id', id).eq('logged_on', day),
      supabase.from('daily_logs').select('log_date, weight, steps, sleep_hours').eq('client_id', id).eq('log_date', day).maybeSingle(),
      supabase.from('habit_logs').select('habit_id').eq('client_id', id).eq('log_date', day),
      supabase.from('supplement_logs').select('supplement_id').eq('client_id', id).eq('log_date', day),
      supabase.from('bookings').select('id, starts_at, ends_at, status, video_url, hq_title, call_types(name)').eq('client_id', id).neq('status', 'cancelled').gte('starts_at', start).lt('starts_at', end).order('starts_at'),
    ]).then(([f, d, h, s, b]) => {
      if (gone) return
      setLog({ day, known: !f.error && !d.error, food: f.data || [], daily: d.data || null, habits: new Set((h.data || []).map(x => x.habit_id)), supps: new Set((s.data || []).map(x => x.supplement_id)), calls: b.data || [] })
    })
    return () => { gone = true }
  }, [id, day])

  if (!base || log?.day !== day) return <p className="muted" style={{ fontSize: 13 }}>Loading…</p>

  const paused = onPause(client, assignment ? [{ ...assignment, client_id: id }] : [])
  const group = client.plan === 'group'
  const cardio = base.cardio.find(r => r.weekday === weekdayNumber(day) - 1 && (r.minutes || r.cardio_type) && r.cardio_type !== 'Rest')
  const ci = base.sent && checkinOn(day, { sent: base.sent, checkinDay: client.checkin_day, frequency: client.checkin_frequency, startDate: client.start_date, today, from: client.start_date || base.sent.at(-1) || today, off: paused || group })
  const { done, total } = lifestyleCount(log.food, log.daily)
  const lists = [['Habits', ticksOn(base.habits, log.habits, day, localDateStr)], ['Supplements', ticksOn(base.supps, log.supps, day, localDateStr)]].filter(([, l]) => l.length)
  const ticks = lists.flatMap(([, l]) => l)
  const got = done + ticks.filter(t => t.done).length, all = total + ticks.length
  const CI = {
    done: { pill: 'Done ✓', sub: ci?.sentOn && ci.sentOn !== day ? `Sent ${short(ci.sentOn)}` : null, text: 'Their check-in is in.' },
    due: { pill: 'Due', sub: 'Due today', text: 'Not in yet.' },
    late: { pill: 'Late', sub: ci?.lateDays ? `${ci.lateDays} day${ci.lateDays === 1 ? '' : 's'} late` : null, text: 'Still waiting on this one.' },
    missed: { pill: 'Not sent', sub: 'Was due this day', text: 'Nothing came in for this one.' },
    upcoming: { pill: 'Due', sub: 'Due this day', text: 'Their check-in opens on this day.' },
  }[ci?.state]

  return (
    <>
      {cardio && (
        <div data-due="cardio"><RxCard icon={HeartPulse} color={CONDITIONING_COLOR} title={cardio.cardio_type || 'Cardio'} sub={['Cardio plan', cardio.minutes && `${cardio.minutes} min`].filter(Boolean).join(' · ')}>
          <p style={{ fontSize: 15 }}>{[cardio.modality, cardio.zone].filter(Boolean).join(' · ') || 'Any machine, steady pace'}</p>
          {cardio.notes && <p className="muted" style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{cardio.notes}</p>}
        </RxCard></div>
      )}

      <div data-due="lifestyle"><RxCard icon={Salad} title="Lifestyle" comments={comments} pill={log.known && day <= today ? (got === all ? 'Done ✓' : `${got}/${all}`) : null} done={got === all}>
        <div>
          {lifestyleRows(client, base.plan, log.food, log.daily).map(([label, val, goal]) => (
            <div key={label} style={row}>
              <strong>{label}</strong>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{val != null ? <strong>{val}</strong> : <span className="muted">–</span>}{goal && <span className="muted"> / {goal}</span>}</span>
            </div>
          ))}
        </div>
        {lists.map(([name, items]) => (
          <div key={name}>
            <div className="muted" style={{ fontWeight: 800, letterSpacing: '.06em', fontSize: 12.5, textTransform: 'uppercase', marginTop: 4 }}>{name}</div>
            {items.map(t => (
              <div key={t.id} data-tick={t.name} data-done={t.done} style={row}>
                <span><strong>{t.name}</strong>{t.detail && <span className="muted" style={{ fontSize: 13.5 }}> · {t.detail}</span>}</span>
                {t.done ? <Check size={18} color="var(--green)" aria-label="done" /> : <span className="muted">–</span>}
              </div>
            ))}
          </div>
        ))}
        <Link to={`/coach/nutrition/${id}`} style={{ fontSize: 14.5, fontWeight: 700 }}>Nutrition targets & meal plan →</Link>
        <SessionThread key={day} me={me} clientId={id} recipientId={id} kind="lifestyle" refDate={day} title="Daily log" clientName={client.full_name} onPosted={onCommented} />
      </RxCard></div>

      {CI && (
        <div data-due="checkin" data-state={ci.state}><RxCard icon={CalendarCheck} title="Check In" sub={CI.sub} pill={CI.pill} done={ci.state === 'done'} bad={ci.state === 'late' || ci.state === 'missed'}>
          <p style={{ fontSize: 15 }}>{CI.text}</p>
          <Link to={`/coach/client/${id}?panel=checkins`} className="btn-ghost" style={{ textAlign: 'center', textDecoration: 'none' }}>Open check-ins</Link>
        </RxCard></div>
      )}

      {log.calls.map(c => (
        <div key={c.id} data-due="call"><RxCard icon={Video} title={callName(c, 'Coaching call')} sub={time(c.starts_at)} pill={c.status === 'completed' ? 'Done ✓' : null} done={c.status === 'completed'}>
          <p style={{ fontSize: 15 }}>{time(c.starts_at)} to {time(c.ends_at)}</p>
          {c.video_url && c.status !== 'completed' && <a href={c.video_url} target="_blank" rel="noreferrer" className="btn" style={{ textAlign: 'center', textDecoration: 'none' }}>Join call</a>}
        </RxCard></div>
      ))}
    </>
  )
}
