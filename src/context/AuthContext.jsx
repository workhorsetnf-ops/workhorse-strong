import { createContext, useContext, useEffect, useState } from 'react'
import { supabase, authLink, setProgramsLocked } from '../lib/supabase'
import { teamInfo } from '../lib/team'
import { forgetCopies, isOffline, keepCopies, savedProfile, saveProfile } from '../lib/offline'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [coachId, setCoachId] = useState(null)   // assistants: the coach whose inbox they work
  // true after an invite or forgot-password link: they must choose a password
  const [needsPassword, setNeedsPassword] = useState(authLink.type === 'invite' || authLink.type === 'recovery')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (!data.session) setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'PASSWORD_RECOVERY') setNeedsPassword(true)
      setSession(s)
      if (!s) { setProfile(null); setLoading(false) }
      if (e === 'SIGNED_OUT') forgetCopies()
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // by person, not by session: renewing the sign-in (hourly, or every few
  // seconds with no signal) mustn't reload the page they're typing on
  const uid = session?.user?.id || null
  useEffect(() => {
    if (!uid) return
    // no signal: carry on with the profile kept on this phone (Update 218)
    let done = false
    const useSaved = () => { const p = !done && savedProfile(uid); if (p) { setProfile(cur => cur || p); setLoading(false) } }
    if (isOffline()) useSaved()
    const slow = setTimeout(useSaved, 4000)
    supabase.from('profiles').select('*').eq('id', uid).single()
      .then(async ({ data, error }) => {
        if (error && savedProfile(uid)) return useSaved()
        done = true; clearTimeout(slow)
        keepCopies(data?.role === 'client')
        if (data?.role === 'client') saveProfile(data)
        // an assistant works the coach's inbox, so look up whose it is first
        if (data?.role === 'assistant') {
          const { data: cid } = await supabase.rpc('coach_id')
          setCoachId(cid || null)
        }
        setProfile(data); setLoading(false)
      })
    return () => { done = true; clearTimeout(slow) }
  }, [uid])
  // opened with no signal: get the real profile as soon as there is some
  useEffect(() => {
    if (!uid) return
    const back = () => { supabase.from('profiles').select('*').eq('id', uid).single().then(({ data }) => { if (data) { keepCopies(data.role === 'client'); if (data.role === 'client') saveProfile(data); setProfile(data) } }) }
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [uid])

  const team = teamInfo(profile, coachId)
  setProgramsLocked(team.programsLocked)   // set during render so it's in place before any page can write

  const signOut = () => supabase.auth.signOut()

  return (
    <AuthContext.Provider value={{ session, profile, loading, signOut, needsPassword, ...team, passwordSet: () => setNeedsPassword(false), linkType: authLink.type, refreshProfile: async () => {
      if (!session) return
      const { data } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      if (data) setProfile(data)
    }}}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
