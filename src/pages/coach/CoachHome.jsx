import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Square, MessageCircle, MessageSquare, ClipboardList, MoreVertical, Target, CalendarDays, Dumbbell, Leaf, CalendarCheck, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { localDateStr, logDate, mondayOf } from '../../lib/weeks'
import { checkinDueDate, daysBetween, addDays } from '../../lib/dashboard'
import { EFFORT, effortOf, loadByDate, dateRange } from '../../lib/clientRx'
import { complianceStart, countedDays, pctSince, dueSince, daysSinceCounted, onPause, lifestyleDays, latestDay } from '../../lib/compliance'
import { countedLogs } from '../../lib/foodlog'
import { checkinCard, missedInARow } from '../../lib/coachRoster'
import { loadProgramSchedule, sessionsOnDate } from '../../lib/conditioning'
import Avatar from '../Avatar'
import { useAuth } from '../../context/AuthContext'
import CheckinFeedCard, { needsReply } from './CheckinFeedCard'
import SessionThread from '../SessionThread'
import TodayAgenda from './TodayAgenda'
import ClientEventsCard from './ClientEventsCard'
import SetupStatusCard from './SetupStatusCard'
import ProgramsEndingCard from './ProgramsEndingCard'
import CheckinTexts from './CheckinTexts'
import { fetchAll } from '../../lib/fetchAll'

// One color per kind of thing that needs attention, used on the filter chips,
// the row badges and the touchpoint pop-up so a color always means the same thing.
// Orange stays the brand color; red is only for late / falling behind.
const TAG = {
  exercise:  { color: '#3FA9E8', Icon: Dumbbell },
  lifestyle: { color: '#3DBFA8', Icon: Leaf },
  checkin:   { color: '#E0B341', Icon: CalendarCheck },
  consult:   { color: '#9B87F5', Icon: Users },
  late:      { color: '#E05555', Icon: CalendarCheck },
  low:       { color: '#E05555', Icon: Target },
  missed:    { color: '#3FA9E8', Icon: Dumbbell },
}
// Left stripe on a Needs Attention card: red only for the worst (check-in 14+
// days late), orange for 7+ days late or under 50% compliance, grey otherwise,
// so the red ones still stand out when most of the roster is behind.
export function urgencyColor(lateDays, lowCompliance) {
  if ((lateDays || 0) >= 14) return TAG.late.color
  if ((lateDays || 0) >= 7 || lowCompliance) return 'var(--orange)'
  return '#4A4A4A'
}
function Tag({ kind, children, small }) {
  const { color, Icon } = TAG[kind]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: small ? 10.5 : 11.5, fontWeight: 700,
      padding: small ? '2px 8px' : '3px 10px', borderRadius: 20, background: color + '24', border: `1px solid ${color}66`, color }}>
      <Icon size={small ? 11 : 12.5} strokeWidth={2.5} />{children}
    </span>
  )
}

function startOfWeek(d = new Date()) {
  const day = (d.getDay() + 6) % 7 // Monday = 0
  const monday = new Date(d); monday.setDate(d.getDate() - day); monday.setHours(0,0,0,0)
  return monday
}
// Days past this client's check-in due date at their frequency (negative = not
// due yet; 999 = never checked in and no day set).
function checkinLate(c, checkins) {
  const last = checkins?.find(ci => ci.client_id === c.id)
  const today = localDateStr()
  // nothing before their compliance start counts as late (Update 205)
  const due = dueSince(checkinDueDate({ checkinDay: c.checkin_day, frequency: c.checkin_frequency, lastCheckin: last ? localDateStr(new Date(last.submitted_at)) : null, today, startDate: c.start_date }), complianceStart(c), c.checkin_day)
  return due ? daysBetween(due, today) : 999
}
function daysAgo(dateStr) { return Math.floor((Date.now() - new Date(dateStr).getTime()) / 864e5) }

function Ring({ pct, color, label }) {
  const r = 30, c = 2 * Math.PI * r
  return (
    <div style={{ textAlign: 'center' }}>
      <svg width="72" height="72" viewBox="0 0 72 72">
        <circle cx="36" cy="36" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
        <circle cx="36" cy="36" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (Math.min(100, pct ?? 0) / 100) * c}
          transform="rotate(-90 36 36)" />
        <text x="36" y="41" textAnchor="middle" fontSize="16" fontWeight="800" fill="var(--white)">{pct === null || pct === undefined ? '–' : `${pct}%`}</text>
      </svg>
      <div className="muted" style={{ fontSize: 10.5, marginTop: 2 }}>{label}</div>
    </div>
  )
}

export default function CoachHome() {
  const [clients, setClients] = useState([])
  const [groupClients, setGroupClients] = useState([])   // Update 208: group plan, Needs Attention only
  const [scope, setScope] = useState('everyone')        // Needs Attention: everyone | coaching | group
  const [statuses, setStatuses] = useState({})     // clientId -> { exercise, lifestyle, checkin }
  const [contacted, setContacted] = useState(new Set())
  const [filter, setFilter] = useState('all')
  const [feedClient, setFeedClient] = useState('')
  const [feedTab, setFeedTab] = useState('exercises')
  const [feed, setFeed] = useState([])
  const [toReply, setToReply] = useState(0)          // check-ins still waiting on a reply (Update 198)
  const [onlyToReply, setOnlyToReply] = useState(true)
  const { inboxId } = useAuth() || {}
  const [threads, setThreads] = useState(undefined)   // Update 201: 'client|kind|date' -> comments; null before migration 201
  const [insightOpen, setInsightOpen] = useState(null)
  const [moreMenu, setMoreMenu] = useState(null)
  const [clientStats, setClientStats] = useState({})
  const [expandedClient, setExpandedClient] = useState(null)
  const [pipeline, setPipeline] = useState(null)   // null until loaded; widget hides if empty
  const todayStr = localDateStr()

  // Pipeline summary for the Home widget. Deliberately its own small query —
  // the coach dashboard already loads plenty and leads are unrelated to clients.
  async function loadPipeline() {
    const [{ data: stagesData }, { data: leadsData }] = await Promise.all([
      supabase.from('lead_stages').select('*').order('position'),
      supabase.from('leads').select('id, full_name, stage_id, deal_size, archived, stage_changed_at, next_action, next_action_date'),
    ])
    const stages = stagesData || []
    const leads = leadsData || []
    const wonId = stages.find(s => s.is_won)?.id
    const lostId = stages.find(s => s.is_lost)?.id
    const open = leads.filter(l => !l.archived && l.stage_id !== wonId && l.stage_id !== lostId)
    const now = new Date()
    const wonThisMonth = leads.filter(l => {
      if (l.stage_id !== wonId) return false
      const d = new Date(l.stage_changed_at)
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    })
    // Compared as strings against local today — parsing 'YYYY-MM-DD' as a Date
    // treats it as UTC and would mark today's follow-ups overdue.
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
    const due = leads
      .filter(l => !l.archived && l.next_action_date && l.next_action_date <= today)
      .sort((a, b) => a.next_action_date.localeCompare(b.next_action_date))
    setPipeline({
      open: open.length,
      value: open.reduce((s, l) => s + (Number(l.deal_size) || 0), 0),
      cold: open.filter(l => daysAgo(l.stage_changed_at) >= 7).length,
      won: wonThisMonth.length,
      total: leads.length,
      due,
      today,
    })
  }

  async function completeLeadAction(leadId) {
    const { error } = await supabase.rpc('complete_next_action', { target_lead_id: leadId, outcome: '' })
    if (error) { alert('Could not mark that done: ' + error.message); return }
    loadPipeline()
  }

  const [loading, setLoading] = useState(true)
  const [onboarding, setOnboarding] = useState({})
  const [view, setView] = useState('attention') // 'attention' | 'insights'
  const [insights, setInsights] = useState({})
  const [lastContactMap, setLastContactMap] = useState({})
  const [sessions, setSessions] = useState({})
  const [openTouchpoint, setOpenTouchpoint] = useState(null)
  const [ratings, setRatings] = useState({})
  const [healthPoints, setHealthPoints] = useState({})
  const [flags, setFlags] = useState([])

  async function load(tab = feedTab) {   // tab passed in: state hasn't updated yet when a feed tab is clicked
    setLoading(true)
    const [{ data: everyone }, { data: assigns }, { data: workoutLogs }, { data: dailyLogs }, { data: checkins }, { data: msgs }, { data: mealLogs }, { data: ratingsData }, { data: flagsData }, { data: habitLogs }] = await Promise.all([
      supabase.from('profiles').select('*').eq('role', 'client').neq('status', 'exited').order('full_name'),
      supabase.from('program_assignments').select('*'),
      // every row for the last 60 days (Update 207): a fixed limit cut off whole
      // clients once the roster grew, so real workouts looked missed
      fetchAll(() => supabase.from('workout_logs').select('client_id, exercise_name, logged_at, weight, reps, rir, result_text, logged_date, session_track').gte('logged_at', new Date(Date.now() - 60 * 864e5).toISOString()).order('logged_at', { ascending: false }).order('id')),
      fetchAll(() => supabase.from('daily_logs').select('*').gte('log_date', addDays(localDateStr(), -60)).order('log_date', { ascending: false }).order('id')),
      fetchAll(() => supabase.from('checkins').select('*').gte('submitted_at', new Date(Date.now() - 60 * 864e5).toISOString()).order('submitted_at', { ascending: false }).order('id')),
      supabase.from('messages').select('sender_id, recipient_id, created_at'),
      fetchAll(() => supabase.from('meal_logs').select('client_id, protein_g, logged_on, meal').gte('logged_on', addDays(localDateStr(), -30)).order('logged_on', { ascending: false }).order('id')),
      supabase.from('client_ratings').select('*'),
      supabase.from('exercise_flags').select('*, program_exercises(name)').eq('resolved', false).order('created_at', { ascending: false }),
      fetchAll(() => supabase.from('habit_logs').select('client_id, log_date').gte('log_date', addDays(localDateStr(), -60)).order('log_date').order('id')),
    ])
    // 1:1 clients drive every panel on Home; group clients (Update 208) only
    // appear in Needs Attention, so they're no longer invisible there
    const cl = (everyone || []).filter(c => c.plan !== 'group')
    const grp = (everyone || []).filter(c => c.plan === 'group')
    setGroupClients(grp)
    const lifeSrc = { daily: dailyLogs || [], meals: mealLogs || [], habits: habitLogs || [], checkins: checkins || [] }
    setClients(cl || [])
    setToReply((checkins || []).filter(c => (cl || []).some(x => x.id === c.client_id) && needsReply(c)).length)
    const ratingsMap = Object.fromEntries((ratingsData || []).map(r => [r.client_id, r]))
    setRatings(ratingsMap)
    setFlags(flagsData || [])

    const weekStart = startOfWeek()
    const contactedSet = new Set()
    const lastContact = {}
    for (const m of msgs || []) {
      if (!cl?.some(c => c.id === m.recipient_id)) continue
      if (new Date(m.created_at) >= weekStart) contactedSet.add(m.recipient_id)
      if (!lastContact[m.recipient_id] || new Date(m.created_at) > new Date(lastContact[m.recipient_id])) lastContact[m.recipient_id] = m.created_at
    }
    setContacted(contactedSet)
    setLastContactMap(lastContact)

    // Lifting compliance counts lifting sessions only; conditioning has its own
    // place (Train page, logs) and the activity feed below still shows everything.
    const liftLogs = (workoutLogs || []).filter(w => w.session_track !== 'conditioning')
    const sessionCounts = {}
    for (const w of liftLogs) {
      const key = w.client_id
      ;(sessionCounts[key] ||= new Set()).add(logDate(w))
    }
    setSessions(Object.fromEntries(Object.entries(sessionCounts).map(([k,v]) => [k, v.size])))

    const st = {}
    for (const c of everyone || []) {
      const isGroupPlan = c.plan === 'group'
      // a paused program (Update 197) isn't due and doesn't drag compliance down
      const hasAssignment = assigns?.some(a => a.client_id === c.id && a.week_mode !== 'paused')
      const lastWorkout = liftLogs.find(w => w.client_id === c.id)
      // counted from their compliance start (Update 205): someone who hasn't
      // trained since before it is only due once the start is 3 days back
      const cStartDue = complianceStart(c)
      const exerciseDue = hasAssignment && daysSinceCounted(lastWorkout ? logDate(lastWorkout) : null, cStartDue) >= 3
      // Update 208: food, weigh-ins, typed steps, readiness, habits, check-ins
      // all count; an Apple Health sync on its own doesn't
      const lifestyleDue = daysSinceCounted(latestDay(lifestyleDays(c.id, lifeSrc)), cStartDue) >= 2
      // group plans have no weekly check-in or consults (Update 166)
      const lateBy = isGroupPlan ? -1 : checkinLate(c, checkins)
      const checkinDue = lateBy >= 0
      // Update 159: a day or more past their check-in date (999 = no schedule, not "late")
      const checkinLateDays = lateBy >= 1 && lateBy < 999 ? lateBy : 0
      const consultDue = !isGroupPlan && (!lastContact[c.id] || daysAgo(lastContact[c.id]) >= 5)

      // ~4x/wk expected, only over days since their compliance start (Update 194);
      // under 4 counted days is too little to judge, so no badge yet
      const cStart = complianceStart(c)
      const win14 = dateRange(localDateStr(), 14)
      const counted14 = countedDays(win14, cStart)
      const last14Days = new Set(
        liftLogs.filter(w => w.client_id === c.id && daysAgo(w.logged_at) <= 14).map(w => logDate(w)).filter(d => !cStart || d >= cStart)
      ).size
      const compliancePct = hasAssignment && counted14 >= 4 ? Math.round((last14Days / (8 * counted14 / 14)) * 100) : null

      st[c.id] = onPause(c, assigns)
        // on pause (status or program): nothing is due, so they drop out of Needs Attention
        ? { exercise: false, lifestyle: false, checkin: false, checkinLateDays: 0, consult: false, compliancePct: null, paused: true }
        : { exercise: exerciseDue, lifestyle: lifestyleDue, checkin: checkinDue, checkinLateDays, consult: consultDue, compliancePct }
    }
    setStatuses(st)
    missedRuns(everyone || [], assigns || []).then(runs => {
      if (runs) setStatuses(prev => Object.fromEntries(Object.entries(prev).map(([id, s]) => [id, { ...s, missedRun: runs[id] || 0 }])))
    }).catch(() => {})

    // per-client expanded-view stats: last-28-day compliance grid, totals, streak, 30d percentages
    const cs = {}
    for (const c of everyone || []) {
      // only days from their compliance start count (Update 205)
      const cStart = complianceStart(c)
      const workoutDates = new Set(liftLogs.filter(w => w.client_id === c.id).map(w => logDate(w)).filter(d => !cStart || d >= cStart))
      const lifestyleDates = lifestyleDays(c.id, lifeSrc)

      const today = new Date(); today.setHours(0, 0, 0, 0)
      // build a 4-week grid, Monday-first, ending on the current week
      const gridStart = new Date(today)
      const todayDow = (today.getDay() + 6) % 7
      gridStart.setDate(today.getDate() - todayDow - 21) // back to the Monday, 3 weeks before this week
      const grid = []
      for (let week = 0; week < 4; week++) {
        const row = []
        for (let day = 0; day < 7; day++) {
          const d = new Date(gridStart); d.setDate(gridStart.getDate() + week * 7 + day)
          const iso = localDateStr(d)
          row.push({ date: iso, isToday: iso === localDateStr(today), isFuture: d > today || (cStart && iso < cStart), hit: workoutDates.has(iso) })
        }
        grid.push(row)
      }

      // streak: consecutive days (walking backward from today) with a logged workout
      let streak = 0
      for (let i = 0; i < 90; i++) {
        const d = new Date(today); d.setDate(today.getDate() - i)
        if (workoutDates.has(localDateStr(d))) streak++
        else break
      }

      const last7Hit = [...Array(7)].filter((_, i) => {
        const d = new Date(today); d.setDate(today.getDate() - i)
        return workoutDates.has(localDateStr(d))
      }).length

      // 30-day rings count only days since their compliance start (Update 194)
      const win30 = dateRange(localDateStr(today), 30)
      const exP = pctSince(workoutDates, win30, complianceStart(c))
      const lsP = pctSince(lifestyleDates, win30, complianceStart(c))

      cs[c.id] = {
        grid, totalWorkouts: workoutDates.size, bestStreak: streak, last7Hit,
        exercisePct30: exP, lifestylePct30: lsP,
        compliancePct30: exP === null ? null : Math.round((exP + lsP) / 2),
      }
    }
    setClientStats(cs)

    const hp = {}
    for (const c of cl || []) {
      const late = st[c.id]?.paused ? -1 : checkinLate(c, checkins)
      const checkinLight = late <= 0 ? 'green' : late <= 3 ? 'yellow' : 'red'

      const s = st[c.id]
      const programLight = s.exercise ? 'red' : s.lifestyle ? 'yellow' : 'green'

      const r = ratingsMap[c.id] || {}
      const lights = [checkinLight, programLight, r.retention, r.mindset].filter(Boolean)
      const overall = lights.includes('red') ? 'red' : lights.includes('yellow') ? 'yellow' : 'green'
      hp[c.id] = { overall, checkinLight, programLight, retention: r.retention, mindset: r.mindset }
    }
    setHealthPoints(hp)

    const onb = {}
    for (const c of cl || []) {
      const items = [
        { label: 'Program assigned', done: assigns?.some(a => a.client_id === c.id) },
        { label: 'Start date set', done: !!assigns?.find(a => a.client_id === c.id)?.start_date },
        { label: 'Macros set', done: (c.protein_g > 0 || c.calories > 0) },
        { label: 'First workout logged', done: workoutLogs?.some(w => w.client_id === c.id) },
        { label: 'First check-in submitted', done: checkins?.some(ci => ci.client_id === c.id) },
      ]
      const done = items.filter(i => i.done).length
      onb[c.id] = { items, pct: Math.round(done / items.length * 100) }
    }
    setOnboarding(onb)

    const ins = {}
    const today = new Date()
    for (const c of cl || []) {
      const chips = []
      const daily = (dailyLogs || []).filter(d => d.client_id === c.id)
      const workouts = liftLogs.filter(w => w.client_id === c.id)
      const meals = (mealLogs || []).filter(m => m.client_id === c.id)
      const checkinsC = (checkins || []).filter(ci => ci.client_id === c.id)

      // steps consistency (last 7 days)
      const last7 = daily.filter(d => (today - new Date(d.log_date)) / 864e5 <= 7)
      const stepsLogged = last7.filter(d => d.steps).length
      if (stepsLogged >= 5) chips.push({ tone: 'good', text: 'Daily step counts have been very consistent' })
      else if (last7.length > 0 && stepsLogged <= 1) chips.push({ tone: 'warn', text: "Steps haven't been logged much this week" })

      // weight trend (7d vs prior)
      const weighed = daily.filter(d => d.weight).sort((a,b) => new Date(a.log_date) - new Date(b.log_date))
      if (weighed.length >= 2) {
        const recent = weighed.filter(d => (today - new Date(d.log_date)) / 864e5 <= 7)
        if (recent.length >= 2) {
          const delta = recent[recent.length-1].weight - recent[0].weight
          if (delta <= -1) chips.push({ tone: 'good', text: `Weight trending down ${Math.abs(delta).toFixed(1)} lbs this week` })
          else if (delta >= 1) chips.push({ tone: 'neutral', text: `Weight trending up ${delta.toFixed(1)} lbs this week` })
        }
      }

      // training consistency: this week vs last week (distinct days logged)
      const daysInRange = (arr, from, to) => new Set(arr.filter(w => { const d = (today - new Date(w.logged_at)) / 864e5; return d >= from && d < to }).map(w => logDate(w))).size
      const thisWk = daysInRange(workouts, 0, 7), lastWk = daysInRange(workouts, 7, 14)
      if (thisWk >= 4) chips.push({ tone: 'good', text: 'Moving with great consistency this week!' })
      else if (lastWk > 0 && thisWk < lastWk) chips.push({ tone: 'warn', text: `Training days dropped from ${lastWk} to ${thisWk} this week` })

      // protein adherence (last 5 logged days vs target)
      const target = c.protein_g
      if (target > 0 && meals.length > 0) {
        const byDay = {}
        for (const m of countedLogs(meals)) byDay[m.logged_on] = (byDay[m.logged_on] || 0) + (m.protein_g || 0)
        const recentDays = Object.entries(byDay).sort((a,b) => new Date(b[0]) - new Date(a[0])).slice(0, 5)
        const hitCount = recentDays.filter(([,p]) => p >= target * 0.9).length
        if (recentDays.length >= 3 && hitCount === recentDays.length) chips.push({ tone: 'good', text: 'Protein target hit consistently lately' })
        else if (recentDays.length >= 3 && hitCount === 0) chips.push({ tone: 'warn', text: 'Protein has been under target across recent logged days' })
      }

      // check-in streak
      if (checkinsC.length >= 4) chips.push({ tone: 'good', text: `${checkinsC.length} check-ins submitted in a row` })

      if (chips.length > 0) ins[c.id] = chips
    }
    setInsights(ins)

    // effort + minutes for the feed cards (Update 190); empty before its migration
    const { data: fbRows, error: fbErr } = await supabase.from('session_feedback').select('*').gte('session_date', addDays(localDateStr(), -21)).limit(500)
    buildFeed(tab, cl || [], workoutLogs || [], dailyLogs || [], checkins || [], fbErr ? [] : fbRows || [])
    setLoading(false)
  }

  function buildFeed(tab, cl, workoutLogs, dailyLogs, checkins, feedback = []) {
    const nameOf = id => cl.find(c => c.id === id)?.full_name || 'Client'
    // archived clients aren't in cl; keep their old activity out of the feed
    const ids = new Set(cl.map(c => c.id))
    workoutLogs = workoutLogs.filter(x => ids.has(x.client_id)); dailyLogs = dailyLogs.filter(x => ids.has(x.client_id)); checkins = checkins.filter(x => ids.has(x.client_id))
    if (tab === 'exercises') {
      const byDay = {}
      for (const w of workoutLogs) {
        const key = w.client_id + logDate(w)
        if (!byDay[key]) byDay[key] = { client_id: w.client_id, date: w.logged_at, day: logDate(w), items: [] }
        byDay[key].items.push(w.exercise_name)
      }
      setFeed(Object.values(byDay).slice(0, 15).map(d => {
        const fb = feedback.filter(f => f.client_id === d.client_id && f.session_date === d.day)
        return {
          id: d.client_id + d.date, client_id: d.client_id, name: nameOf(d.client_id), date: d.date, kind: 'workout', refDate: d.day,
          title: fb.map(f => f.day_label).filter(Boolean).join(' + ') || 'Workout logged', body: [...new Set(d.items)].slice(0,5).join(', '),
          workout: {
            effort: fb.map(effortOf).filter(Boolean).pop() || null,
            minutes: fb.reduce((n, f) => n + (Number(f.minutes) || 0), 0) || null,
            trend: loadByDate(workoutLogs.filter(x => x.client_id === d.client_id), dateRange(d.day, 7)),
          },
        }
      }))
    } else if (tab === 'lifestyle') {
      setFeed(dailyLogs.slice(0, 15).map(d => ({
        id: d.client_id + d.log_date, client_id: d.client_id, name: nameOf(d.client_id), date: d.log_date, kind: 'lifestyle', refDate: d.log_date,
        title: 'Daily log', body: [d.weight ? `${d.weight} lbs` : null, d.steps ? `${d.steps.toLocaleString()} steps` : null].filter(Boolean).join(' · ') || 'Logged',
      })))
    } else {
      // Update 198: waiting-for-a-reply first, then the newest
      const sorted = [...checkins].sort((a, b) => (needsReply(b) - needsReply(a)) || String(b.submitted_at).localeCompare(String(a.submitted_at)))
      setFeed(sorted.slice(0, 30).map(c => ({
        id: c.id || c.client_id + c.submitted_at, client_id: c.client_id, name: nameOf(c.client_id), date: c.submitted_at,
        title: 'Weekly check-in', body: '', checkin: checkinCard(c), raw: c,
      })))
    }
  }

  useEffect(() => { load(); loadPipeline() }, [])

  // Update 201: one query for every comment thread on the visible feed cards
  useEffect(() => {
    const items = feed.filter(i => i.kind && i.refDate)
    if (!items.length) { setThreads({}); return }
    setThreads(undefined)
    let live = true
    supabase.from('session_comments').select('*')
      .in('client_id', [...new Set(items.map(i => i.client_id))])
      .in('kind', [...new Set(items.map(i => i.kind))])
      .in('ref_date', [...new Set(items.map(i => i.refDate))])
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!live) return
        if (error) return setThreads(null)
        const m = {}
        for (const r of data || []) (m[`${r.client_id}|${r.kind}|${r.ref_date}`] ||= []).push(r)
        setThreads(m)
      })
    return () => { live = false }
  }, [feed])

  // Needs Attention covers group clients too (Update 208)
  const attention = scope === 'coaching' ? clients : scope === 'group' ? groupClients : [...clients, ...groupClients]
  const counts = {
    exercise: attention.filter(c => statuses[c.id]?.exercise || statuses[c.id]?.missedRun >= 2).length,
    lifestyle: attention.filter(c => statuses[c.id]?.lifestyle).length,
    checkin: attention.filter(c => statuses[c.id]?.checkin).length,
    consult: attention.filter(c => statuses[c.id]?.consult).length,
  }
  const filtered = attention.filter(c => {
    const s = statuses[c.id]
    if (!s) return false
    if (filter === 'all') return s.exercise || s.lifestyle || s.checkin || s.consult || s.missedRun >= 2
    if (filter === 'exercise') return s.exercise || s.missedRun >= 2
    return s[filter]
  })
    // Update 159: late check-ins first, most days late at the top
    .sort((a, b) => (statuses[b.id]?.checkinLateDays || 0) - (statuses[a.id]?.checkinLateDays || 0))

  const initials = name => (name || '?').split(' ').map(w => w[0]).slice(0,2).join('').toUpperCase()

  if (loading) return <div className="muted">Loading your dashboard…</div>


  return (
    <div>
      <h1 style={{ fontSize: 30, marginBottom: 18 }}>Dashboard</h1>
      <div className="rx-dash">
        <div className="rx-panel rx-dash-main">
      <div className="rx-tabs" role="tablist">
        <button role="tab" aria-selected={view === 'attention'} onClick={() => setView('attention')}>Needs Attention</button>
        <button role="tab" aria-selected={view === 'insights'} onClick={() => setView('insights')}>Client insights</button>
      </div>

      {view === 'insights' && (
        <div className="card" style={{ marginBottom: 24 }}>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 14 }}>
            Patterns spotted in what each client's actually logging — steps, weight, training days, protein, check-ins.
            Note: this doesn't include heart-rate or recovery data (RHR/HRV) — that needs a wearable integration, which isn't part of the app.
          </p>
          {clients.filter(c => insights[c.id]?.length).length === 0 && <p className="muted" style={{ fontSize: 13.5 }}>Not enough logged data yet to spot patterns.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {clients.filter(c => insights[c.id]?.length).map(c => (
              <div key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 130 }}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={30} />
                  <strong style={{ fontSize: 13.5 }}>{c.full_name}</strong>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                  {insights[c.id].map((chip, i) => {
                    const colors = { good: { bg: 'rgba(76,175,109,0.15)', c: 'var(--green)' }, warn: { bg: 'rgba(255,85,0,0.18)', c: 'var(--orange-hot)' }, neutral: { bg: 'var(--steel)', c: 'var(--muted)' } }[chip.tone]
                    return <span key={i} style={{ fontSize: 12, fontWeight: 600, padding: '4px 11px', borderRadius: 20, background: colors.bg, color: colors.c }}>{chip.text}</span>
                  })}
                </div>
                <button type="button" className="btn-ghost" aria-expanded={insightOpen === c.id} onClick={() => setInsightOpen(o => o === c.id ? null : c.id)}
                  style={{ padding: '5px 12px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <MessageSquare size={14} /> {insightOpen === c.id ? 'Close' : 'Comment'}
                </button>
                {insightOpen === c.id && (
                  <div style={{ flexBasis: '100%', marginLeft: 0, paddingTop: 4 }}>
                    <SessionThread me={inboxId} clientId={c.id} recipientId={c.id} kind="insights" refDate={localDateStr()}
                      title={`Your insights (${insights[c.id].map(x => x.text).slice(0, 3).join(', ')})`} clientName={c.full_name} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {view === 'attention' && <>
      {groupClients.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {[['everyone', 'Everyone'], ['coaching', '1:1 clients'], ['group', `Group (${groupClients.length})`]].map(([k, label]) => (
            <button key={k} className={scope === k ? 'btn' : 'btn-ghost'} style={{ padding: '5px 12px', fontSize: 13 }} onClick={() => setScope(k)}>{label}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <button className="rx-chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
        {[['exercise', 'Exercise due'], ['lifestyle', 'Lifestyle due'], ['checkin', 'Check-in due'], ['consult', 'Consult due']].map(([k, label]) => {
          const { color, Icon } = TAG[k]
          return (
            <button key={k} className="rx-chip" data-tone aria-pressed={filter === k} onClick={() => setFilter(k)} style={{ '--chip': color }}>
              <Icon size={15} color={color} strokeWidth={2.5} /> {label} <span style={{ color, fontWeight: 800 }}>{counts[k]}</span>
            </button>
          )
        })}
      </div>

      {view === 'attention' && flags.length > 0 && (
        <div className="card" style={{ marginBottom: 16, borderLeft: '3px solid var(--red)' }}>
          <strong style={{ fontSize: 14.5, color: 'var(--red)' }}>⚠️ Watch List ({flags.length})</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {flags.map(f => (
              <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                <div>
                  <strong>{clients.find(c => c.id === f.client_id)?.full_name || 'Client'}</strong>
                  <span className="muted"> — {f.program_exercises?.name || 'exercise'}: </span>
                  {f.note}
                </div>
                <button className="btn-ghost" style={{ padding: '3px 9px', fontSize: 11, flexShrink: 0 }}
                  onClick={async () => { await supabase.from('exercise_flags').update({ resolved: true }).eq('id', f.id); load() }}>Resolve</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28 }}>
        {filtered.length === 0 && <div className="card muted">Nobody flagged right now — roster's on track.</div>}
        {filtered.map((c, i) => {
          const s = statuses[c.id]
          const lowCompliance = s.compliancePct !== null && s.compliancePct < 50
          const stripe = urgencyColor(s.checkinLateDays, lowCompliance)
          return (
            <div key={c.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '14px 18px',
              borderLeft: `3px solid ${stripe}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ position: 'relative', flexShrink: 0 }}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={34} />
                  {healthPoints[c.id] && (
                    <span title={`Health Points: ${healthPoints[c.id].overall}`} style={{ position: 'absolute', bottom: -1, right: -1, width: 12, height: 12, borderRadius: '50%', background: { red: '#D64545', yellow: '#E0B23E', green: '#4CAF6D' }[healthPoints[c.id].overall], border: '2px solid var(--coal)' }} />
                  )}
                </div>
                <strong onClick={() => setExpandedClient(ec => ec === c.id ? null : c.id)} style={{ fontSize: 14, cursor: 'pointer', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.full_name || 'Client'}</strong>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
                  <Link to="/coach/messages" className="btn-ghost" style={{ padding: '6px 8px', display: 'flex' }} title="Message"><MessageCircle size={16} /></Link>
                  <Link to={`/coach/day/${c.id}`} className="btn-ghost" style={{ padding: '6px 8px', display: 'flex' }} title="Day view"><CalendarDays size={16} /></Link>
                  <Link to={`/coach/logs/${c.id}`} className="btn-ghost" style={{ padding: '6px 8px', display: 'flex' }} title="View logs"><ClipboardList size={16} /></Link>
                  <button className="btn-ghost" style={{ padding: '6px 8px', display: 'flex' }} title="More" onClick={() => setMoreMenu(m => m === c.id ? null : c.id)}><MoreVertical size={16} /></button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginLeft: 44 }}>
                  {c.plan === 'group' && <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 9px', borderRadius: 6, border: '1px solid var(--line)', color: 'var(--muted, #aaa)' }}>Group</span>}
                  {s.exercise && <Tag kind="exercise">Exercise due</Tag>}
                  {s.lifestyle && <Tag kind="lifestyle">Lifestyle due</Tag>}
                  {s.checkin && (s.checkinLateDays
                    ? <Tag kind="late">Check-in {s.checkinLateDays} day{s.checkinLateDays === 1 ? '' : 's'} late{c.checkin_lock ? ' · 🔒 locked' : ''}</Tag>
                    : <Tag kind="checkin">Check-in due</Tag>)}
                  {s.consult && <Tag kind="consult">Consult due</Tag>}
                  {s.missedRun >= 2 && <Tag kind="missed">Missed workouts {s.missedRun}x in a row</Tag>}
                  {lowCompliance && <Tag kind="low">{s.compliancePct}% exercise compliance</Tag>}
              </div>
              {expandedClient === c.id && clientStats[c.id] && (() => {
                const cst = clientStats[c.id]
                return (
                  <div style={{ background: 'var(--steel)', borderRadius: 10, padding: 16, marginTop: 4 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>{cst.last7Hit} of last 7 workouts hit</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5, marginBottom: 6, fontSize: 10.5, fontWeight: 800, color: 'var(--muted)', textAlign: 'center' }}>
                      {['M','T','W','T','F','S','S'].map((d, i) => <div key={i}>{d}</div>)}
                    </div>
                    {cst.grid.map((row, ri) => (
                      <div key={ri} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5, marginBottom: 5 }}>
                        {row.map((day, di) => (
                          <div key={di} title={day.date} style={{
                            width: '100%', aspectRatio: '1', borderRadius: '50%', margin: '0 auto', maxWidth: 26,
                            border: day.isToday ? '2px solid var(--orange)' : '1.5px solid var(--line)',
                            background: day.hit ? 'var(--green)' : 'transparent',
                          }} />
                        ))}
                      </div>
                    ))}
                    <p className="muted" style={{ fontSize: 10.5, marginTop: 4, marginBottom: 14 }}>Compliance (last 4 weeks) — filled means a workout was logged that day.</p>

                    <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', gap: 24 }}>
                        <div style={{ textAlign: 'center' }}>
                          <div className="stat-num" style={{ fontSize: 28 }}>{cst.totalWorkouts}</div>
                          <div className="muted" style={{ fontSize: 10.5 }}>Total Workouts</div>
                        </div>
                        <div style={{ textAlign: 'center' }}>
                          <div className="stat-num" style={{ fontSize: 28 }}>{cst.bestStreak}</div>
                          <div className="muted" style={{ fontSize: 10.5 }}>Current Streak</div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 14 }}>
                        <Ring pct={cst.compliancePct30} color="#B49EE8" label="Compliance % (30d)" />
                        <Ring pct={cst.exercisePct30} color="var(--orange-hot)" label="Exercise % (30d)" />
                        <Ring pct={cst.lifestylePct30} color="#3E8E7E" label="Lifestyle % (30d)" />
                      </div>
                    </div>
                  </div>
                )
              })()}
              {moreMenu === c.id && (
                <div style={{ marginLeft: 44, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a href={`/coach/print/${c.id}`} target="_blank" rel="noreferrer" className="btn-ghost" style={{ padding: '5px 11px', fontSize: 12, textDecoration: 'none' }}>Print summary</a>
                  <Link to="/coach/clients" className="btn-ghost" style={{ padding: '5px 11px', fontSize: 12, textDecoration: 'none' }}>Edit / manage</Link>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {(() => {
        const newClients = clients.filter(c => onboarding[c.id] && onboarding[c.id].pct < 100).sort((a,b) => onboarding[a.id].pct - onboarding[b.id].pct)
        if (newClients.length === 0) return null
        return (
          <div className="card" style={{ marginBottom: 24 }}>
            <strong style={{ fontSize: 15 }}>New Client Checklist</strong>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2, marginBottom: 12 }}>Fills itself in automatically as you set each client up.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {newClients.map(c => {
                const o = onboarding[c.id]
                return (
                  <div key={c.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>{c.full_name || 'Client'}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>{o.pct}%</span>
                    </div>
                    <div className="bar-track" style={{ marginBottom: 6 }}><div className="bar-fill" style={{ width: `${o.pct}%` }} /></div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {o.items.map((it, i) => (
                        <span key={i} style={{ fontSize: 11.5, color: it.done ? 'var(--green)' : 'var(--muted)' }}>{it.done ? '✓' : '○'} {it.label}</span>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}

      <div style={{ marginBottom: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 22 }}>Touchpoints <span className="muted" style={{ fontWeight: 400 }}>({clients.length ? Math.round(contacted.size / clients.length * 100) : 0}%)</span></h2>
            <p className="muted" style={{ fontSize: 14, marginTop: 4 }}><strong style={{ color: 'var(--white)' }}>{contacted.size} of {clients.length}</strong> clients contacted at least 1 time for the week of Monday <strong style={{ color: 'var(--white)' }}>{new Date(mondayOf(localDateStr()) + 'T00:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' })}</strong></p>
          </div>
          <Link to="/coach/clients" className="btn-ghost" style={{ padding: '8px 14px', fontSize: 14, textDecoration: 'none' }}>See all clients</Link>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', position: 'relative' }}>
          {clients.map(c => {
            const s_ = statuses[c.id]
            const lc = lastContactMap[c.id]
            const daysSince = lc ? Math.floor((Date.now() - new Date(lc).getTime()) / 864e5) : null
            const memberDays = c.created_at ? Math.floor((Date.now() - new Date(c.created_at).getTime()) / 864e5) : null
            return (
              <div key={c.id} style={{ textAlign: 'center', position: 'relative' }}>
                <button onClick={() => setOpenTouchpoint(openTouchpoint === c.id ? null : c.id)}
                  style={{ background: 'none', padding: 0, cursor: 'pointer' }}>
                  <Avatar url={c.avatar_url} name={c.full_name} size={44} ring={`3px solid ${contacted.has(c.id) ? 'var(--green)' : daysSince !== null && daysSince >= 10 ? TAG.late.color : daysSince !== null && daysSince >= 5 ? TAG.checkin.color : 'var(--orange)'}`} />
                </button>
                <div className="muted" style={{ fontSize: 10.5, marginTop: 4, maxWidth: 60, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.full_name}</div>
                {daysSince !== null && daysSince >= 10 && (
                  <div style={{ fontSize: 9.5, color: 'var(--red)', fontWeight: 700, marginTop: 1 }}>{daysSince}d silent</div>
                )}

                {openTouchpoint === c.id && (
                  <div style={{
                    position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 20,
                    background: 'var(--coal)', border: '1px solid var(--orange)', borderRadius: 10, padding: 14,
                    width: 220, textAlign: 'left', boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Avatar url={c.avatar_url} name={c.full_name} size={34} />
                      <button onClick={() => setOpenTouchpoint(null)} style={{ background: 'none', color: 'var(--muted)', fontSize: 13 }}>✕</button>
                    </div>
                    <strong style={{ display: 'block', fontSize: 14.5, marginTop: 8 }}>{c.full_name}</strong>
                    <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sessions[c.id] || 0} session{sessions[c.id] === 1 ? '' : 's'} logged</p>
                    {memberDays !== null && <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>Client for {memberDays} day{memberDays === 1 ? '' : 's'}</p>}
                    {healthPoints[c.id] && (
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                        <span style={{ width: 12, height: 12, borderRadius: '50%', background: { red: '#D64545', yellow: '#E0B23E', green: '#4CAF6D' }[healthPoints[c.id].overall], flexShrink: 0 }} />
                        <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'capitalize' }}>{healthPoints[c.id].overall} overall</span>
                      </div>
                    )}
                    <p style={{ fontSize: 12, marginTop: 4, fontWeight: 700, color: daysSince === null ? 'var(--muted)' : daysSince >= 10 ? 'var(--red)' : daysSince >= 5 ? 'var(--orange-hot)' : 'var(--green)' }}>
                      {daysSince === null ? 'Never messaged' : daysSince === 0 ? 'Messaged today' : `Last contact ${daysSince}d ago`}
                    </p>
                    {s_ && (s_.exercise || s_.lifestyle || s_.checkin) && (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                        {s_.exercise && <Tag kind="exercise" small>Exercise due</Tag>}
                        {s_.lifestyle && <Tag kind="lifestyle" small>Lifestyle due</Tag>}
                        {s_.checkin && <Tag kind="checkin" small>Check-in due</Tag>}
                      </div>
                    )}
                    <Link to="/coach/messages" onClick={() => setOpenTouchpoint(null)} className="btn" style={{ display: 'block', textAlign: 'center', marginTop: 10, padding: '8px 0', fontSize: 12, textDecoration: 'none' }}>Message</Link>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      </>}

      <div>
        <h2 style={{ fontSize: 22, marginBottom: 14 }}>Activity Feed</h2>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <select aria-label="Filter feed by client" value={feedClient} onChange={e => setFeedClient(e.target.value)} style={{ width: 'auto', minWidth: 220 }}>
            <option value="">All clients</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.full_name || c.email || 'Client'}</option>)}
          </select>
          <div className="rx-tabs" role="tablist" style={{ border: 'none', margin: 0 }}>
            {[['exercises','Exercises'],['lifestyle','Lifestyle'],['checkins','Weekly Check-Ins']].map(([k,l]) => (
              <button key={k} role="tab" aria-selected={feedTab === k} style={{ fontSize: 16 }} onClick={() => { setFeedTab(k); load(k) }}>{l}{k === 'checkins' && toReply > 0 && <span className="nav-count" style={{ marginLeft: 6, background: 'var(--orange)', color: '#140A02', borderRadius: 999, padding: '0 7px', fontSize: 12, fontWeight: 800 }}>{toReply}</span>}</button>
            ))}
          </div>
        </div>
        {feedTab === 'checkins' && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {[[true, `Needs reply (${toReply})`], [false, 'All']].map(([v, l]) => (
              <button key={l} type="button" onClick={() => setOnlyToReply(v)} className="cw-pill"
                style={{ border: '1px solid ' + (onlyToReply === v ? 'var(--blue)' : 'var(--line)'), background: onlyToReply === v ? 'rgba(63,169,232,0.15)' : 'transparent', color: onlyToReply === v ? 'var(--blue)' : 'var(--muted)', cursor: 'pointer' }}>{l}</button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {feed.filter(item => !feedClient || item.client_id === feedClient).filter(item => !(feedTab === 'checkins' && onlyToReply && item.raw && !needsReply(item.raw))).map(item => {
            const cl = clients.find(c => c.id === item.client_id)
            if (item.raw) return <CheckinFeedCard key={item.id} c={item.raw} client={cl} me={inboxId} onChanged={() => load('checkins')} />
            return (
            <div key={item.id} className="card" style={{ padding: 0, overflow: 'hidden' }} data-feed={item.title}>
              <div style={{ padding: '18px 20px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Avatar url={cl?.avatar_url} name={item.name} size={46} ring="2px solid var(--orange)" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Link to={`/coach/day/${item.client_id}`} style={{ fontSize: 18, fontWeight: 800, color: 'inherit', textDecoration: 'none' }}>{item.name}</Link>
                    <div className="muted" style={{ fontSize: 14 }}>{item.title} · {new Date(item.date + (String(item.date).length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                  </div>
                </div>
                {item.body && <p className="muted" style={{ fontSize: 14, marginTop: 12 }}>{item.body}</p>}
                {item.workout && <WorkoutStats w={item.workout} clientId={item.client_id} />}
                {item.checkin && <CheckinBody c={item.checkin} />}
              </div>
              <div style={{ borderTop: '1px solid var(--line)', background: 'rgba(255,255,255,.02)', padding: '14px 20px' }}>
                <div style={{ fontSize: 14, fontWeight: 600, borderBottom: '2px solid var(--orange)', display: 'inline-block', paddingBottom: 4, marginBottom: 10 }}>Comments</div>
                {threads !== undefined && (
                  <SessionThread key={item.id + (threads ? 'on' : 'off')} me={inboxId} clientId={item.client_id} recipientId={item.client_id}
                    kind={item.kind} refDate={item.refDate} title={item.kind === 'workout' ? item.title : 'Daily log'} clientName={item.name}
                    initial={threads === null ? null : threads[`${item.client_id}|${item.kind}|${item.refDate}`] || []} />
                )}
              </div>
            </div>
            )
          })}
          {feed.length === 0 && <p className="muted" style={{ fontSize: 13 }}>Nothing logged yet.</p>}
          {feedTab === 'checkins' && onlyToReply && feed.length > 0 && toReply === 0 && <p style={{ fontSize: 14, color: 'var(--green)', fontWeight: 700 }}>✓ Every check-in has a reply.</p>}
        </div>
      </div>
        </div>
        <aside className="rx-dash-side">
      <TodayAgenda />
      <CheckinTexts />
      <ProgramsEndingCard />
      <ClientEventsCard />
      <SetupStatusCard />

      {pipeline && pipeline.total > 0 && (
        <div className="card" style={{ marginBottom: 20, borderLeft: `3px solid ${pipeline.due.length ? 'var(--red)' : 'var(--orange-hot)'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Target size={16} strokeWidth={2} /> Pipeline
            </strong>
            <Link to="/coach/pipeline" className="muted" style={{ fontSize: 12, textDecoration: 'none' }}>View board →</Link>
          </div>

          {pipeline.due.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--red)', marginBottom: 6 }}>
                {pipeline.due.length} follow-up{pipeline.due.length === 1 ? '' : 's'} due
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {pipeline.due.slice(0, 5).map(l => (
                  <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <button onClick={() => completeLeadAction(l.id)} title="Mark done"
                      style={{ background: 'none', display: 'flex', color: 'var(--muted)', flexShrink: 0 }}>
                      <Square size={16} />
                    </button>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <strong>{l.full_name || 'Unnamed lead'}</strong>
                      <span className="muted"> — {l.next_action || 'follow up'}</span>
                    </span>
                    {l.next_action_date < pipeline.today && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--red)', flexShrink: 0 }}>OVERDUE</span>
                    )}
                  </div>
                ))}
                {pipeline.due.length > 5 && (
                  <Link to="/coach/pipeline" className="muted" style={{ fontSize: 12, textDecoration: 'none' }}>
                    +{pipeline.due.length - 5} more →
                  </Link>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 10 }}>
            {[
              { label: 'Open', value: pipeline.open },
              { label: 'Value', value: '$' + pipeline.value.toLocaleString() },
              { label: 'Won this month', value: pipeline.won, tone: pipeline.won > 0 ? 'var(--green)' : null },
              { label: 'Going cold', value: pipeline.cold, tone: pipeline.cold > 0 ? 'var(--orange-hot)' : null },
            ].map(s => (
              <div key={s.label}>
                <div style={{ fontSize: 20, fontWeight: 800, color: s.tone || 'var(--white)' }}>{s.value}</div>
                <div className="muted" style={{ fontSize: 11 }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

        </aside>
      </div>
    </div>
  )
}

// Activity feed card body, CoachRx-style (Update 190): client effort, duration,
// and a 7-day load trend (weight × reps per day) ending on the session's day.
export function WorkoutStats({ w, clientId }) {
  const e = w.effort ? EFFORT[w.effort] : null
  const top = Math.max(1, ...w.trend.map(p => p.value))
  return (
    <div data-workout-stats style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div style={{ background: 'var(--steel)', borderRadius: 10, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 8 }}>
          {e ? <>
            <span style={{ width: 32, height: 32, borderRadius: 16, border: `2px solid ${e.color}`, color: e.color, display: 'grid', placeItems: 'center', fontWeight: 900 }}>{w.effort}</span>
            <span style={{ lineHeight: 1.15 }}><strong style={{ fontSize: 12.5, display: 'block' }}>{e.label}</strong><span className="muted" style={{ fontSize: 11.5 }}>{e.sub}</span></span>
          </> : <span className="muted" style={{ fontSize: 12 }}>No effort rating</span>}
        </div>
        <div style={{ background: 'var(--steel)', borderRadius: 10, padding: '8px 10px', textAlign: 'center' }}>
          <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{w.minutes || '–'}</div>
          <div className="muted" style={{ fontSize: 11.5 }}>Minutes</div>
        </div>
      </div>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', color: 'var(--muted)', marginBottom: 4 }}>
          <span>LOAD TREND · 7 DAY</span>
          <Link to={`/coach/day/${clientId}`} style={{ color: 'var(--orange-hot)', textDecoration: 'none' }}>DAY VIEW →</Link>
        </div>
        <div aria-label="Load trend" style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 40, background: 'var(--steel)', borderRadius: 8, padding: '6px 8px' }}>
          {/* brand orange, newest day brightest (white bars were too loud) */}
          {w.trend.map((p, i) => (
            <span key={p.date} data-bar-day={p.date} title={`${p.date}: ${Math.round(p.value).toLocaleString()} lb moved`}
              style={{ flex: 1, height: p.value ? `${Math.max(12, (p.value / top) * 100)}%` : 2, borderRadius: 2,
                background: !p.value ? 'var(--line)' : i === w.trend.length - 1 ? 'var(--orange-hot)' : 'rgba(255, 122, 51, 0.5)' }} />
          ))}
        </div>
      </div>
    </div>
  )
}

// Weekly Check-Ins card body: bars like CoachRx's "Sleep Quality This Week 5/5", then Q&A
function CheckinBody({ c }) {
  return (
    <div style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {c.facts.length > 0 && <div className="muted" style={{ fontSize: 13.5 }}>{c.facts.join(' · ')}</div>}
      {c.bars.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px 18px' }}>
          {c.bars.map(b => (
            <div key={b.label} data-bar={b.label}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 5 }}>
                <span>{b.label}</span><span className="muted">{b.value}{b.max === 100 ? '%' : '/' + b.max}</span>
              </div>
              <div style={{ height: 7, borderRadius: 4, background: 'var(--steel)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.min(100, (b.value / b.max) * 100)}%`, background: b.value / b.max >= 0.6 ? 'var(--green)' : b.value / b.max >= 0.4 ? '#E0B23E' : 'var(--red)', borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      )}
      {c.qa.map((q, i) => (
        <div key={i}>
          <strong style={{ display: 'block', fontSize: 15 }}>{q.label}</strong>
          <p className="muted" style={{ fontSize: 14, marginTop: 3, whiteSpace: 'pre-wrap' }}>{q.value}</p>
        </div>
      ))}
    </div>
  )
}

// Scheduled workouts missed in a row, per client (Update 204). Loaded after the
// rest of Needs Attention so the page doesn't wait on every client's program.
// Uses the same schedule the client sees (moves and rest days included), only
// on running programs, counted from each client's compliance start.
export async function missedRuns(clients, assigns) {
  const today = localDateStr()
  const active = clients.filter(c => !onPause(c, assigns) && assigns.some(a => a.client_id === c.id && a.week_mode !== 'paused'))
  if (!active.length) return {}
  const ids = active.map(c => c.id)
  const since = addDays(today, -28)
  const [{ data: logs }, { data: moves }, schedules] = await Promise.all([
    fetchAll(() => supabase.from('workout_logs').select('client_id, logged_date, logged_at, session_track').in('client_id', ids).gte('logged_at', since + 'T00:00:00').order('logged_at').order('id')),
    supabase.from('session_moves').select('*').in('client_id', ids),
    Promise.all(active.map(c => loadProgramSchedule(supabase, c.id).catch(() => null))),
  ])
  const out = {}
  active.forEach((c, i) => {
    const sched = schedules[i]
    if (!sched) return
    const mv = (moves || []).filter(m => m.client_id === c.id)
    const logged = new Set((logs || []).filter(l => l.client_id === c.id && l.session_track !== 'lifestyle').map(logDate).filter(Boolean))
    const counts = {}
    for (let k = 1; k <= 28; k++) {
      const d = addDays(today, -k)
      counts[d] = sessionsOnDate(d, sched, mv).filter(s => (s.track || 'exercise') !== 'lifestyle').length
    }
    out[c.id] = missedInARow(counts, logged, today, complianceStart(c))
  })
  return out
}
