import { Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { lazyPage } from '../../lib/lazyPage'
import { isOffline, onOfflineChange } from '../../lib/offline'
import { warmWorkouts } from '../../lib/trainingQueries'
import { flushPending, readPending } from '../../lib/saveQueue'
import { Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom'
import { Home, Utensils, LineChart, MessageCircle, Users, UserCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { localDateStr } from '../../lib/weeks'
import { checkinDueDate, addDays } from '../../lib/dashboard'
import { quickDone, quickDue } from '../../lib/adherence'
import { weeklyCheckin, badgeCount, isLocked, lockedPath } from '../../lib/checkinNag'
import { onPause } from '../../lib/compliance'
import { CheckinBanner, CheckinTakeover, CheckinLock } from './CheckinNag'
import ClientHome from './ClientHome'
import ClientTraining from './ClientTraining'
import ClientEat from './ClientEat'
import ClientLifestyle from './ClientLifestyle'
import ClientMessages from './ClientMessages'
import ClientCheckin from './ClientCheckin'
import { startQueue } from '../../lib/formCheckQueue'
import ProfileHub from './ProfileHub'
import { ClientEquipment, ClientGoals, ClientSchedule, ClientConsultations } from './ProfilePages'
import { tabFor } from '../../lib/clientRx'
import { applyTheme } from '../../lib/themes'
import { isGroup, groupHasAccess, hiddenForGroup, GroupPaywall, GroupPaymentBanner } from './GroupMembership'

const ClientNutrition = lazyPage(() => import('./ClientNutrition'))
const ClientOverview = lazyPage(() => import('./ClientOverview'))
const ClientMyPlan = lazyPage(() => import('./ClientOverview').then(m => ({ default: m.ClientMyPlan })))
const ClientMeasurements = lazyPage(() => import('./ClientMeasurements'))
const ClientPhotos = lazyPage(() => import('./ClientPhotos'))
const ClientProgress = lazyPage(() => import('./ClientProgress'))
const ClientFormChecks = lazyPage(() => import('./ClientFormChecks'))
const ClientLeaderboard = lazyPage(() => import('./ClientLeaderboard'))
const ClientResources = lazyPage(() => import('./ClientResources'))
const ClientRoadmap = lazyPage(() => import('./ClientRoadmap'))
const ClientRecap = lazyPage(() => import('./ClientRecap'))
const ClientFAQ = lazyPage(() => import('./ClientFAQ'))
const ClientCalendar = lazyPage(() => import('./ClientCalendar'))
const ClientIntakeForms = lazyPage(() => import('./ClientIntakeForms'))
const ClientDocuments = lazyPage(() => import('./ClientDocuments'))
const ClientSupplements = lazyPage(() => import('./ClientSupplements'))
const ClientBloodwork = lazyPage(() => import('./ClientBloodwork'))
const ClientCardio = lazyPage(() => import('./ClientCardio'))
const ClientHabits = lazyPage(() => import('./ClientHabits'))
const ClientMealPlan = lazyPage(() => import('./ClientMealPlan'))
const ClientShopping = lazyPage(() => import('./ClientShopping'))
const ClientNutritionGuide = lazyPage(() => import('./ClientNutritionGuide'))
const ClientProfile = lazyPage(() => import('./ClientProfile'))
const ClientTrends = lazyPage(() => import('./ClientTrends'))
const StepsSync = lazyPage(() => import('./StepsSync'))
const ClientRecords = lazyPage(() => import('./ClientRecords'))
const ClientTests = lazyPage(() => import('./ClientTests'))
const ClientCommunity = lazyPage(() => import('../ClientCommunity'))
const ClientColors = lazyPage(() => import('./ClientColors'))
const ReminderSettings = lazyPage(() => import('../ReminderSettings'))

function Dot() {
  return <span style={{ position: 'absolute', top: 4, right: '28%', width: 8, height: 8, borderRadius: '50%', background: 'var(--red)', border: '1.5px solid var(--coal)' }} />
}

export default function ClientApp() {
  const { profile } = useAuth()
  const location = useLocation()
  const [badges, setBadges] = useState({ messages: false, checkin: false, filmChecks: false })
  const [weekly, setWeekly] = useState(null)   // weekly check-in status, for the banner and full-screen card

  // the client's own app colors, day or night (Update 249); back to the original on signing out
  useLayoutEffect(() => { applyTheme(profile?.theme, profile?.theme_mode); return () => applyTheme(null) }, [profile?.theme, profile?.theme_mode])

  async function refreshBadges() {
    if (!profile) return
    const today = localDateStr()
    const [{ count: msgCount }, { data: lastCheckin, error: ckError }, { data: myForms }, { data: recentDays }, { data: myAssign }] = await Promise.all([
      supabase.from('messages').select('id', { count: 'exact', head: true }).eq('recipient_id', profile.id).is('read_at', null),
      supabase.from('checkins').select('submitted_at').eq('client_id', profile.id).order('submitted_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('form_checks').select('id').eq('client_id', profile.id),
      profile.adherence_tier
        ? supabase.from('daily_logs').select('log_date, weight, sleep_hours, readiness, quick_checkin_at').eq('client_id', profile.id).gte('log_date', addDays(today, -7)).lte('log_date', today)
        : Promise.resolve({ data: [] }),
      supabase.from('program_assignments').select('client_id, week_mode').eq('client_id', profile.id),
    ])
    // couldn't ask (no signal): keep what we had. Guessing here would call them
    // late, and could lock someone out of their workout (Update 218)
    if (ckError) return
    // on pause (status or program): no check-in due, no banner, no lock, no dot
    const paused = onPause(profile, myAssign || [])
    // dot = weekly check-in open (its day has come) or today's quick check-in due
    const weeklyArgs = { checkinDay: profile.checkin_day, frequency: profile.checkin_frequency, startDate: profile.start_date, today,
      lastCheckin: lastCheckin?.submitted_at ? localDateStr(new Date(lastCheckin.submitted_at)) : null }
    const due = checkinDueDate(weeklyArgs)
    // group members have no weekly check-in (Update 166)
    const weeklyOpen = !paused && !isGroup(profile) && (!due || due <= today)
    setWeekly(isGroup(profile) || paused ? null : weeklyCheckin(weeklyArgs))
    const quickOpen = !paused && quickDue(profile.adherence_tier, new Set((recentDays || []).filter(quickDone).map(r => r.log_date)), today)
    const checkinDue = weeklyOpen || quickOpen

    let filmChecks = false
    const formIds = (myForms || []).map(f => f.id)
    if (formIds.length) {
      const { count } = await supabase.from('form_check_comments').select('id', { count: 'exact', head: true })
        .in('form_check_id', formIds).neq('sender_id', profile.id).is('read_at', null)
      filmChecks = (count || 0) > 0
    }

    // unread group-chat messages light the same dot (no-op before migration 137)
    const { data: grp, error: grpErr } = await supabase.rpc('my_groups')
    const groupUnread = !grpErr && (grp || []).some(g => g.unread > 0)

    setBadges({ messages: (msgCount || 0) > 0 || groupUnread, checkin: checkinDue, filmChecks })

    // number on the home-screen icon (installed app; ignored where unsupported)
    try {
      const n = badgeCount({ checkinOpen: weeklyOpen, unreadMessages: (msgCount || 0) + (groupUnread ? 1 : 0), filmUnread: filmChecks })
      if (n > 0) navigator.setAppBadge?.(n)?.catch?.(() => {})
      else navigator.clearAppBadge?.()?.catch?.(() => {})
    } catch { /* not supported */ }
  }

  useEffect(() => { refreshBadges() }, [profile])
  // form check clips still on the phone (Update 215): send them on opening the
  // app, when signal comes back, and when the app returns to the front
  useEffect(() => {
    if (!profile?.id || isGroup(profile)) return
    const go = () => { if (document.visibilityState !== 'hidden') startQueue(supabase, profile.id) }
    go()
    window.addEventListener('online', go)
    document.addEventListener('visibilitychange', go)
    return () => { window.removeEventListener('online', go); document.removeEventListener('visibilitychange', go) }
  }, [profile?.id])
  // no signal (Update 218): say so, get the block's workouts onto the phone while
  // there is some, and send waiting sets from any page, not just Train
  const [offline, setOffline] = useState(isOffline)
  useEffect(() => onOfflineChange(setOffline), [])
  useEffect(() => {
    if (!profile?.id || offline) return
    const send = () => { if (readPending(profile.id).length) flushPending(supabase, profile.id).catch(() => {}) }
    const t = setTimeout(() => { send(); warmWorkouts(supabase, profile.id).catch(() => {}) }, 4000)
    const again = setInterval(send, 20000)   // the first try can be refused while the sign-in is still renewing
    return () => { clearTimeout(t); clearInterval(again) }
  }, [profile?.id, offline])
  // "last seen" for the coach's Client radar, at most once an hour per device
  useEffect(() => {
    if (!profile?.id) return
    let last = 0
    try { last = Number(localStorage.getItem('ws-seen') || 0) } catch { /* ignore */ }
    if (Date.now() - last < 36e5) return
    supabase.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', profile.id)
      .then(({ error }) => { if (!error) try { localStorage.setItem('ws-seen', String(Date.now())) } catch { /* ignore */ } })
  }, [profile?.id])
  // re-count as soon as something is marked read, and when the app comes back
  // to the foreground (e.g. after replying from a notification)
  useEffect(() => {
    const again = () => refreshBadges()
    const vis = () => { if (document.visibilityState === 'visible') refreshBadges() }
    window.addEventListener('ws-badges', again)
    document.addEventListener('visibilitychange', vis)
    return () => { window.removeEventListener('ws-badges', again); document.removeEventListener('visibilitychange', vis) }
  }, [profile])
  // re-check whenever the client navigates — covers "just read it, badge should clear"
  useEffect(() => { const t = setTimeout(refreshBadges, 400); return () => clearTimeout(t) }, [location.pathname])

  // Update 159: coach-set lock, a day or more late -> Train / Eat / Log paused
  const locked = isLocked(profile?.checkin_lock, weekly)
  const group = isGroup(profile)

  // group member who hasn't paid (or whose membership ended): paywall only
  if (group && !groupHasAccess(profile)) return <div className="client-shell"><main className="client-main"><GroupPaywall /></main></div>
  // new client from a payment: the contract comes first, everything else waits (Update 184)

  return (
    <div className="client-shell">
      {location.pathname !== '/app/checkin' && <CheckinBanner status={weekly} locked={locked} />}
      <CheckinTakeover status={weekly} locked={locked} onCheckinPage={location.pathname === '/app/checkin'} />
      <main className="client-main">
        {offline && <div role="status" className="card" style={{ padding: '10px 14px', marginBottom: 12, fontSize: 13.5, borderLeft: '3px solid var(--orange)' }}><strong>No signal.</strong> <span className="muted">Your workout still works. Sets save on your phone and send when you’re back online.</span></div>}
        <GroupPaymentBanner />
        {group && hiddenForGroup(location.pathname) ? <Navigate to="/app" replace /> : locked && lockedPath(location.pathname) ? <CheckinLock status={weekly} /> : (
        <Suspense fallback={<p className="muted">Loading…</p>}><Routes>
          <Route index element={<ClientHome weekly={weekly} />} />
          <Route path="training" element={<ClientTraining />} />
          <Route path="nutrition" element={<ClientEat />} />
          <Route path="nutrition/log" element={<ClientNutrition />} />
          <Route path="lifestyle" element={<ClientLifestyle />} />
          <Route path="overview" element={<ClientOverview />} />
          <Route path="my-plan" element={<ClientMyPlan />} />
          <Route path="nutrition/plan" element={<ClientMealPlan />} />
          <Route path="nutrition/shopping" element={<ClientShopping />} />
          <Route path="nutrition/guide" element={<ClientNutritionGuide />} />
          <Route path="messages" element={<ClientMessages />} />
          <Route path="checkin" element={<ClientCheckin />} />
          <Route path="progress" element={<ClientProgress />} />
          <Route path="form-checks" element={<ClientFormChecks />} />
          <Route path="challenges" element={<ClientLeaderboard />} />
          <Route path="resources" element={<ClientResources />} />
          <Route path="roadmap" element={<ClientRoadmap />} />
          <Route path="community" element={<ClientCommunity />} />
          <Route path="recap" element={<ClientRecap />} />
          <Route path="faq" element={<ClientFAQ />} />
          <Route path="calendar" element={<ClientCalendar />} />
          <Route path="intake-forms" element={<ClientIntakeForms />} />
          <Route path="documents" element={<ClientDocuments />} />
          <Route path="measurements" element={<ClientMeasurements />} />
          <Route path="photos" element={<ClientPhotos />} />
          <Route path="supplements" element={<ClientSupplements />} />
          <Route path="bloodwork" element={<ClientBloodwork />} />
          <Route path="cardio" element={<ClientCardio />} />
          <Route path="habits" element={<ClientHabits />} />
          <Route path="reminders" element={<ReminderSettings />} />
          <Route path="colors" element={<ClientColors />} />
          <Route path="profile" element={<ProfileHub badges={badges} />} />
          <Route path="profile/edit" element={<ClientProfile />} />
          <Route path="equipment" element={<ClientEquipment />} />
          <Route path="goals" element={<ClientGoals />} />
          <Route path="consultations" element={<ClientConsultations />} />
          <Route path="schedule" element={<ClientSchedule />} />
          <Route path="trends" element={<ClientTrends />} />
          <Route path="steps-sync" element={<StepsSync />} />
          <Route path="records" element={<ClientRecords />} />
          <Route path="tests" element={<ClientTests />} />
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes></Suspense>
        )}
      </main>
      <nav className="bottom-nav">
        <NavLink to="/app" end className={() => (tabFor(location.pathname) === 'home' ? 'active' : '')} style={{ position: 'relative' }}><span className="ico"><Home size={19} strokeWidth={2} /></span>Home{group && badges.checkin && <Dot />}</NavLink>
        <NavLink to="/app/nutrition" className={() => (tabFor(location.pathname) === 'eat' ? 'active' : '')}><span className="ico"><Utensils size={19} strokeWidth={2} /></span>Eat</NavLink>
        <NavLink to="/app/trends" className={() => (tabFor(location.pathname) === 'progress' ? 'active' : '')}><span className="ico"><LineChart size={19} strokeWidth={2} /></span>Progress</NavLink>
        {group
          ? <NavLink to="/app/community" className={() => (tabFor(location.pathname) === 'chat' ? 'active' : '')} style={{ position: 'relative' }}><span className="ico"><Users size={19} strokeWidth={2} /></span>Team{badges.messages && <Dot />}</NavLink>
          : <NavLink to="/app/messages" className={() => (tabFor(location.pathname) === 'chat' ? 'active' : '')} style={{ position: 'relative' }}><span className="ico"><MessageCircle size={19} strokeWidth={2} /></span>Chat{badges.messages && <Dot />}</NavLink>}
        <NavLink to="/app/profile" className={() => (tabFor(location.pathname) === 'profile' ? 'active' : '')} style={{ position: 'relative' }}><span className="ico"><UserCircle size={19} strokeWidth={2} /></span>Profile{((!group && badges.checkin) || badges.filmChecks) && <Dot />}</NavLink>
      </nav>
    </div>
  )
}
