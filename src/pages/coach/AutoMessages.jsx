// Coach: Auto messages (Update 209). Turn automated client messages on/off,
// pick which triggers run, edit the messages, see exactly who gets what
// today, and see what's been sent and whether it worked.
// The daily job (api/auto-messages.js) runs the same plan as the preview.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { callApi } from '../../lib/push'
import { localDateStr } from '../../lib/weeks'
import { TRIGGERS, DEFAULT_TEMPLATES, planToday, responded } from '../../lib/autoMessages'
import Avatar from '../Avatar'

const RUNG_LABEL = { 1: 'Nudge', 2: 'Follow-up', 3: 'Your task' }
const winRungs = t => (TRIGGERS[t].kind === 'nudge' ? [1, 2] : [1])
// what kind of message it is, for the labels: shout-out, regular touch, or a ladder step
const kindLabel = (t, rung) => (TRIGGERS[t]?.kind === 'win' ? 'Shout-out' : TRIGGERS[t]?.kind === 'touch' ? 'Regular' : RUNG_LABEL[rung])
const fmt = d => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })

export default function AutoMessages() {
  const today = localDateStr()
  const [settings, setSettings] = useState(null)
  const [templates, setTemplates] = useState([])
  const [plan, setPlan] = useState(null)
  const [log, setLog] = useState([])
  const [activity, setActivity] = useState({})
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState('today')
  const [drafts, setDrafts] = useState({})        // template id -> edited body
  const [loaded, setLoaded] = useState(false)
  const [sendingNow, setSendingNow] = useState(false)
  const [sentNote, setSentNote] = useState('')

  // Update 210: send today's batch right away instead of waiting for 11am.
  // Same job as the daily run, so it never double-sends (one a day per client).
  async function sendNow() {
    const n = (plan || []).filter(p => p.message).length
    if (!window.confirm(`Send ${n} message${n === 1 ? '' : 's'} now? Each client gets it in their Coach chat with a push.`)) return
    setSendingNow(true); setSentNote('')
    try {
      const r = await callApi('/api/auto-messages', {})
      setSentNote(r.skipped ? `Nothing sent: ${r.skipped}.` : `Sent ${r.messages} message${r.messages === 1 ? '' : 's'}${r.tasks ? ` and added ${r.tasks} task${r.tasks === 1 ? '' : 's'} to Today's Tasks` : ''}.${r.errors?.length ? ` ${r.errors.length} failed.` : ''}`)
      await load()
    } catch (e) { setSentNote(`Couldn't send: ${e.message}`) }
    setSendingNow(false)
  }

  async function load() {
    const [st, tp] = await Promise.all([
      supabase.from('auto_message_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('auto_message_templates').select('*').order('position'),
    ])
    if (st.error || tp.error) { setMissing(true); setLoaded(true); return }
    setSettings(st.data || { enabled: false, triggers: {} })
    setTemplates(tp.data || [])
    try {
      const p = await planToday(supabase, today)
      setPlan(p.plans)
    } catch { setPlan([]) }
    setLoaded(true)
  }
  useEffect(() => { load() }, [])

  // recent sends + what each client did after (from the same facts the plan used)
  useEffect(() => {
    if (!plan) return
    const rows = [], act = {}
    for (const p of plan) { act[p.client.id] = p.activity; for (const r of p.log || []) rows.push({ ...r, client: p.client }) }
    rows.sort((a, b) => String(b.sent_on).localeCompare(String(a.sent_on)) || String(b.created_at).localeCompare(String(a.created_at)))
    setLog(rows); setActivity(act)
  }, [plan])

  async function saveSettings(patch) {
    const next = { ...settings, ...patch }
    setSettings(next)
    await supabase.from('auto_message_settings').upsert({ id: 1, enabled: next.enabled, triggers: next.triggers || {}, updated_at: new Date().toISOString() })
  }
  const triggerOn = t => (settings?.triggers || {})[t] !== false
  async function toggleTrigger(t) { await saveSettings({ triggers: { ...(settings?.triggers || {}), [t]: !triggerOn(t) } }) }

  async function saveTemplate(t) {
    const body = (drafts[t.id] ?? t.body).trim()
    if (!body) return
    await supabase.from('auto_message_templates').update({ body }).eq('id', t.id)
    setDrafts(d => { const n = { ...d }; delete n[t.id]; return n })
    setTemplates(list => list.map(x => (x.id === t.id ? { ...x, body } : x)))
  }
  async function addTemplate(trigger, rung) {
    const seed = DEFAULT_TEMPLATES.find(d => d.trigger === trigger && d.rung === rung)?.body || 'Yo {name}, '
    const { data } = await supabase.from('auto_message_templates').insert({ trigger, rung, body: seed, position: templates.length }).select('*').single()
    if (data) setTemplates(list => [...list, data])
  }
  async function removeTemplate(t) {
    if (templates.filter(x => x.trigger === t.trigger && x.rung === t.rung).length <= 1) { alert('Keep at least one message here. Turn the trigger off instead if you don’t want it.'); return }
    await supabase.from('auto_message_templates').delete().eq('id', t.id)
    setTemplates(list => list.filter(x => x.id !== t.id))
  }

  if (!loaded) return <div className="muted">Loading…</div>
  if (missing) return <div className="card">Run <code>migration_update209_auto_messages.sql</code> in the Supabase SQL Editor first, then reload.</div>

  const sending = (plan || []).filter(p => p.message)
  const tasks = (plan || []).filter(p => p.task)
  const held = (plan || []).filter(p => !p.message && p.skipped && p.skipped !== 'paused' && p.active.length)

  // what worked: per trigger, how many did something that day or the next
  const since30 = log.filter(r => r.rung < 3 && String(r.sent_on) >= localDateStr(new Date(Date.now() - 30 * 864e5)))
  const stats = Object.keys(TRIGGERS).map(t => {
    const rows = since30.filter(r => r.trigger === t)
    const done = rows.filter(r => String(r.sent_on).slice(0, 10) < today && activity[r.client_id] && responded(r, activity[r.client_id]))
    const judged = rows.filter(r => String(r.sent_on).slice(0, 10) < today)
    return { t, sent: rows.length, pct: judged.length ? Math.round((done.length / judged.length) * 100) : null }
  })

  return (
    <div style={{ maxWidth: 860 }}>
      <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Bot size={26} /> Auto messages</h1>
      <p className="muted" style={{ marginTop: -6 }}>Sent once a day around 11am, from your account into each client's Coach chat with a phone push. Slipping clients get a nudge, then a follow-up 2 days later; if that doesn't work it lands on your Today's Tasks to reach out yourself. Clients who are on it get shout-outs. 1:1 clients (not group members) also get a check-in reminder on their check-in day (Friday if none is set), and a "how's it going?" touchpoint whenever nobody's messaged them in a while: every 7 days at 75+ on last week's Scorecard, every 3 days at 50–74, every 2 days under 50.</p>

      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', borderLeft: `4px solid ${settings.enabled ? 'var(--green)' : 'var(--line)'}` }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <strong style={{ fontSize: 16 }}>{settings.enabled ? 'On — sending every day' : 'Off — nothing is sent'}</strong>
          <div className="muted" style={{ fontSize: 13 }}>{settings.enabled ? 'Turn off any time; nothing already sent is touched.' : 'Check the preview and messages below, then switch it on.'}</div>
        </div>
        <button className={settings.enabled ? 'btn-ghost' : 'btn'} onClick={() => saveSettings({ enabled: !settings.enabled })}>{settings.enabled ? 'Turn off' : 'Turn on'}</button>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <strong>Triggers</strong>
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          {Object.entries(TRIGGERS).map(([k, t]) => (
            <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={triggerOn(k)} onChange={() => toggleTrigger(k)} style={{ width: 'auto' }} />
              <span><strong>{t.label}</strong> <span className="muted" style={{ fontSize: 13 }}>· {t.help}</span></span>
            </label>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, margin: '18px 0 10px' }}>
        {[['today', `Today (${sending.length + tasks.length})`], ['messages', 'Messages'], ['sent', 'Sent & results']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'btn' : 'btn-ghost'} style={{ padding: '6px 14px' }} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'today' && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="muted" style={{ fontSize: 13, flex: 1 }}>{settings.enabled ? 'Waiting to go out at the next 11am run. Already-sent ones are under Sent & results.' : 'Preview: what would go out if it were on. Turn it on above to send.'}</div>
            {settings.enabled && sending.length + tasks.length > 0 && <button className="btn" disabled={sendingNow} onClick={sendNow}>{sendingNow ? 'Sending…' : `Send now (${sending.length})`}</button>}
          </div>
          {sentNote && <div className="card" style={{ padding: '8px 12px', fontSize: 14 }}>{sentNote}</div>}
          {!sending.length && !tasks.length && <div className="card muted">Nothing to send today. Roster's on it. 👊</div>}
          {sending.map(p => (
            <div key={p.client.id} className="card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <Avatar url={p.client.avatar_url} name={p.client.full_name} size={34} />
              <div style={{ flex: 1 }}>
                <div><strong>{p.client.full_name}</strong> <span className="muted" style={{ fontSize: 12.5 }}>· {TRIGGERS[p.message.trigger].label} · {kindLabel(p.message.trigger, p.message.rung)}</span></div>
                <div style={{ marginTop: 4, fontSize: 14.5 }}>{p.message.body}</div>
              </div>
            </div>
          ))}
          {tasks.map(p => (
            <div key={p.client.id + 'task'} className="card" style={{ borderLeft: '3px solid var(--red)' }}>
              <strong>Task for you:</strong> {p.task.title}
            </div>
          ))}
          {held.length > 0 && (
            <div className="muted" style={{ fontSize: 13 }}>
              Held back today: {held.map(p => `${p.client.full_name} (${p.skipped})`).join(', ')}
            </div>
          )}
        </div>
      )}

      {tab === 'messages' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="muted" style={{ fontSize: 13 }}>{'{name}'} = first name, {'{days}'} = days late / sessions missed / days since logging, {'{streak}'} = days in a row. When there's more than one, they take turns.</div>
          {Object.entries(TRIGGERS).map(([k, t]) => winRungs(k).map(rung => (
            <div key={k + rung} className="card">
              <strong>{t.label}</strong> <span className="muted">· {t.kind === 'win' ? 'Shout-out' : t.kind === 'touch' ? (k === 'touchpoint' ? "Every 2, 3 or 7 days by last week's Scorecard" : 'On their check-in day') : rung === 1 ? 'Nudge (day it starts)' : 'Follow-up (2 days later)'}</span>
              <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                {templates.filter(x => x.trigger === k && x.rung === rung).map(x => (
                  <div key={x.id} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <textarea rows={2} value={drafts[x.id] ?? x.body} onChange={e => setDrafts(d => ({ ...d, [x.id]: e.target.value }))} style={{ flex: 1 }} />
                    {drafts[x.id] !== undefined && drafts[x.id] !== x.body && <button className="btn" style={{ padding: '6px 10px' }} onClick={() => saveTemplate(x)}>Save</button>}
                    <button className="btn-ghost" style={{ padding: '6px 8px' }} title="Delete" onClick={() => removeTemplate(x)}><Trash2 size={15} /></button>
                  </div>
                ))}
                <button className="btn-ghost" style={{ justifySelf: 'start', padding: '5px 10px', fontSize: 13 }} onClick={() => addTemplate(k, rung)}><Plus size={14} /> Add a version</button>
              </div>
            </div>
          )))}
        </div>
      )}

      {tab === 'sent' && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="card">
            <strong>Last 30 days</strong> <span className="muted" style={{ fontSize: 13 }}>· % who trained or logged something that day or the next</span>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 8 }}>
              {stats.map(s => (
                <div key={s.t}><div className="muted" style={{ fontSize: 12.5 }}>{TRIGGERS[s.t].label}</div><strong style={{ fontSize: 18 }}>{s.sent ? (s.pct === null ? '—' : `${s.pct}%`) : '—'}</strong> <span className="muted" style={{ fontSize: 12 }}>{s.sent} sent</span></div>
              ))}
            </div>
          </div>
          {!log.length && <div className="card muted">Nothing sent yet.</div>}
          {log.slice(0, 100).map(r => {
            const past = String(r.sent_on).slice(0, 10) < today
            const worked = past && activity[r.client_id] ? responded(r, activity[r.client_id]) : null
            return (
              <div key={r.id} className="card" style={{ padding: '10px 14px' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>{r.client.full_name}</strong>
                  <span className="muted" style={{ fontSize: 12.5 }}>{fmt(r.sent_on)} · {TRIGGERS[r.trigger]?.label || r.trigger} · {kindLabel(r.trigger, r.rung)}</span>
                  {r.rung < 3 && TRIGGERS[r.trigger]?.kind === 'nudge' && worked !== null && (
                    <span style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 700, color: worked ? 'var(--green)' : 'var(--red)' }}>{worked ? 'Got moving' : 'No change'}</span>
                  )}
                </div>
                {r.body && <div style={{ fontSize: 13.5, marginTop: 3 }}>{r.body}</div>}
                {r.rung === 3 && <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>Added to your Today's Tasks. <Link to="/coach">Home</Link></div>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
