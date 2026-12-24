import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Login from './pages/Login'
import SetPassword from './pages/SetPassword'
import Join from './pages/Join'
import GroupSignup from './pages/GroupSignup'
import Welcome from './pages/Welcome'
import ClientArchived from './pages/client/ClientArchived'
import { Suspense } from 'react'
import { lazyPage } from './lib/lazyPage'
// Each side loads only its own half of the app (Update 218)
const ClientApp = lazyPage(() => import('./pages/client/ClientApp'))
const CoachDashboard = lazyPage(() => import('./pages/coach/CoachDashboard'))
const NotificationsGuide = lazyPage(() => import('./pages/guides/NotificationsGuide'))
const StepsGuide = lazyPage(() => import('./pages/guides/StepsGuide'))

const Splash = () => (
  <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
    <div className="wordmark">Workhorse <span>Strong</span></div>
  </div>
)

const GUIDES = [
  <Route key="gn" path="/guide/notifications" element={<NotificationsGuide />} />,
  <Route key="gs" path="/guide/steps" element={<StepsGuide />} />,
]

export default function App() { return <Suspense fallback={<Splash />}><Screens /></Suspense> }

function Screens() {
  const { session, profile, loading, needsPassword, isStaff, assistantOff, signOut } = useAuth()

  if (loading) {
    return <Splash />
  }

  if (!session) {
    // Setup guides work without logging in, so the link can be texted to anyone.
    const g = window.location.pathname.match(/^\/guide\/(notifications|steps)/)
    if (g) return g[1] === 'steps' ? <StepsGuide /> : <NotificationsGuide />
    if (/^\/start\/90\/?$/.test(window.location.pathname)) return <GroupSignup offer="w90" />   // Workhorse 90 sign-up (Update 180)
    if (/^\/start\/?$/.test(window.location.pathname)) return <GroupSignup />   // group offer sign-up (Update 166)
    const w = window.location.pathname.match(/^\/welcome\/([^/]+)/)   // new client's setup link (Update 184)
    if (w) return <Welcome token={decodeURIComponent(w[1])} />
    const m = window.location.pathname.match(/^\/join\/([^/]+)/)
    return m ? <Join code={decodeURIComponent(m[1])} /> : <Login />
  }
  if (needsPassword) return <SetPassword />

  // a deactivated assistant: nothing to show, and the database refuses them anyway
  if (assistantOff) {
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="card" style={{ maxWidth: 380, textAlign: 'center' }}>
          <div className="wordmark" style={{ marginBottom: 14 }}>Workhorse <span>Strong</span></div>
          <p style={{ marginBottom: 18 }}>Your team access has been turned off. If that’s a mistake, ask the coach to switch it back on.</p>
          <button className="btn-ghost" onClick={signOut}>Sign out</button>
        </div>
      </div>
    )
  }

  if (isStaff) {   // the coach, or an active assistant
    return (
      <Routes>
        {GUIDES}
        <Route path="/coach/*" element={<CoachDashboard />} />
        <Route path="*" element={<Navigate to="/coach" replace />} />
      </Routes>
    )
  }

  if (profile?.status === 'exited') return <ClientArchived />

  return (
    <Routes>
      {GUIDES}
      <Route path="/app/*" element={<ClientApp />} />
      <Route path="*" element={<Navigate to="/app" replace />} />
    </Routes>
  )
}
