import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, PanelRight } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { notifyEvent, clearShownNotifications } from '../../lib/push'
import { coachBadgesChanged } from '../../lib/coachBadges'
import Avatar from '../Avatar'
import { useAuth } from '../../context/AuthContext'
import MessageBox from '../../components/MessageBox'
import VoiceRecorder from '../../lib/VoiceRecorder'
import GroupThread from '../GroupThread'
import { NewGroup, ManageGroup, Broadcast } from './GroupPanels'
import Announcements from './Announcements'
import ClientInfoSidebar from './ClientInfoSidebar'

// Group unread messages (newest first) by who sent them.
export function unreadBySender(rows) {
  const out = {}
  for (const m of rows) {
    const k = m.sender_id
    if (!out[k]) out[k] = { count: 0, last: m.created_at, preview: previewOf(m.body) }
    out[k].count++
    if (m.created_at > out[k].last) { out[k].last = m.created_at; out[k].preview = previewOf(m.body) }
  }
  return out
}
export function addUnread(u, m) {
  const cur = u[m.sender_id]
  return { ...u, [m.sender_id]: { count: (cur?.count || 0) + 1, last: m.created_at, preview: previewOf(m.body) } }
}
const previewOf = body => String(body || '').replace(/\s+/g, ' ').trim().slice(0, 60)
// Clients with unread messages first (newest message on top), then everyone else as listed.
export function sortByUnread(list, unread) {
  return list.map((c, i) => [c, i]).sort((a, b) => {
    const ua = unread[a[0].id], ub = unread[b[0].id]
    if (ua && ub) return String(ub.last).localeCompare(String(ua.last))
    if (ua) return -1
    if (ub) return 1
    return a[1] - b[1]
  }).map(x => x[0])
}
async function markRead(me, other) {
  clearShownNotifications(`msg-${other}`)
  const { error } = await supabase.rpc('mark_messages_read', { other_id: other })
  if (error) {
    const { error: e2 } = await supabase.from('messages').update({ read_at: new Date().toISOString() }).eq('recipient_id', me).eq('sender_id', other).is('read_at', null)
    if (e2) console.warn('Could not mark messages read', error.message, e2.message)
  }
  coachBadgesChanged()
}

// Client info sidebar (Update 227): open beside the chat from 901px up (Update
// 228), where showing or hiding it is remembered; a slide-over below that,
// closed to start.
const INFO_KEY = 'coach-messages-sidebar'
const WIDE = '(min-width: 901px)'
const isWide = () => !window.matchMedia || window.matchMedia(WIDE).matches
function infoAtStart() {
  if (!isWide()) return false
  try { return localStorage.getItem(INFO_KEY) !== 'off' } catch { return true }
}

export default function CoachMessages() {
  const { profile, inboxId } = useAuth()
  const navigate = useNavigate()
  // ?client=<id> opens that client's chat (Update 228): every "Message" button
  // and the chat menu link here with it, so there's no second click on the name.
  const [params, setParams] = useSearchParams()
  const wanted = params.get('client')
  // the inbox being worked: the coach's own, also when an assistant is signed in
  const me = inboxId
  const [clients, setClients] = useState([])
  const [active, setActive] = useState(null)
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [audioUrls, setAudioUrls] = useState({})
  const [fileUrls, setFileUrls] = useState({})
  const [attaching, setAttaching] = useState(false)
  const [templates, setTemplates] = useState([])
  const [showTemplates, setShowTemplates] = useState(false)
  const [newTpl, setNewTpl] = useState({ label: '', body: '' })
  const bottomRef = useRef(null)
  const [showArchived, setShowArchived] = useState(false)
  const [unread, setUnread] = useState({})   // clientId -> { count, last: created_at, preview }
  const activeRef = useRef(null)
  activeRef.current = active
  // Right-hand pane: a client's 1-on-1 thread, a group chat, or one of the
  // coach panels (new group / manage group / broadcast).
  const [pane, setPane] = useState('client')
  const [groups, setGroups] = useState([])          // from my_groups(): id, name, archived, unread, last_at…
  const [activeGroup, setActiveGroup] = useState(null)
  const [groupsReady, setGroupsReady] = useState(true) // false until migration 137 is run
  const [flash, setFlash] = useState('')
  const [info, setInfo] = useState(infoAtStart)
  function showInfo(on) {
    setInfo(on)
    if (isWide()) try { localStorage.setItem(INFO_KEY, on ? 'on' : 'off') } catch { /* private mode */ }
  }
  // Leaving wide closes it (it would cover the chat); going wide brings it back.
  useEffect(() => {
    const m = window.matchMedia?.(WIDE)
    const on = () => setInfo(infoAtStart())
    m?.addEventListener?.('change', on)
    return () => m?.removeEventListener?.('change', on)
  }, [])
  useEffect(() => {
    if (!info) return
    const esc = e => { if (e.key === 'Escape' && !isWide()) setInfo(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [info])

  async function loadGroups() {
    const { data, error } = await supabase.rpc('my_groups')
    if (error) { setGroupsReady(false); return }
    setGroupsReady(true)
    setGroups(data || [])
  }
  useEffect(() => { if (profile) loadGroups() }, [me])

  // A new group message anywhere bumps that group's unread count (or refreshes
  // its preview if it's the one open).
  useEffect(() => {
    if (!profile || !groupsReady) return
    const channel = supabase.channel('coach-group-unread')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, () => loadGroups())
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [profile, groupsReady])

  function leaveClient() { setActive(null); setParams({}, { replace: true }) }
  function openGroup(g) {
    leaveClient(); setActiveGroup(g); setPane('group')
    setGroups(list => list.map(x => x.id === g.id ? { ...x, unread: 0 } : x))
  }

  // Unread messages from each client: loaded once, then kept live so a new
  // message lights up that client's card without opening their thread.
  useEffect(() => {
    if (!me) return
    const loadUnread = () => supabase.from('messages').select('sender_id, body, created_at').eq('recipient_id', me).is('read_at', null)
      .order('created_at', { ascending: false }).limit(1000)
      .then(({ data }) => {
        const u = unreadBySender(data || [])
        const open = activeRef.current?.id
        if (open && u[open]) { delete u[open]; markRead(me, open) }
        setUnread(u)
      })
    loadUnread()
    // Coming back to the app (phone unlocked, read on another device): re-count.
    const vis = () => { if (document.visibilityState === 'visible') { loadUnread(); loadGroups() } }
    document.addEventListener('visibilitychange', vis)
    const channel = supabase.channel('coach-unread')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, payload => {
        const m = payload.new
        if (m.recipient_id !== me) return
        if (activeRef.current?.id === m.sender_id) { markRead(me, m.sender_id); return }   // their thread is open
        setUnread(u => addUnread(u, m))
      })
      .subscribe()
    return () => { supabase.removeChannel(channel); document.removeEventListener('visibilitychange', vis) }
  }, [me])

  function openClient(c) {
    setActive(c); setActiveGroup(null); setPane('client')
    // Always stamp read, even if the unread list hasn't loaded yet; otherwise it
    // lands a moment later and lights this client up while their thread is open.
    setUnread(u => { if (!u[c.id]) return u; const n = { ...u }; delete n[c.id]; return n })
    markRead(me, c.id)
    if (wanted !== c.id) setParams({ client: c.id }, { replace: true })
  }
  useEffect(() => {
    if (!wanted || !me || activeRef.current?.id === wanted) return
    const c = clients.find(x => x.id === wanted)
    if (c) openClient(c)
  }, [wanted, clients, me])

  useEffect(() => {
    supabase.from('profiles').select('id, full_name, avatar_url, status').eq('role', 'client').order('full_name')
      .then(({ data }) => setClients(data || []))
    supabase.from('message_templates').select('*').order('created_at')
      .then(({ data }) => setTemplates(data || []))
  }, [])

  async function saveTemplate() {
    if (!newTpl.label.trim() || !newTpl.body.trim()) return
    await supabase.from('message_templates').insert({ label: newTpl.label.trim(), body: newTpl.body.trim() })
    setNewTpl({ label: '', body: '' })
    const { data } = await supabase.from('message_templates').select('*').order('created_at')
    setTemplates(data || [])
  }
  async function deleteTemplate(id) {
    await supabase.from('message_templates').delete().eq('id', id)
    setTemplates(t => t.filter(x => x.id !== id))
  }
  function useTemplate(body) {
    setText(t => t ? t + ' ' + body : body)
    setShowTemplates(false)
  }

  useEffect(() => {
    if (!me || !active) return
    supabase.from('messages').select('*')
      .or(`and(sender_id.eq.${me},recipient_id.eq.${active.id}),and(sender_id.eq.${active.id},recipient_id.eq.${me})`)
      .order('created_at')
      .then(({ data }) => setMsgs(data || []))

    const channel = supabase.channel('coach-chat')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, payload => {
        const m = payload.new
        if ((m.sender_id === active.id && m.recipient_id === me) ||
            (m.sender_id === me && m.recipient_id === active.id)) {
          setMsgs(prev => prev.some(x => x.id === m.id) ? prev : [...prev, m])
        }
      })
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [me, active])

  // newest message in view: scrolls the chat only, not the whole page
  useEffect(() => { const box = bottomRef.current?.parentElement; if (box) box.scrollTop = box.scrollHeight }, [msgs])

  async function send() {
    if (!text.trim() || !active) return
    const body = text.trim()
    setText('')
    const { error } = await supabase.from('messages').insert({ sender_id: me, recipient_id: active.id, body })
    if (!error) notifyEvent('message', { to: active.id })
  }

  async function sendVoice(path) {
    if (!active) { alert('Select a client first.'); return }
    const { error } = await supabase.from('messages').insert({ sender_id: me, recipient_id: active.id, body: '🎙 Voice note', msg_type: 'audio', audio_path: path })
    if (error) alert('Could not send voice note: ' + error.message + '\n\nIf this mentions a missing column, the database update (migration14.sql) needs to be run in Supabase first.')
    else notifyEvent('message', { to: active.id })
  }

  async function playAudio(m) {
    if (audioUrls[m.id]) return
    const { data } = await supabase.storage.from('voice-notes').createSignedUrl(m.audio_path, 3600)
    if (data?.signedUrl) setAudioUrls(u => ({ ...u, [m.id]: data.signedUrl }))
  }

  async function openFile(m) {
    if (fileUrls[m.id]) { window.open(fileUrls[m.id], '_blank'); return }
    const { data } = await supabase.storage.from('message-files').createSignedUrl(m.file_path, 3600)
    if (data?.signedUrl) { setFileUrls(u => ({ ...u, [m.id]: data.signedUrl })); window.open(data.signedUrl, '_blank') }
  }

  async function sendFile(file) {
    if (!file || !active) return
    setAttaching(true)
    const path = `${me}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('message-files').upload(path, file)
    if (error) { alert('Could not attach file: ' + error.message); setAttaching(false); return }
    const { error: msgErr } = await supabase.from('messages').insert({ sender_id: me, recipient_id: active.id, body: `📎 ${file.name}`, msg_type: 'file', file_path: path, file_name: file.name })
    if (msgErr) alert('Could not send: ' + msgErr.message)
    else notifyEvent('message', { to: active.id })
    setAttaching(false)
  }

  // On a phone it's the list or the conversation, never both squeezed together.
  const open = pane !== 'client' || !!active
  return (
    <div className={open ? 'msgs open' : 'msgs'}>
      <div className="eyebrow">Roster</div>
      <h1 style={{ fontSize: 28, margin: '6px 0 20px' }}>Messages</h1>
      {flash && <div className="card" style={{ padding: '8px 12px', marginBottom: 12, borderColor: 'var(--green)', fontSize: 13.5 }}>{flash}</div>}
      <button type="button" className="btn-ghost msgs-back" onClick={() => { leaveClient(); setActiveGroup(null); setPane('client') }}><ChevronLeft size={17} /> All messages</button>
      <div className="msgs-cols">
        <div className="msgs-list" style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {groupsReady ? (
            <>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className={pane === 'newGroup' ? 'btn' : 'btn-ghost'} style={{ flex: 1, fontSize: 11.5, padding: '8px 4px', whiteSpace: 'nowrap' }}
                  onClick={() => { leaveClient(); setActiveGroup(null); setPane('newGroup') }}>+ Group</button>
                <button className={pane === 'broadcast' ? 'btn' : 'btn-ghost'} style={{ flex: 1, fontSize: 11.5, padding: '8px 4px', whiteSpace: 'nowrap' }}
                  onClick={() => { leaveClient(); setActiveGroup(null); setPane('broadcast') }}>📣 Broadcast</button>
              </div>
              <button className={pane === 'announce' ? 'btn' : 'btn-ghost'} style={{ fontSize: 11.5, padding: '8px 4px', whiteSpace: 'nowrap' }}
                onClick={() => { leaveClient(); setActiveGroup(null); setPane('announce') }}>📢 Announcements</button>
              {groups.length > 0 && <div className="eyebrow" style={{ fontSize: 10, marginTop: 6 }}>Groups</div>}
              {groups.map(g => {
                const isActive = activeGroup?.id === g.id && (pane === 'group' || pane === 'manage')
                const u = g.unread > 0 && !isActive
                return (
                  <button key={g.id} className={isActive ? 'btn' : 'btn-ghost'} onClick={() => openGroup(g)}
                    style={{ textAlign: 'left', fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 8, opacity: g.archived ? 0.6 : 1,
                      ...(u ? { borderColor: 'var(--orange)', background: 'rgba(255,85,0,0.14)', boxShadow: '0 0 0 1px var(--orange) inset' } : {}) }}>
                    <span style={{ width: 26, height: 26, borderRadius: 13, background: 'var(--steel)', display: 'grid', placeItems: 'center', fontSize: 13, flexShrink: 0 }}>👥</span>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: u ? 800 : undefined }}>{g.name}</span>
                      <span className="muted" style={{ display: 'block', fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...(u ? { color: 'var(--orange-hot)', fontWeight: 600 } : {}) }}>
                        {g.archived ? 'Archived' : (g.last_body || `${g.member_count} members`)}
                      </span>
                    </span>
                    {u && <span style={{ flexShrink: 0, minWidth: 20, height: 20, borderRadius: 10, background: 'var(--orange)', color: '#000', fontSize: 11.5, fontWeight: 900, display: 'grid', placeItems: 'center', padding: '0 6px' }}>{g.unread > 99 ? '99+' : g.unread}</span>}
                  </button>
                )
              })}
              <div className="eyebrow" style={{ fontSize: 10, marginTop: 6 }}>Clients</div>
            </>
          ) : (
            <p className="muted" style={{ fontSize: 11.5, margin: '0 2px 4px' }}>Group chats need migration_update137 run in Supabase.</p>
          )}
          {Object.keys(unread).length > 0 && (
            <div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--orange-hot)', textTransform: 'uppercase', letterSpacing: '.06em', padding: '0 2px 2px' }}>
              {Object.keys(unread).length} {Object.keys(unread).length === 1 ? 'client has' : 'clients have'} new messages
            </div>
          )}
          {sortByUnread(clients.filter(c => showArchived || c.status !== 'exited' || unread[c.id]), unread).map(c => {
            const u = unread[c.id], isActive = active?.id === c.id
            return (
              <button key={c.id} className={isActive ? 'btn' : 'btn-ghost'} aria-label={u ? `${c.full_name}, ${u.count} new` : c.full_name}
                style={{ textAlign: 'left', fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 8, position: 'relative',
                  ...(u && !isActive ? { borderColor: 'var(--orange)', background: 'rgba(255,85,0,0.14)', boxShadow: '0 0 0 1px var(--orange) inset' } : {}) }}
                onClick={() => openClient(c)}>
                <Avatar url={c.avatar_url} name={c.full_name} size={26} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: u ? 800 : undefined }}>{c.full_name || c.id.slice(0, 8)}</span>
                  {u && <span style={{ display: 'block', fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--orange-hot)', fontWeight: 600 }}>{u.preview || 'New message'}</span>}
                </span>
                {u && <span style={{ flexShrink: 0, minWidth: 20, height: 20, borderRadius: 10, background: 'var(--orange)', color: '#000', fontSize: 11.5, fontWeight: 900, display: 'grid', placeItems: 'center', padding: '0 6px' }}>{u.count > 99 ? '99+' : u.count}</span>}
              </button>
            )
          })}
          {clients.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No clients yet.</p>}
          {clients.some(c => c.status === 'exited') && (
            <button onClick={() => setShowArchived(v => !v)} style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 12, textAlign: 'left', padding: '6px 2px', cursor: 'pointer', textDecoration: 'underline' }}>
              {showArchived ? 'Hide archived' : `Show archived (${clients.filter(c => c.status === 'exited').length})`}
            </button>
          )}
        </div>
        <div className="card msg-thread" style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '65vh', overflowY: pane === 'client' || pane === 'group' ? undefined : 'auto' }}>
          {pane === 'announce' ? (
            <Announcements coachId={me} />
          ) : pane === 'newGroup' ? (
            <NewGroup clients={clients} coachId={me} onCancel={() => setPane('client')}
              onCreated={async g => { await loadGroups(); openGroup({ ...g, unread: 0 }) }} />
          ) : pane === 'broadcast' ? (
            <Broadcast clients={clients} coachId={me} onCancel={() => setPane('client')}
              onDone={n => { setPane('client'); setFlash(`Sent to ${n} client${n === 1 ? '' : 's'}.`); setTimeout(() => setFlash(''), 4000) }} />
          ) : pane === 'manage' && activeGroup ? (
            <ManageGroup group={activeGroup} clients={clients} coachId={me} onClose={() => setPane('group')}
              onSaved={g => { setActiveGroup(g); setPane('group'); loadGroups() }}
              onDeleted={() => { setActiveGroup(null); setPane('client'); loadGroups() }} />
          ) : pane === 'group' && activeGroup ? (
            <GroupThread key={activeGroup.id} group={activeGroup} profile={{ ...profile, id: me }} selfId={profile.id} isCoach height="100%" onManage={() => setPane('manage')} />
          ) : !active
            ? <p className="muted" style={{ margin: 'auto' }}>Select a client or group.</p>
            : <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 10, marginBottom: 10, borderBottom: '1px solid var(--line)' }}>
                  <Link to={`/coach/client/${active.id}`} style={{ flex: 1, minWidth: 0, color: 'inherit', fontWeight: 800, fontSize: 16, textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{active.full_name || 'Client'}</Link>
                  <button type="button" className="btn-ghost" aria-pressed={info} aria-label="Client info" title={info ? 'Hide client info' : 'Show client info'} onClick={() => showInfo(!info)}
                    style={{ padding: 7, display: 'flex', ...(info ? { color: 'var(--orange-hot)', borderColor: 'var(--orange)' } : {}) }}><PanelRight size={18} /></button>
                </div>
                <div className="chat-scroll" style={{ flex: 1, overflowY: 'auto', paddingBottom: 10 }}>
                  {msgs.map(m => (
                    <div key={m.id} className={`bubble ${m.sender_id === me ? 'me' : 'them'}`}>
                      {m.msg_type === 'audio' ? (
                        audioUrls[m.id]
                          ? <audio src={audioUrls[m.id]} controls style={{ height: 34, maxWidth: 220 }} />
                          : <button onClick={() => playAudio(m)} style={{ background: 'none', color: 'inherit', fontWeight: 700, fontSize: 13 }}>▶ Voice note</button>
                      ) : m.msg_type === 'file' ? (
                        <button onClick={() => openFile(m)} style={{ background: 'none', color: 'inherit', fontWeight: 700, fontSize: 13, textAlign: 'left' }}>📎 {m.file_name || 'Attachment'}</button>
                      ) : m.body}
                      {m.sent_by_name && <div style={{ fontSize: 10.5, opacity: 0.7, marginTop: 3 }}>sent by {m.sent_by_name}</div>}
                    </div>
                  ))}
                  <div ref={bottomRef} />
                </div>
                {showTemplates && (
                  <div style={{ background: 'var(--steel)', borderRadius: 8, padding: 10, marginBottom: 8, maxHeight: 220, overflowY: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span className="eyebrow" style={{ fontSize: 10 }}>Quick replies</span>
                      <button onClick={() => setShowTemplates(false)} style={{ background: 'none', color: 'var(--muted)', fontSize: 12 }}>✕</button>
                    </div>
                    {templates.map(t => (
                      <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                        <button onClick={() => useTemplate(t.body)} style={{ background: 'none', textAlign: 'left', flex: 1, fontSize: 12.5 }}>
                          <strong>{t.label}</strong>
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 1 }}>{t.body.length > 60 ? t.body.slice(0,60) + '…' : t.body}</div>
                        </button>
                        <button onClick={() => deleteTemplate(t.id)} style={{ background: 'none', color: 'var(--red)', fontSize: 11 }}>✕</button>
                      </div>
                    ))}
                    {templates.length === 0 && <p className="muted" style={{ fontSize: 12 }}>No templates yet — add one below.</p>}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                      <input placeholder="Label (e.g. Check-in reminder)" value={newTpl.label} onChange={e => setNewTpl({ ...newTpl, label: e.target.value })} style={{ padding: '6px 8px', fontSize: 12 }} />
                      <textarea rows="2" placeholder="Message text" value={newTpl.body} onChange={e => setNewTpl({ ...newTpl, body: e.target.value })} style={{ fontSize: 12 }} />
                      <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12 }} onClick={saveTemplate}>Save template</button>
                    </div>
                  </div>
                )}
                <MessageBox value={text} onChange={setText} onSend={send} placeholder={`Message ${active.full_name}…`}>
                  <button className="btn-ghost" style={{ padding: '10px 12px' }} title="Quick replies" onClick={() => setShowTemplates(s => !s)}>💬</button>
                  <label className="btn-ghost" style={{ padding: '10px 14px', cursor: 'pointer' }} title="Attach a file">
                    {attaching ? '…' : '📎'}
                    <input type="file" style={{ display: 'none' }} disabled={attaching} onChange={e => sendFile(e.target.files[0])} />
                  </label>
                  <button className="btn-ghost" style={{ padding: '10px 12px' }} title="Send later" aria-label="Send later" onClick={() => navigate('/coach/scheduled', { state: { schedule: { body: text, to: [active.id] } } })}>🕒</button>
                  <VoiceRecorder userId={me} onSent={sendVoice} />
                </MessageBox>
              </>}
        </div>
        {info && pane === 'client' && active && <>
          <div className="ci-back" onClick={() => showInfo(false)} />
          <ClientInfoSidebar key={active.id} clientId={active.id} onClose={() => showInfo(false)} />
        </>}
      </div>
    </div>
  )
}
