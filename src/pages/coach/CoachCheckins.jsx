import { useEffect, useMemo, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { coachBadgesChanged } from '../../lib/coachBadges'
import { notifyEvent } from '../../lib/push'
import ReplyRecorder from '../../lib/ReplyRecorder'
import CommentBody from '../CommentBody'
import { sendReplyMedia } from '../../lib/checkinMedia'
import { supabase } from '../../lib/supabase'
import { answerText } from '../../lib/checkinForms'
import { WeekTable } from '../client/ClientProgress'
import CheckinEditor from '../CheckinEditor'
import { useConsults, ConsultForm, ConsultCard, ConsultTemplates, hasDraft, itemDate } from './Consultations'

const EMPTY_LOG = { client_id: '', weight: '', waist: '', sleep_avg: '', energy: 7, hunger: 5, notes: '' }
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
import { freqLabel } from '../../lib/dashboard'
import { paymentSummary } from '../../lib/payments'
import { localDateStr, logDate, resolveAssignment, dayShowsInWeek } from '../../lib/weeks'
import { splitForWeek, dropRestTicks, addDays, checkinOutlook, shortDate } from '../../lib/dashboard'
import { loadProgramSchedule, restDates } from '../../lib/conditioning'
import { countSessions, dayOfExercises } from '../../lib/sessionsDone'
import { targetsFrom } from '../../lib/mealplan'
import { calorieOk } from '../../lib/foodlog'
import { checkinDays, checkinWeekStats, closeness } from '../../lib/checkinWeek'
import { loadProgramLabels } from '../../lib/clientProgram'
import { onPause } from '../../lib/compliance'

const EMPTY_SNAPSHOT = {
  status: 'pending', current_macros: '', training_program: '', cardio: '', steps: '', biofeedback: '',
  coach_notes: '', training_notes: '', nutrition_notes: '', other_notes: '',
}

// Front/Side/Back first, anything else after, so a comparison always reads in
// the same order rather than however the rows happened to come back.
const POSE_ORDER = ['front', 'side', 'back']
function poseRank(label) {
  const i = POSE_ORDER.indexOf(String(label || '').trim().toLowerCase())
  return i === -1 ? POSE_ORDER.length : i
}

// Match this week's photos against an earlier week's, pose to pose.
// Older check-ins predate the label field and stored a bare path list, so when
// either side is unlabelled fall back to pairing by position — better than
// showing a front shot next to a back shot and calling it progress.
export function pairPhotos(now = [], then = []) {
  const labelled = now.length > 0 && then.length > 0
    && now.every(p => p.label) && then.every(p => p.label)
  if (!labelled) {
    const n = Math.max(now.length, then.length)
    return Array.from({ length: n }, (_, i) => ({
      label: now[i]?.label || then[i]?.label || `Photo ${i + 1}`,
      now: now[i] || null, then: then[i] || null, matched: false,
    }))
  }
  const labels = [...new Set([...now.map(p => p.label), ...then.map(p => p.label)])]
    .sort((a, b) => poseRank(a) - poseRank(b) || String(a).localeCompare(String(b)))
  return labels.map(l => ({
    label: l,
    now: now.find(p => p.label === l) || null,
    then: then.find(p => p.label === l) || null,
    matched: true,
  }))
}

export function countPhotos(c) {
  return (Array.isArray(c?.photos) ? c.photos.length : 0) || (Array.isArray(c?.photo_urls) ? c.photo_urls.length : 0)
}

// Weight change between two check-ins, or null when either is missing it.
export function weightDelta(now, then) {
  const a = Number(now?.weight), b = Number(then?.weight)
  if (!a || !b) return null
  const diff = Math.round((a - b) * 10) / 10
  return { from: b, to: a, diff, text: `${b} → ${a} lbs (${diff > 0 ? '+' : ''}${diff})` }
}

function fmtDate(dateStr) {
  if (!dateStr) return null
  return new Date(dateStr + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function Chip({ children }) {
  return <span className="muted" style={{ fontSize: 11.5, background: 'var(--steel)', padding: '3px 9px', borderRadius: 20, whiteSpace: 'nowrap' }}>{children}</span>
}

// Read-only reference strip repeating the client-level fields (set on their
// profile in Coach → Clients) on every individual check-in — mirrors how
// each task carried its own copy of these custom fields on the Asana board.
function ClientFieldsStrip({ profile, program }) {
  const rows = [
    ['Training Program', program ? program.label : 'None assigned'],
    ['Start Date', profile.start_date ? fmtDate(profile.start_date) : '—'],
    ['Check-In Day', (profile.checkin_day ?? null) !== null ? WEEKDAYS[profile.checkin_day] : '—'],
    ['Frequency', freqLabel(profile.checkin_frequency)],
    ['Phase', profile.phase ? profile.phase[0].toUpperCase() + profile.phase.slice(1) : '—'],
    ['Payment', paymentSummary(profile, localDateStr()) || '—'],
    ['Contract Ends', profile.contract_ends ? fmtDate(profile.contract_ends) : '—'],
    ['Split Ends', profile.split_ends ? fmtDate(profile.split_ends) : '—'],
  ]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '8px 14px', background: 'var(--steel)', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>
      {rows.map(([label, val]) => (
        <div key={label}>
          <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</div>
          <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{val}</div>
        </div>
      ))}
    </div>
  )
}

function StatusBadge({ status }) {
  const done = status === 'done'
  return (
    <span style={{
      fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.06em',
      padding: '3px 9px', borderRadius: 20, whiteSpace: 'nowrap',
      background: done ? 'rgba(76,175,109,0.15)' : 'rgba(255,85,0,0.15)',
      color: done ? 'var(--green)' : 'var(--orange-hot)',
    }}>{done ? 'Done' : 'Pending'}</span>
  )
}

// Macros, workouts and steps for the week a check-in covers, read from what the
// client actually logged. Loads when the card is opened.
const CLOSE_COLOR = { good: 'var(--green)', ok: 'var(--orange-hot)', bad: 'var(--red)' }
export function WeekNumbers({ c, profile }) {
  const [st, setSt] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    ;(async () => {
      const days = checkinDays(c)
      const q = (t, sel = '*') => supabase.from(t).select(sel).eq('client_id', c.client_id)
      const [meals, wl, daily, plan, asg, schedule, moves] = await Promise.all([
        q('meal_logs').gte('logged_on', days[0]).lte('logged_on', days[days.length - 1]),
        // a day of slack each side: a set's logged_date can differ from its logged_at
        q('workout_logs', '*').gte('logged_at', new Date(addDays(days[0], -1) + 'T00:00:00').toISOString())
          .lt('logged_at', new Date(addDays(days[days.length - 1], 2) + 'T00:00:00').toISOString()),
        q('daily_logs', 'log_date, steps, trained').gte('log_date', days[0]).lte('log_date', days[days.length - 1]),
        supabase.from('meal_plans').select('*').eq('client_id', c.client_id).maybeSingle(),
        supabase.from('program_assignments').select('*').eq('client_id', c.client_id).maybeSingle(),
        loadProgramSchedule(supabase, c.client_id).catch(() => null),
        q('session_moves'),
      ])
      const firstErr = [meals, wl, daily].find(r => r.error)
      if (firstErr) { if (live) setErr(firstErr.error.message); return }
      // Planned workouts: the client's current block, same as their Train page.
      let planned = null
      if (asg.data) {
        const { data: blocks } = await supabase.from('program_blocks').select('*').eq('program_id', asg.data.program_id).order('position')
        const pos = resolveAssignment(asg.data, blocks || [])
        if (pos.block) {
          const [{ data: bd }, { data: rots }] = await Promise.all([
            supabase.from('program_days').select('*').eq('block_id', pos.block.id),
            supabase.from('program_rotations').select('*').eq('block_id', pos.block.id).order('position'),
          ])
          const split = splitForWeek(days, { startDate: asg.data.start_date, blockDays: bd || [], rotations: rots || [], weekInBlock: pos.weekInBlock, showsInWeek: dayShowsInWeek, dayMap: asg.data.day_map })
          planned = split.filter(x => x.sessions.length).length
        }
      }
      const lifts = (wl.data || []).filter(r => (r.session_track || 'exercise') === 'exercise')
      const dailyRows = dropRestTicks(daily.data, restDates(days, schedule, moves.data || []))
      const sessionsDone = countSessions(days, { logs: lifts, dayOf: await dayOfExercises(supabase, lifts), daily: dailyRows, schedule, moves: moves.data || [] })
      const workoutDates = new Set(lifts.map(logDate).filter(x => days.includes(x)))
      const stats = checkinWeekStats({
        days, today: localDateStr(), mealLogs: meals.data || [], targets: targetsFrom(profile, plan.data),
        workoutDates, sessionsDone, daily: dailyRows, planned, stepsTarget: profile.steps_target,
      })
      if (live) setSt(stats)
    })()
    return () => { live = false }
  }, [c.id, c.client_id, c.period_start, c.period_end, c.submitted_at, profile])

  const box = { background: 'var(--steel)', borderRadius: 8, padding: '8px 10px' }
  const lbl = { fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em' }
  if (err) return <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Couldn't load this week's logs: {err}</div>
  if (!st) return <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Loading this week's logs…</div>

  const n = st.nutrition, t = n.targets
  const macro = (label, k, unit) => {
    const v = n.avg?.[k]
    // a cut averaging up to 300 under reads green, not orange/red (Update 212)
    const tone = k === 'kcal' && t.phase === 'cut' && v != null && v <= t.kcal && calorieOk(v, t) ? 'good' : closeness(n.hit?.[k])
    return (
      <div style={box} key={k}>
        <div className="muted" style={lbl}>{label}</div>
        <div style={{ fontSize: 15, fontWeight: 800, marginTop: 1, color: tone ? CLOSE_COLOR[tone] : 'var(--white)' }}>
          {v == null ? '—' : Math.round(v).toLocaleString()}{v != null && unit}
        </div>
        <div className="muted" style={{ fontSize: 11 }}>
          {t[k] ? <>target {Math.round(t[k]).toLocaleString()}{unit}{n.hit?.[k] != null && <> · {Math.round(n.hit[k] * 100)}%</>}</> : 'no target set'}
        </div>
      </div>
    )
  }
  const w = st.workouts, s = st.steps
  const wTone = w.planned ? (w.done >= w.planned ? 'good' : w.done >= w.planned - 1 ? 'ok' : 'bad') : null
  const sTone = s.avg != null && s.target ? closeness(Math.min(1, s.avg / s.target)) : null
  return (
    <div style={{ marginTop: 10 }}>
      <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
        From their logs · food logged {n.loggedDays}/{checkinDays(c).length} days{n.loggedDays > 0 && t.kcal ? <> · on target {n.onTarget} of {n.loggedDays}</> : null}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: 6 }}>
        {macro('Calories avg', 'kcal', '')}
        {macro('Protein avg', 'p', 'g')}
        {macro('Carbs avg', 'c', 'g')}
        {macro('Fat avg', 'f', 'g')}
        <div style={box}>
          <div className="muted" style={lbl}>Workouts</div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 1, color: wTone ? CLOSE_COLOR[wTone] : 'var(--white)' }}>
            {w.done}{w.planned != null && <> / {w.planned}</>}
          </div>
          <div className="muted" style={{ fontSize: 11 }}>{w.planned != null ? 'done / planned' : 'days trained'}</div>
        </div>
        <div style={box}>
          <div className="muted" style={lbl}>Steps avg</div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 1, color: sTone ? CLOSE_COLOR[sTone] : 'var(--white)' }}>
            {s.avg == null ? '—' : Math.round(s.avg).toLocaleString()}
          </div>
          <div className="muted" style={{ fontSize: 11 }}>
            {s.target ? <>target {Number(s.target).toLocaleString()} · </> : null}{s.daysLogged}/{checkinDays(c).length} days
          </div>
        </div>
      </div>
    </div>
  )
}

// Check-ins submitted after Update 85 carry the averaged week plus a snapshot of
// every day, so the coach sees how the number was built — 7/7 weigh-ins is a
// real average, 2/7 is a guess with extra steps.
function AutoWeek({ c, open, onToggle }) {
  const stat = (label, value, warn) => value === null || value === undefined || value === '' ? null : (
    <div style={{ background: 'var(--steel)', borderRadius: 8, padding: '7px 10px', border: warn ? '1px solid var(--red)' : '1px solid transparent' }}>
      <div className="muted" style={{ fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 800, marginTop: 1, color: warn ? 'var(--red)' : 'var(--white)' }}>{value}</div>
    </div>
  )
  const range = `${new Date(c.period_start + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${new Date(c.period_end + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })}`
  const summary = {
    daily: Array.isArray(c.daily_summary) ? c.daily_summary : [],
    weight: c.weight, steps: c.steps, sleep_avg: c.sleep_avg, adherence: c.adherence, sessions: c.sessions,
    cardio_min: c.cardio_min, energy: c.energy, hunger: c.hunger, stress: c.stress, digestion: c.digestion,
  }
  return (
    <div style={{ marginTop: 8 }}>
      <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>7-day averages from the client's daily log · {range}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 6 }}>
        {stat('Weight avg', c.weight != null ? `${c.weight} lbs` : null)}
        {stat('Weigh-ins', `${c.days_weighed ?? 0}/7`, (c.days_weighed ?? 0) < 5)}
        {stat('Said on plan', c.adherence != null ? `${Math.round(c.adherence * 100)}%` : null, c.adherence != null && c.adherence < 0.85)}
        {stat('Sleep avg', c.sleep_avg != null ? `${c.sleep_avg}h` : null)}
        {stat('Cardio', c.cardio_min != null ? `${c.cardio_min} min` : null)}
        {stat('Waist', c.waist != null ? `${c.waist}"` : null)}
        {stat('Energy', c.energy != null ? `${c.energy}/10` : null)}
        {stat('Hunger', c.hunger != null ? `${c.hunger}/10` : null)}
        {stat('Stress', c.stress != null ? `${c.stress}/10` : null, c.stress != null && c.stress >= 7)}
        {stat('Digestion', c.digestion != null ? `${c.digestion}/10` : null)}
      </div>
      {summary.daily.length > 0 && (
        <button className="btn-ghost" style={{ marginTop: 8, padding: '5px 10px', fontSize: 12 }} onClick={onToggle}>
          {open ? 'Hide daily breakdown' : 'Show daily breakdown'}
        </button>
      )}
      {open && <div style={{ marginTop: 8 }}><WeekTable summary={summary} /></div>}
    </div>
  )
}

export default function CoachCheckins() {
  const [checkins, setCheckins] = useState([])
  const [clients, setClients] = useState([])
  const [feedback, setFeedback] = useState({})
  const [photoUrls, setPhotoUrls] = useState({})
  const [compareFor, setCompareFor] = useState(null)   // checkin id being compared
  const [compareWith, setCompareWith] = useState({})   // checkin id -> earlier checkin id
  const [priorByClient, setPriorByClient] = useState({}) // client id -> earlier checkins with photos
  const [compareBusy, setCompareBusy] = useState(false)
  const [logging, setLogging] = useState(false)
  const [logForm, setLogForm] = useState(EMPTY_LOG)
  const [snapshot, setSnapshot] = useState({})   // checkin id -> editable snapshot/notes fields
  const [savingId, setSavingId] = useState(null)
  const [savedId, setSavedId] = useState(null)
  const [expanded, setExpanded] = useState(() => new Set())
  const [search, setSearch] = useState('')
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [programs, setPrograms] = useState({})   // clientId -> { label, ... }
  const [assigns, setAssigns] = useState([])     // program_assignments (client_id, week_mode): a Paused program means nothing is due
  const [showDaily, setShowDaily] = useState(() => new Set())   // checkin ids with the 7-day table open
  const [editingId, setEditingId] = useState(null)   // check-in whose responses are being edited

  const cs = useConsults()                            // every client's consultations (Update 226)
  const [consult, setConsult] = useState(null)        // null | { client_id, row? }

  async function load() {
    // select('*') on profiles: naming columns made the whole query fail when one
    // of them hadn't been added yet (a migration not run), which showed
    // "No clients yet" even with clients and check-ins in the database.
    const [{ data: c, error: ce }, { data: p, error: pe }, { data: a }] = await Promise.all([
      supabase.from('checkins').select('*').order('submitted_at', { ascending: false }).limit(200),
      supabase.from('profiles').select('*').eq('role', 'client').neq('plan', 'group').order('full_name'),
      supabase.from('program_assignments').select('client_id, week_mode'),
    ])
    setAssigns(a || [])
    setLoadError(ce || pe ? (ce || pe).message : '')
    setCheckins(c || [])
    setClients((p || []).filter(x => x.status !== 'exited'))
    loadProgramLabels(supabase).then(setPrograms)
    // Seed local edit state for any check-in we haven't already got a draft for —
    // this only fills in missing entries, so an in-progress edit on another card
    // (or this one) survives the reload a save triggers.
    setSnapshot(prev => {
      const next = { ...prev }
      for (const row of c || []) {
        if (next[row.id]) continue
        next[row.id] = {
          status: row.status || 'pending',
          current_macros: row.current_macros || '',
          training_program: row.training_program || '',
          cardio: row.cardio || '',
          steps: row.steps ?? '',
          biofeedback: row.biofeedback || '',
          coach_notes: row.coach_notes || '',
          training_notes: row.training_notes || '',
          nutrition_notes: row.nutrition_notes || '',
          other_notes: row.other_notes || '',
        }
      }
      return next
    })
  }
  useEffect(() => { load() }, [])

  function toggleExpand(clientId) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(clientId)) next.delete(clientId); else next.add(clientId)
      return next
    })
  }

  function updateSnap(checkinId, field, value) {
    setSnapshot(s => ({ ...s, [checkinId]: { ...(s[checkinId] || EMPTY_SNAPSHOT), [field]: value } }))
  }

  async function saveSnapshot(checkinId) {
    const snap = snapshot[checkinId] || EMPTY_SNAPSHOT
    setSavingId(checkinId)
    const { error } = await supabase.from('checkins').update({
      status: snap.status,
      current_macros: snap.current_macros?.trim() || null,
      training_program: snap.training_program?.trim() || null,
      cardio: snap.cardio?.trim() || null,
      steps: snap.steps === '' || snap.steps == null ? null : +snap.steps,
      biofeedback: snap.biofeedback?.trim() || null,
      coach_notes: snap.coach_notes || '',
      training_notes: snap.training_notes || '',
      nutrition_notes: snap.nutrition_notes || '',
      other_notes: snap.other_notes || '',
    }).eq('id', checkinId)
    setSavingId(null)
    if (error) { alert('Could not save: ' + error.message); return }
    setSavedId(checkinId); setTimeout(() => setSavedId(null), 2000)
    load()
  }

  // Grouped by client so a coach reviews one person's whole picture at once,
  // instead of scrolling a mixed feed of everyone's most recent submissions.
  const groups = useMemo(() => {
    const map = {}
    for (const cl of clients) map[cl.id] = { profile: cl, checkins: [] }
    for (const row of checkins) {
      if (!map[row.client_id]) continue   // archived client
      map[row.client_id].checkins.push(row)
    }
    for (const g of Object.values(map)) g.checkins.sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at))
    return Object.values(map).sort((a, b) => {
      const aLatest = a.checkins[0], bLatest = b.checkins[0]
      const aNeeds = aLatest ? (!aLatest.coach_feedback || (aLatest.status || 'pending') !== 'done') : false
      const bNeeds = bLatest ? (!bLatest.coach_feedback || (bLatest.status || 'pending') !== 'done') : false
      if (aNeeds !== bNeeds) return aNeeds ? -1 : 1
      if (!aLatest && !bLatest) return (a.profile.full_name || '').localeCompare(b.profile.full_name || '')
      if (!aLatest) return 1
      if (!bLatest) return -1
      return new Date(bLatest.submitted_at) - new Date(aLatest.submitted_at)
    })
  }, [clients, checkins])

  const filteredGroups = groups
    .filter(g => (g.profile.full_name || '').toLowerCase().includes(search.toLowerCase()))
    .filter(g => {
      if (!onlyNeedsReview) return true
      const latest = g.checkins[0]
      return latest && (!latest.coach_feedback || (latest.status || 'pending') !== 'done')
    })

  async function submitLoggedCheckin() {
    if (!logForm.client_id) { alert('Pick a client first.'); return }
    const { error } = await supabase.from('checkins').insert({
      client_id: logForm.client_id,
      weight: +logForm.weight || null, waist: +logForm.waist || null, sleep_avg: +logForm.sleep_avg || null,
      energy: +logForm.energy, hunger: +logForm.hunger, notes: logForm.notes,
    })
    if (error) { alert('Could not save: ' + error.message); return }
    setLogForm(EMPTY_LOG); setLogging(false)
    load()
  }

  async function loadPhotos(checkin) {
    if (photoUrls[checkin.id]) return photoUrls[checkin.id]
    const entries = Array.isArray(checkin.photos) && checkin.photos.length
      ? checkin.photos
      : (checkin.photo_urls || []).map(p => ({ label: '', path: p }))
    if (!entries.length) return []
    const urls = []
    for (const en of entries) {
      const { data } = await supabase.storage.from('checkin-photos').createSignedUrl(en.path, 3600)
      if (data?.signedUrl) urls.push({ label: en.label, url: data.signedUrl })
    }
    setPhotoUrls(prev => ({ ...prev, [checkin.id]: urls }))
    return urls
  }

  // ---- compare against an earlier week ----
  // The card list is capped at 200 across every client, so a long-tenured
  // client's first check-in may not be in it. Fetch that client's own history
  // on demand instead of comparing against whatever happened to be loaded.
  async function openCompare(c) {
    if (compareFor === c.id) { setCompareFor(null); return }
    setCompareBusy(true)
    setCompareFor(c.id)
    await loadPhotos(c)
    if (!priorByClient[c.client_id]) {
      const { data } = await supabase.from('checkins').select('*')
        .eq('client_id', c.client_id).order('submitted_at', { ascending: false }).limit(60)
      const withPhotos = (data || []).filter(x => countPhotos(x) > 0)
      setPriorByClient(prev => ({ ...prev, [c.client_id]: withPhotos }))
      const earlier = withPhotos.filter(x => new Date(x.submitted_at) < new Date(c.submitted_at))
      // default to the most recent earlier check-in — week-on-week is the
      // comparison you want most often; the whole-journey one is a click away
      const pick = earlier[0]
      if (pick) { setCompareWith(w => ({ ...w, [c.id]: pick.id })); await loadPhotos(pick) }
    }
    setCompareBusy(false)
  }

  async function chooseComparison(currentId, earlier) {
    setCompareWith(w => ({ ...w, [currentId]: earlier.id }))
    await loadPhotos(earlier)
  }

  async function sendMedia(c, rec) {
    const res = await sendReplyMedia(supabase, c, rec)
    if (res.error) return res
    notifyEvent('checkin_reply', { to: c.client_id, checkin: c.id })
    coachBadgesChanged()
    load()
    return res
  }

  async function sendFeedback(id) {
    if (!feedback[id]?.trim()) return
    const { error } = await supabase.from('checkins').update({ coach_feedback: feedback[id].trim(), status: 'done' }).eq('id', id)
    if (error) { alert('That didn’t send: ' + error.message); return }
    notifyEvent('checkin_reply', { to: checkins.find(c => c.id === id)?.client_id, checkin: id })
    coachBadgesChanged()
    setFeedback(f => ({ ...f, [id]: '' }))
    load()
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Review</div>
          <h1 style={{ fontSize: 28, margin: '6px 0 6px' }}>Check-ins & consultations</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setConsult(v => (v ? null : { client_id: '' })); setLogging(false) }}>
            {consult ? <X size={15} /> : <Plus size={15} />} {consult ? 'Close consultation' : 'Add consultation'}
          </button>
          <button className="btn-ghost" style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setLogging(l => !l); setConsult(null) }}>
            {logging ? <X size={15} /> : <Plus size={15} />} {logging ? 'Cancel' : 'Log check-in'}
          </button>
        </div>
      </div>

      {consult && (
        <div className="card" style={{ marginTop: 16, marginBottom: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!consult.row && (
            <select aria-label="Consultation client" value={consult.client_id} onChange={e => setConsult({ client_id: e.target.value })}>
              <option value="">Select client…</option>
              {clients.map(c => <option key={c.id} value={c.id}>{c.full_name || c.email || c.id.slice(0, 8)}{hasDraft(c.id) ? ' (unsaved draft)' : ''}</option>)}
            </select>
          )}
          {consult.client_id && cs.list && (
            <ConsultForm key={consult.client_id + (consult.row?.id || '')} client={clients.find(c => c.id === consult.client_id)} templates={cs.templates} initial={consult.row || null}
              first={!cs.list.some(x => x.client_id === consult.client_id)}
              onDone={saved => { const id = consult.client_id; setConsult(null); if (saved) { cs.reload(); setOnlyNeedsReview(false); setExpanded(e => new Set(e).add(id)) } }} />
          )}
          <ConsultTemplates templates={cs.templates} onChange={cs.reload} />
        </div>
      )}
      {cs.msg && <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>{cs.msg}</p>}

      {logging && (
        <div className="card" style={{ marginTop: 16, marginBottom: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="eyebrow" style={{ fontSize: 10 }}>Fill this out on their behalf — during a call, weigh-in, whatever</span>
          <select value={logForm.client_id} onChange={e => setLogForm({ ...logForm, client_id: e.target.value })}>
            <option value="">Select client…</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.full_name || c.id.slice(0,8)}</option>)}
          </select>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            <input inputMode="decimal" placeholder="Weight" value={logForm.weight} onChange={e => setLogForm({ ...logForm, weight: e.target.value })} />
            <input inputMode="decimal" placeholder="Waist" value={logForm.waist} onChange={e => setLogForm({ ...logForm, waist: e.target.value })} />
            <input inputMode="decimal" placeholder="Sleep hrs" value={logForm.sleep_avg} onChange={e => setLogForm({ ...logForm, sleep_avg: e.target.value })} />
          </div>
          {[['Energy', 'energy'], ['Hunger', 'hunger']].map(([label, key]) => (
            <div key={key}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
                <span>{label}</span><span style={{ color: 'var(--orange-hot)' }}>{logForm[key]}/10</span>
              </div>
              <input type="range" min="1" max="10" value={logForm[key]} onChange={e => setLogForm({ ...logForm, [key]: e.target.value })} style={{ accentColor: 'var(--orange)', padding: 0 }} />
            </div>
          ))}
          <textarea rows="2" placeholder="Notes from the conversation" value={logForm.notes} onChange={e => setLogForm({ ...logForm, notes: e.target.value })} />
          <button className="btn" onClick={submitLoggedCheckin}>Save check-in</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4, marginBottom: 16 }}>
        <input placeholder="Search clients…" value={search} onChange={e => setSearch(e.target.value)} style={{ maxWidth: 260 }} />
        <button className={onlyNeedsReview ? 'btn' : 'btn-ghost'} style={{ padding: '9px 16px', fontSize: 13 }}
          onClick={() => setOnlyNeedsReview(v => !v)}>
          {onlyNeedsReview ? 'Needs review' : 'All clients'}
        </button>
      </div>

      {loadError && <div className="card" style={{ color: '#ff8a80', marginBottom: 12 }}>Couldn't load check-ins: {loadError}</div>}
      {!loadError && clients.length === 0 && <div className="card muted">No clients yet.</div>}
      {clients.length > 0 && filteredGroups.length === 0 && (
        <div className="card muted">{onlyNeedsReview ? 'Nothing needs review right now.' : 'No matches.'}</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {filteredGroups.map(g => {
          const latest = g.checkins[0]
          const isOpen = expanded.has(g.profile.id)
          const consults = (cs.list || []).filter(x => x.client_id === g.profile.id)   // newest first
          const consultCard = x => <ConsultCard key={'consult' + x.id} c={x} onEdit={() => { setLogging(false); setConsult({ client_id: x.client_id, row: x }); window.scrollTo?.(0, 0) }} onDeleted={cs.reload} />
          return (
            <div className="card" key={g.profile.id}>
              <div onClick={() => toggleExpand(g.profile.id)} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <strong style={{ fontSize: 16 }}>
                    <span className="muted" style={{ display: 'inline-block', width: 14 }}>{isOpen ? '▾' : '▸'}</span>
                    {g.profile.full_name || 'Client'}
                  </strong>
                  {latest && <span className="muted" style={{ fontSize: 12.5, marginLeft: 8 }}>Last check-in {new Date(latest.submitted_at).toLocaleDateString()}</span>}
                  {!latest && <span className="muted" style={{ fontSize: 12.5, marginLeft: 8 }}>No check-ins yet</span>}
                  {consults[0] && <span className="muted" style={{ fontSize: 12.5, marginLeft: 8 }}>· Last consultation {new Date(consults[0].consult_date + 'T00:00:00').toLocaleDateString()}</span>}
                  {onPause(g.profile, assigns) && <span className="muted" style={{ fontSize: 12.5, marginLeft: 8 }}>· Paused, nothing due</span>}
                  {!onPause(g.profile, assigns) && (() => {
                    const o = checkinOutlook({ checkinDay: g.profile.checkin_day, frequency: g.profile.checkin_frequency, lastCheckin: latest ? localDateStr(new Date(latest.submitted_at)) : null, today: localDateStr(), startDate: g.profile.start_date || null })
                    if (!o) return null
                    const color = o.status === 'late' ? 'var(--red)' : o.status === 'today' ? 'var(--orange-hot)' : 'var(--white)'
                    return <span style={{ fontSize: 12.5, marginLeft: 8 }}><span className="muted">· Next </span><strong style={{ color }}>{o.status === 'late' ? `${shortDate(o.due)} (${o.late}d late)` : o.status === 'today' ? 'today' : shortDate(o.due)}</strong></span>
                  })()}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {g.profile.start_date && <Chip>Since {fmtDate(g.profile.start_date)}</Chip>}
                  {g.profile.checkin_day != null && g.profile.checkin_day !== undefined && <Chip>{WEEKDAYS[g.profile.checkin_day]}</Chip>}
                  {g.profile.checkin_frequency && g.profile.checkin_frequency !== 'weekly' && <Chip>{freqLabel(g.profile.checkin_frequency).replace(/ \(.*\)/, '')}</Chip>}
                  {g.profile.phase && <Chip><span style={{ textTransform: 'capitalize' }}>{g.profile.phase}</span></Chip>}
                  <Link to={`/coach/review/${g.profile.id}${latest?.period_start ? `?week=${latest.period_start}` : ''}`} onClick={e => e.stopPropagation()}
                    className="btn" style={{ padding: '4px 11px', fontSize: 12, textDecoration: 'none' }}>Week review</Link>
                  {latest && <StatusBadge status={latest.status || 'pending'} />}
                  {latest && !latest.coach_feedback && (
                    <span style={{ color: 'var(--orange-hot)', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Needs reply</span>
                  )}
                </div>
              </div>

              {(g.profile.payment_plan || g.profile.payment_type || g.profile.payment_date || g.profile.contract_ends || g.profile.split_ends) && (
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  {paymentSummary(g.profile, localDateStr())}
                  {g.profile.contract_ends && <> · Contract ends {fmtDate(g.profile.contract_ends)}</>}
                  {g.profile.split_ends && <> · Split ends {fmtDate(g.profile.split_ends)}</>}
                </div>
              )}

              {isOpen && (
                <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {g.checkins.length === 0 && !consults.length && <p className="muted" style={{ fontSize: 13 }}>Nothing submitted yet — you can log one for them above.</p>}
                  {/* newest first, each consultation in its place among the check-ins */}
                  {!g.checkins.length && consults.map(consultCard)}
                  {g.checkins.flatMap((c, i) => {
                    const snap = snapshot[c.id] || EMPTY_SNAPSHOT
                    const day = itemDate(c), newer = i ? itemDate(g.checkins[i - 1]) : null
                    const above = consults.filter(x => x.consult_date >= day && (!newer || x.consult_date < newer))
                    const below = i === g.checkins.length - 1 ? consults.filter(x => x.consult_date < day) : []
                    const card = (
                      <div key={c.id} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 14 }}>
                        <ClientFieldsStrip profile={g.profile} program={programs[g.profile.id]} />
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                          <span className="muted" style={{ fontSize: 13 }}>{new Date(c.submitted_at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                          <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                            {!c.coach_feedback && <span style={{ color: 'var(--orange-hot)', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Needs review</span>}
                            <button className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setEditingId(id => id === c.id ? null : c.id)}>
                              {editingId === c.id ? 'Close editor' : 'Edit responses'}
                            </button>
                          </span>
                        </div>
                        {editingId === c.id && (
                          <CheckinEditor checkin={c} onCancel={() => setEditingId(null)}
                            onSaved={row => { setCheckins(list => list.map(x => x.id === row.id ? row : x)); setEditingId(null) }} />
                        )}
                        {c.period_start
                          ? <AutoWeek c={c} open={showDaily.has(c.id)} onToggle={() => setShowDaily(prev => {
                              const next = new Set(prev); if (next.has(c.id)) next.delete(c.id); else next.add(c.id); return next
                            })} />
                          : <div className="muted" style={{ fontSize: 13.5, marginTop: 8 }}>
                              {c.weight && <>Weight <strong style={{ color: 'var(--white)' }}>{c.weight}</strong> · </>}
                              {c.waist && <>Waist <strong style={{ color: 'var(--white)' }}>{c.waist}</strong> · </>}
                              {c.sleep_avg && <>Sleep <strong style={{ color: 'var(--white)' }}>{c.sleep_avg}h</strong> · </>}
                              {c.energy != null && <>Energy <strong style={{ color: 'var(--white)' }}>{c.energy}/10</strong> · </>}
                              {c.hunger != null && <>Hunger <strong style={{ color: 'var(--white)' }}>{c.hunger}/10</strong></>}
                            </div>}
                        <WeekNumbers c={c} profile={g.profile} />
                        {c.notes && <p style={{ fontSize: 14, marginTop: 8, lineHeight: 1.5 }}>{c.notes}</p>}

                        {Array.isArray(c.form_responses) && c.form_responses.length > 0 && (
                          <div style={{ marginTop: 10, background: 'var(--steel)', borderRadius: 8, padding: '10px 12px' }}>
                            {c.form_name && <div className="eyebrow" style={{ fontSize: 10, marginBottom: 6 }}>{c.form_name}</div>}
                            {c.form_responses.map((r, i) => (
                              <div key={i} style={{ fontSize: 13.5, marginBottom: 5 }}>
                                <span className="muted">{r.label}</span>
                                <div style={{ fontWeight: 600, marginTop: 1 }}>{answerText(r)}</div>
                              </div>
                            ))}
                          </div>
                        )}

                        {((c.photos?.length || 0) > 0 || (c.photo_urls?.length || 0) > 0) && (
                          <div style={{ marginTop: 10 }}>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: photoUrls[c.id] ? 8 : 0 }}>
                              {!photoUrls[c.id] && (
                                <button className="btn-ghost" onClick={() => loadPhotos(c)}>View {countPhotos(c)} photo(s)</button>
                              )}
                              <button className="btn-ghost" onClick={() => openCompare(c)}>
                                {compareFor === c.id ? 'Close compare' : '⇄ Compare to earlier'}
                              </button>
                            </div>

                            {photoUrls[c.id] && compareFor !== c.id && (
                              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                {photoUrls[c.id].map((ph, i) => (
                                  <figure key={i} style={{ margin: 0 }}>
                                    <img src={ph.url} alt={ph.label || 'progress'} style={{ height: 170, borderRadius: 8, display: 'block' }} />
                                    {ph.label && <figcaption className="eyebrow" style={{ fontSize: 9, textAlign: 'center', marginTop: 4 }}>{ph.label}</figcaption>}
                                  </figure>
                                ))}
                              </div>
                            )}

                            {compareFor === c.id && (() => {
                              const prior = (priorByClient[c.client_id] || [])
                                .filter(x => new Date(x.submitted_at) < new Date(c.submitted_at))
                              const chosenId = compareWith[c.id]
                              const chosen = prior.find(x => x.id === chosenId) || null
                              const pairs = chosen ? pairPhotos(photoUrls[c.id] || [], photoUrls[chosen.id] || []) : []
                              const delta = chosen ? weightDelta(c, chosen) : null
                              return (
                                <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10 }}>
                                  {compareBusy && <p className="muted" style={{ fontSize: 12 }}>Loading…</p>}
                                  {!compareBusy && prior.length === 0 && (
                                    <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                                      No earlier check-in with photos for {g.profile.full_name || 'this client'} — this is the first one.
                                    </p>
                                  )}
                                  {prior.length > 0 && (
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                                      <span className="eyebrow" style={{ fontSize: 9.5 }}>Compare to</span>
                                      {/* the very first check-in is the comparison that
                                          actually sells the transformation, so it gets its
                                          own button rather than being buried in the list */}
                                      <button className={chosenId === prior[prior.length - 1].id ? 'btn' : 'btn-ghost'}
                                        style={{ padding: '4px 9px', fontSize: 11.5 }}
                                        onClick={() => chooseComparison(c.id, prior[prior.length - 1])}>
                                        First ever
                                      </button>
                                      {prior.slice(0, 6).map(p => (
                                        <button key={p.id} className={chosenId === p.id ? 'btn' : 'btn-ghost'}
                                          style={{ padding: '4px 9px', fontSize: 11.5 }}
                                          onClick={() => chooseComparison(c.id, p)}>
                                          {new Date(p.submitted_at).toLocaleDateString()}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  {chosen && (
                                    <>
                                      <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                                        {new Date(chosen.submitted_at).toLocaleDateString()} → {new Date(c.submitted_at).toLocaleDateString()}
                                        {delta && <span style={{ color: 'var(--orange-hot)', marginLeft: 8, fontWeight: 700 }}>{delta.text}</span>}
                                      </div>
                                      {pairs.length > 0 && !pairs[0].matched && (
                                        <p className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
                                          One of these check-ins has untagged photos, so these are lined up in order rather than by pose.
                                        </p>
                                      )}
                                      {pairs.map((pr, i) => (
                                        <div key={i} style={{ marginBottom: 10 }}>
                                          <div className="eyebrow" style={{ fontSize: 9.5, marginBottom: 3 }}>{pr.label}</div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                                            {[pr.then, pr.now].map((ph, j) => (
                                              <div key={j}>
                                                {ph
                                                  ? <img src={ph.url} alt={pr.label} style={{ width: '100%', borderRadius: 8, display: 'block' }} />
                                                  : <div className="muted" style={{ fontSize: 11, padding: '20px 6px', textAlign: 'center', border: '1px dashed var(--line)', borderRadius: 8 }}>
                                                      no {pr.label.toLowerCase()} shot
                                                    </div>}
                                                <div className="muted" style={{ fontSize: 10, textAlign: 'center', marginTop: 3 }}>
                                                  {j === 0 ? new Date(chosen.submitted_at).toLocaleDateString() : 'Now'}
                                                </div>
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      ))}
                                    </>
                                  )}
                                </div>
                              )
                            })()}
                          </div>
                        )}

                        <div style={{ marginTop: 10, background: 'var(--steel)', borderRadius: 8, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <span className="eyebrow" style={{ fontSize: 10 }}>Coach snapshot</span>
                            <div style={{ display: 'flex', gap: 6 }}>
                              {['pending', 'done'].map(s => (
                                <button key={s} className={snap.status === s ? 'btn' : 'btn-ghost'} style={{ padding: '4px 10px', fontSize: 11 }}
                                  onClick={() => updateSnap(c.id, 'status', s)}>{s === 'done' ? 'Done' : 'Pending'}</button>
                              ))}
                            </div>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                            <input placeholder="Current macros" value={snap.current_macros} onChange={e => updateSnap(c.id, 'current_macros', e.target.value)} style={{ fontSize: 13, padding: '8px 10px' }} />
                            <input placeholder="Training program" value={snap.training_program} onChange={e => updateSnap(c.id, 'training_program', e.target.value)} style={{ fontSize: 13, padding: '8px 10px' }} />
                            <input placeholder="Cardio" value={snap.cardio} onChange={e => updateSnap(c.id, 'cardio', e.target.value)} style={{ fontSize: 13, padding: '8px 10px' }} />
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                            <input inputMode="numeric" placeholder="Steps" value={snap.steps} onChange={e => updateSnap(c.id, 'steps', e.target.value)} style={{ fontSize: 13, padding: '8px 10px' }} />
                            <input placeholder="Biofeedback (sleep, DOMS, energy…)" value={snap.biofeedback} onChange={e => updateSnap(c.id, 'biofeedback', e.target.value)} style={{ fontSize: 13, padding: '8px 10px' }} />
                          </div>
                          <div>
                            <label className="muted" style={{ fontSize: 11 }}>Notes</label>
                            <textarea rows="2" placeholder="General notes" value={snap.coach_notes} onChange={e => updateSnap(c.id, 'coach_notes', e.target.value)} />
                          </div>
                          <div>
                            <label className="muted" style={{ fontSize: 11 }}>Training notes</label>
                            <textarea rows="2" placeholder="What changed in the program" value={snap.training_notes} onChange={e => updateSnap(c.id, 'training_notes', e.target.value)} />
                          </div>
                          <div>
                            <label className="muted" style={{ fontSize: 11 }}>Nutrition notes</label>
                            <textarea rows="2" placeholder="What changed with macros/food" value={snap.nutrition_notes} onChange={e => updateSnap(c.id, 'nutrition_notes', e.target.value)} />
                          </div>
                          <div>
                            <label className="muted" style={{ fontSize: 11 }}>Other notes</label>
                            <textarea rows="2" placeholder="Anything else worth remembering" value={snap.other_notes} onChange={e => updateSnap(c.id, 'other_notes', e.target.value)} />
                          </div>
                          <div>
                            <button className="btn" style={{ padding: '8px 16px', fontSize: 12 }} onClick={() => saveSnapshot(c.id)} disabled={savingId === c.id}>
                              {savingId === c.id ? 'Saving…' : savedId === c.id ? 'Saved ✓' : 'Save'}
                            </button>
                          </div>
                        </div>

                        {c.coach_feedback && (
                          <div style={{ marginTop: 10, borderLeft: '3px solid var(--green)', paddingLeft: 10, fontSize: 13.5 }} className="muted">
                            Feedback sent:
                            <CommentBody text={c.coach_feedback} media={c.feedback_media} />
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                          {!c.coach_feedback && <>
                            <input placeholder="Write feedback…" value={feedback[c.id] || ''} onChange={e => setFeedback(f => ({ ...f, [c.id]: e.target.value }))} onKeyDown={e => e.key === 'Enter' && sendFeedback(c.id)} style={{ flex: '1 1 220px' }} />
                            <button className="btn" style={{ whiteSpace: 'nowrap' }} onClick={() => sendFeedback(c.id)}>Send</button>
                          </>}
                          {/* voice / video reply, saved on the check-in (Update 202) */}
                          <ReplyRecorder kind="audio" onSend={rec => sendMedia(c, rec)} />
                          <ReplyRecorder kind="video" onSend={rec => sendMedia(c, rec)} />
                          <ReplyRecorder kind="screen" onSend={rec => sendMedia(c, rec)} />
                        </div>
                      </div>
                    )
                    return [...above.map(consultCard), card, ...below.map(consultCard)]
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
