// Home, CoachRx-style (Update 189): "Hi Anthony," + a line for the day, a
// Monday→Sunday strip with a mark per day (✓ trained, ✕ missed, • planned), and
// "Your Daily Rx" — the selected day's whole session laid out the way it'll be
// done: Warmup, A1/A2 joined by a line, B, Cooldown, with START WORKOUT on top.
// Same schedule rules as the Train tab and Calendar (moves, training days,
// rotations), via loadProgramSchedule + sessionsOnDate. Replaces TodayCard.
// Update 221: everything under Daily Rx is a closed card that opens on tap —
// Workout (or Rest Day), Lifestyle, and Check In on the day it's due.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarCheck, Check, Dumbbell, Flame, Footprints, HeartPulse, Salad, Snowflake, Thermometer, X, Bell } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr, mondayOf, weekDaysFrom, weekdayNumber, logDate, repsSummary, targetSummary, isPausedOn } from '../../lib/weeks'
import { CONDITIONING_COLOR, loadProgramSchedule, sessionsOnDate } from '../../lib/conditioning'
import { dateRange, dayStatus, dailyLine, firstName, rxGroups, sessionStreak, sessionTime } from '../../lib/clientRx'
import { isRestDay } from '../../lib/dashboard'
import { complianceStart } from '../../lib/compliance'
import { fetchAll } from '../../lib/fetchAll'
import { bodyForm, lifestyleCount, macroForm } from '../../lib/lifestyle'
import { targetsFrom } from '../../lib/mealplan'
import RxCard from './RxCard'
import Avatar from '../Avatar'

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

// "4 × 6-8 @ RIR 2 · rest 2 min" for one exercise in a given block week
export function rxLine(ex, wk) {
  const wt = Array.isArray(ex.week_targets) ? ex.week_targets[(wk || 1) - 1] : null
  const reps = repsSummary(wt, ex)
  const target = targetSummary(wt, ex)
  const t = !target ? '' : ex.progression_type === 'percent' ? ` @ ${target}%` : ex.progression_type === 'rpe' ? ` @ RPE ${target}` : ` @ RIR ${target}`
  return `${reps}${t}${ex.rest ? ` · rest ${ex.rest}` : ''}`
}

export default function DailyRx({ profile, weekly = null }) {
  const navigate = useNavigate()
  const today = localDateStr()
  const week = useMemo(() => weekDaysFrom(mondayOf(today)), [today])
  const [selected, setSelected] = useState(today)
  const [data, setData] = useState(null)       // { schedule, moves, logged:Set, plan }
  const [exByDay, setExByDay] = useState({})   // day_id -> exercises
  const [life, setLife] = useState(null)       // { food: rows, daily: rows, plan } for the week
  const [streak, setStreak] = useState(null)

  useEffect(() => {
    if (!profile?.id) return
    let gone = false
    Promise.all([
      supabase.from('meal_logs').select('*').eq('client_id', profile.id).gte('logged_on', week[0]).lte('logged_on', week[6]),
      supabase.from('daily_logs').select('log_date, weight, steps, sleep_hours').eq('client_id', profile.id).gte('log_date', week[0]).lte('log_date', week[6]),
      supabase.from('meal_plans').select('*').eq('client_id', profile.id).maybeSingle(),
    ]).then(([f, d, p]) => { if (!gone) setLife({ food: f.data || [], daily: d.data || [], plan: p.data || null, known: !f.error && !d.error }) })
    return () => { gone = true }
  }, [profile?.id, week])

  // same streak as the Profile page: scheduled sessions hit in a row
  useEffect(() => {
    if (!data || !profile?.id) return
    let gone = false
    const dates = dateRange(today, 60)
    fetchAll(() => supabase.from('workout_logs').select('id, logged_date, logged_at, session_track').eq('client_id', profile.id).gte('logged_at', dates[0] + 'T00:00:00').order('id'))
      .then(({ data: rows, error }) => {
        if (gone || error) return
        const logged = new Set((rows || []).filter(l => l.session_track !== 'lifestyle').map(logDate).filter(Boolean))
        const byDate = Object.fromEntries(dates.map(d => [d, sessionsFor(d).length]))
        setStreak(sessionStreak(dates, today, byDate, logged, complianceStart(profile)))
      })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, profile?.id, today])

  useEffect(() => {
    if (!profile?.id) return
    let gone = false
    ;(async () => {
      const [schedule, { data: moves }, { data: logs }, { data: plan, error: planErr }] = await Promise.all([
        loadProgramSchedule(supabase, profile.id).catch(() => null),
        supabase.from('session_moves').select('*').eq('client_id', profile.id),
        supabase.from('workout_logs').select('logged_date, logged_at, session_track').eq('client_id', profile.id).gte('logged_at', week[0] + 'T00:00:00').limit(2000),
        supabase.from('client_cardio_plan').select('*').eq('client_id', profile.id),
      ])
      const logged = new Set((logs || []).filter(l => l.session_track !== 'lifestyle').map(logDate).filter(Boolean))
      if (!gone) setData({ schedule, moves: moves || [], logged, plan: planErr ? [] : plan || [] })
    })()
    return () => { gone = true }
  }, [profile?.id, today])

  const sessionsFor = d => (data?.schedule ? sessionsOnDate(d, data.schedule, data.moves) : []).filter(s => (s.track || 'exercise') !== 'lifestyle')
  const counts = useMemo(() => Object.fromEntries(week.map(d => [d, sessionsFor(d).length])), [data, week])
  const daySessions = useMemo(() => sessionsFor(selected), [data, selected])

  // exercises for whatever day is showing, fetched once per session
  useEffect(() => {
    const need = daySessions.map(s => s.id).filter(id => !exByDay[id])
    if (!need.length) return
    supabase.from('program_exercises').select('*').in('day_id', need).order('position')
      .then(({ data: rows }) => {
        const by = Object.fromEntries(need.map(id => [id, []]))
        for (const r of rows || []) (by[r.day_id] ||= []).push(r)
        setExByDay(m => ({ ...m, ...by }))
      })
  }, [daySessions])

  const cardio = (data?.plan || []).find(r => r.weekday === weekdayNumber(selected) - 1 && (r.minutes || r.cardio_type) && r.cardio_type !== 'Rest') || null
  const open = (s, startNow) => navigate('/app/training', { state: { targetBlockId: s.block_id, targetWeek: s.wk, targetDayNumber: s.day_number, targetDayId: s.id, targetDate: selected, startNow, options: !startNow, oneOff: !!s.oneOff } })
  // a rest-day card the coach wrote (steps, mobility): not a workout, still one tap away (Update 238)
  const restCard = data?.schedule ? sessionsOnDate(selected, data.schedule, data.moves).find(isRestDay) : null
  const isToday = selected === today
  const doneSelected = data?.logged.has(selected)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <Link to="/app/profile" aria-label="My profile" style={{ flexShrink: 0 }}>
          <Avatar url={profile?.avatar_url} name={profile?.full_name} size={56} ring="2px solid var(--orange)" />
        </Link>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontSize: 24, lineHeight: 1.1 }}>Hi {firstName(profile?.full_name)},</h1>
          <p className="muted" style={{ fontSize: 14, fontStyle: 'italic', marginTop: 4, lineHeight: 1.35 }}>{dailyLine(today)}</p>
        </div>
        <Link to="/app/reminders" aria-label="Reminders" style={{ flexShrink: 0, width: 42, height: 42, borderRadius: 10, background: 'var(--orange)', display: 'grid', placeItems: 'center', color: '#140A02' }}>
          <Bell size={20} />
        </Link>
      </header>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ fontSize: 19 }}>{new Date(selected + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</strong>
          {streak != null && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 7, background: 'rgba(76,175,109,0.16)', color: 'var(--green)', fontSize: 13.5, fontWeight: 800 }}>Streak: {streak} <Flame size={14} fill="currentColor" /></span>}
          </span>
          <Link to="/app/calendar" style={{ fontSize: 12.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', textDecoration: 'none', color: 'var(--orange-hot)' }}>Calendar</Link>
        </div>
        <div role="tablist" aria-label="This week" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
          {week.map((d, i) => {
            const st = data ? dayStatus(d, today, counts, data.logged) : 'rest'
            const sel = d === selected
            return (
              <button key={d} role="tab" aria-selected={sel} data-status={st} onClick={() => setSelected(d)}
                aria-label={`${new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long' })}: ${st}`}
                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, color: 'inherit' }}>
                <span style={{ width: '100%', maxWidth: 46, aspectRatio: '1', borderRadius: '50%', position: 'relative', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 16,
                  background: sel ? 'var(--orange)' : 'var(--steel)', color: sel ? '#140A02' : 'var(--white)',
                  outline: d === today && !sel ? '2px solid var(--orange)' : 'none' }}>
                  <span style={{ position: 'absolute', top: 3, left: 0, right: 0, height: 11, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                    {st === 'done' && <Check size={11} strokeWidth={3.5} color={sel ? '#140A02' : 'var(--green)'} />}
                    {st === 'missed' && <X size={11} strokeWidth={3.5} color={sel ? '#140A02' : 'var(--red)'} />}
                    {st === 'planned' && <span style={{ width: 6, height: 6, borderRadius: 3, background: sel ? '#140A02' : 'var(--orange-hot)' }} />}
                  </span>
                  <span style={{ marginTop: 6 }}>{Number(d.slice(8))}</span>
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: sel ? 'var(--orange-hot)' : 'var(--muted)' }}>{DOW[i]}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <h2 style={{ fontSize: 22, letterSpacing: '.02em', textTransform: 'uppercase', marginBottom: 10 }}>{isToday ? 'Your Daily Rx' : 'Rx for ' + new Date(selected + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long' })}</h2>

        {!data ? null : !data.schedule && !cardio ? (
          <div className="card" style={{ textAlign: 'center', padding: '22px 16px' }}>
            <strong style={{ fontSize: 17 }}>No program yet</strong>
            <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>Your coach will load it here. <Link to="/app/messages">Message your coach</Link></p>
          </div>
        ) : !daySessions.length && !cardio && isPausedOn(data.schedule?.assignment, selected) ? (
          <div className="card" data-paused style={{ textAlign: 'center', padding: '22px 16px', borderLeft: '4px solid var(--gold)' }}>
            <strong style={{ fontSize: 18 }}>Program paused</strong>
            <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>Your coach has your program on hold. Nothing counts as missed, and you’ll pick up where you left off. <Link to="/app/messages">Message your coach</Link></p>
          </div>
        ) : !daySessions.length && !cardio ? (
          <RxCard key={selected} icon={Footprints} title="Rest Day" pill={doneSelected ? 'Trained ✓' : null} done={doneSelected}>
            <strong style={{ fontSize: 19 }}>{doneSelected ? 'Bonus session logged' : 'It’s a rest day!'}</strong>
            <p style={{ fontSize: 15.5 }}>Get outside, move, and recover for the next one.</p>
            {restCard && <button type="button" className="btn-ghost" onClick={() => open(restCard, false)}>Open {restCard.day_label}</button>}
            <p className="muted" style={{ fontSize: 14 }}>Expecting a workout? <Link to="/app/messages">Message your coach</Link></p>
          </RxCard>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {daySessions.map((s, i) => (
              <SessionRx key={s.id + selected} s={s} time={sessionTime(profile?.train_times ?? data.schedule?.assignment?.train_times, String(weekdayNumber(selected)), i, daySessions.length)} exercises={exByDay[s.id]} done={doneSelected}
                canStart={selected <= today} onStart={() => open(s, true)} onOpen={() => open(s, false)} />
            ))}
            {cardio && (
              <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <HeartPulse size={22} color={CONDITIONING_COLOR} />
                <div style={{ flex: 1 }}>
                  <strong style={{ fontSize: 16, color: CONDITIONING_COLOR }}>{cardio.cardio_type || 'Cardio'}{cardio.minutes ? ` · ${cardio.minutes} min` : ''}</strong>
                  <div className="muted" style={{ fontSize: 12.5 }}>{[cardio.modality, cardio.zone].filter(Boolean).join(' · ') || 'Cardio plan'}</div>
                </div>
                <Link to="/app/progress" className="btn-ghost" style={{ padding: '8px 12px', fontSize: 13, textDecoration: 'none' }}>Log mins</Link>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
          <LifestyleRx key={selected} profile={profile} life={life} day={selected} today={today} />
          {weekly && ((isToday && weekly.open) || weekly.dueDate === selected) && (
            <RxCard key={'ci' + selected} icon={CalendarCheck} title="Check In" sub={weekly.state === 'late' ? `${weekly.lateDays} day${weekly.lateDays === 1 ? '' : 's'} late` : weekly.open ? 'Due today' : null}
              color={weekly.state === 'late' ? 'var(--red)' : 'var(--orange-hot)'}>
              <p style={{ fontSize: 15.5 }}>{weekly.open ? 'Weigh in, add your photos and answer a few questions. It takes about 5 minutes.' : 'Your weekly check-in opens on this day.'}</p>
              {weekly.open && <Link to="/app/checkin" className="btn" style={{ textAlign: 'center' }}>Start check-in</Link>}
            </RxCard>
          )}
        </div>
      </div>
    </div>
  )
}

// [label, logged, target] for one day. The coach's day view shows the same rows.
export function lifestyleRows(profile, plan, food, daily) {
  const t = targetsFrom(profile, plan)
  const { form, source } = macroForm(food)
  const body = bodyForm(daily)
  const kcal = source ? Number(form.p) * 4 + Number(form.c) * 4 + Number(form.f) * 9 : ''
  const n = v => (v === '' || v == null ? null : Number(v).toLocaleString())
  return [
    ['Calories', n(kcal), t.kcal ? n(t.kcal) : null], ['Protein', n(form.p), t.p ? `${t.p}g` : null], ['Carbohydrates', n(form.c), t.c ? `${t.c}g` : null],
    ['Fat', n(form.f), t.f ? `${t.f}g` : null], ['Fiber', n(form.fi), t.fi ? `${t.fi}g` : null],
    ['Weight', body.weight ? `${body.weight} lb` : null, null], ['Steps', n(body.steps), profile?.steps_target ? n(profile.steps_target) : null], ['Sleep', body.sleep_hours ? `${body.sleep_hours} hrs` : null, null],
  ]
}

// The day's targets, with what's been logged next to each one.
function LifestyleRx({ profile, life, day, today }) {
  const food = (life?.food || []).filter(r => r.logged_on === day)
  const daily = (life?.daily || []).find(r => r.log_date === day)
  const { done, total } = lifestyleCount(food, daily)
  const rows = lifestyleRows(profile, life?.plan, food, daily)
  return (
    <RxCard icon={Salad} title="Lifestyle" pill={life?.known && day <= today ? (done === total ? 'Done ✓' : `${done}/${total}`) : null} done={done === total}>
      {day <= today && <Link to={`/app/lifestyle?d=${day}`} className="btn" style={{ textAlign: 'center' }}>{done ? 'Update lifestyle' : 'Answer lifestyle'}</Link>}
      <div>
        {rows.map(([label, got, goal]) => (
          <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 2px', borderBottom: '1px solid var(--line)', fontSize: 16 }}>
            <strong>{label}</strong>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{got != null ? <strong>{got}</strong> : <span className="muted">–</span>}{goal && <span className="muted"> / {goal}</span>}</span>
          </div>
        ))}
      </div>
      <Link to="/app/nutrition/plan" style={{ fontSize: 14.5, fontWeight: 700 }}>See your meal plan →</Link>
    </RxCard>
  )
}

function Letter({ l, color = 'var(--orange-hot)' }) {
  return <span style={{ width: 40, height: 40, flexShrink: 0, borderRadius: '50%', border: `2px solid ${color}`, background: 'var(--black)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14 }}>{l || '•'}</span>
}

const blockCard = { background: 'var(--rx-block)', borderRadius: 12, padding: '16px 16px' }   // same as RX_BROWN in ClientTraining

function SessionRx({ s, exercises, done, canStart, onStart, onOpen, time }) {
  const cond = s.track === 'conditioning'
  const groups = rxGroups(exercises || [])
  return (
    <RxCard icon={cond ? HeartPulse : Dumbbell} color={cond ? CONDITIONING_COLOR : 'var(--orange-hot)'} title={s.day_label} pill={done ? 'Logged ✓' : null} done={done}
      sub={<>{time ? <strong style={{ color: 'var(--orange-hot)' }}>{time} · </strong> : null}{s.oneOff ? 'Extra workout from your coach' : <>{cond ? 'Conditioning' : 'Workout'} · Week {s.wk}</>}{s.movedFrom ? ' · moved here' : ''}</>}>
      {canStart && (
        <button className="btn" onClick={onStart} style={{ height: 52, fontSize: 17, letterSpacing: '.04em', ...(cond ? { background: CONDITIONING_COLOR, borderColor: CONDITIONING_COLOR, color: '#06121B' } : {}) }}>
          {done ? 'OPEN WORKOUT' : 'START WORKOUT'}
        </button>
      )}
      <button type="button" className="btn-ghost" onClick={onOpen}>{canStart ? 'Move, travel & other options' : 'Preview or move this workout'}</button>

      {(s.notes || s.video_note) && (
        <div style={blockCard}>
          <div style={{ fontWeight: 800, letterSpacing: '.06em', fontSize: 13.5, marginBottom: 6 }}>COACH NOTES</div>
          {s.notes && <p style={{ fontSize: 15.5, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{s.notes}</p>}
          {s.video_note && <a href={s.video_note} target="_blank" rel="noreferrer" style={{ display: 'inline-block', fontWeight: 800, fontSize: 15, marginTop: s.notes ? 8 : 0 }}>▶ Watch coach’s video note</a>}
        </div>
      )}

      {s.warmup && (
        <div style={blockCard}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, letterSpacing: '.06em', fontSize: 13.5, marginBottom: 6 }}><Thermometer size={16} /> WARMUP</div>
          <p style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{s.warmup}</p>
        </div>
      )}

      {exercises === undefined && <div className="muted" style={{ fontSize: 13 }}>Loading…</div>}

      {groups.map((g, gi) => (
        <div key={gi} style={blockCard}>
          {g.items.map((ex, i) => (
            <div key={ex.id} style={{ display: 'flex', gap: 12, position: 'relative', paddingBottom: i < g.items.length - 1 ? 16 : 0 }}>
              {g.grouped && i < g.items.length - 1 && <span aria-hidden="true" style={{ position: 'absolute', left: 19, top: 40, bottom: 0, width: 2, background: 'var(--orange-hot)' }} />}
              <Letter l={ex.letter} />
              <div style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
                <strong style={{ display: 'block', fontSize: 16 }}>{ex.name}</strong>
                {ex.kind === 'conditioning'
                  ? <p style={{ fontSize: 14, lineHeight: 1.45, marginTop: 3, whiteSpace: 'pre-wrap' }}>{ex.description || ex.notes || ''}</p>
                  : <div style={{ fontSize: 15, marginTop: 4 }}>{rxLine(ex, s.wk)}</div>}
              </div>
            </div>
          ))}
        </div>
      ))}

      {s.cooldown && (
        <div style={blockCard}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, letterSpacing: '.06em', fontSize: 13.5, marginBottom: 6 }}><Snowflake size={16} /> COOLDOWN</div>
          <p style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{s.cooldown}</p>
        </div>
      )}
    </RxCard>
  )
}
