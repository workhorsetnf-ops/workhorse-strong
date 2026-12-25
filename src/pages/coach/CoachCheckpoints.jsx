// Coach: phase checkpoints (Update 220). Where every 1:1 client is on Dark Match
// to Main Event, scored from what they've logged. Nobody moves up until you say so.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight, Flag, Minus, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { notifyEvent } from '../../lib/push'
import { localDateStr } from '../../lib/weeks'
import { addDays } from '../../lib/dashboard'
import { PHASES, RETRY_DAYS, earnedMessage, loadCheckpointData, nextMonday, onRoadmap, phaseOf, progressText, score, showDate, weekText } from '../../lib/checkpoints'
import Avatar from '../Avatar'

const small = { padding: '6px 10px', fontSize: 12.5 }
const COLOR = { met: 'var(--green)', kept: 'var(--green)', pass: 'var(--green)', na: 'var(--muted)', behind: 'var(--red)', open: 'var(--muted)' }
export function PhaseChip({ phase }) {
  return <span style={{ background: phase.color, color: phase.n > 2 ? '#140A02' : '#fff', fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', borderRadius: 6, padding: '3px 8px', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{phase.name}</span>
}
export function PhaseBar({ n, done = false }) {
  return <div aria-hidden="true" style={{ display: 'flex', gap: 4 }}>{PHASES.map(p => <span key={p.n} style={{ flex: 1, height: 6, borderRadius: 3, background: p.n < n || done ? p.color : p.n === n ? `linear-gradient(90deg, ${p.color} 50%, var(--steel) 50%)` : 'var(--steel)' }} />)}</div>
}

export default function CoachCheckpoints() {
  const { inboxId } = useAuth()
  const today = localDateStr()
  const [clients, setClients] = useState(null)
  const [rows, setRows] = useState([])
  const [data, setData] = useState(null)
  const [missing, setMissing] = useState(false)
  const [startOn, setStartOn] = useState(nextMonday(today))
  const [open, setOpen] = useState(null)
  const [earn, setEarn] = useState(null)          // { s, client, body, send }
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function load() {
    const [{ data: cs }, { data: rs, error }] = await Promise.all([
      supabase.from('profiles').select('*').eq('role', 'client').order('full_name'), supabase.from('client_checkpoints').select('*').order('phase'),
    ])
    const list = (cs || []).filter(onRoadmap)
    if (error) { setMissing(true); setClients(list); return }
    setClients(list); setRows(rs || [])
    const pairs = list.map(client => ({ client, row: (rs || []).find(r => r.client_id === client.id && r.status === 'active') })).filter(p => p.row)
    setData(await loadCheckpointData(supabase, pairs, today))
  }
  useEffect(() => { load() }, [])

  async function start(list) {
    setBusy(true)
    const { error } = await supabase.from('client_checkpoints').insert(list.map(c => ({ client_id: c.id, phase: 1, started_on: startOn })))
    setBusy(false)
    setNote(error ? 'Could not start: ' + error.message : `${list.length === 1 ? list[0].full_name : `${list.length} clients`} start${list.length === 1 ? 's' : ''} The Lock-Up on ${showDate(startOn)}.`)
    load()
  }
  async function patch(row, p) {
    setRows(rs => rs.map(r => (r.id === row.id ? { ...r, ...p } : r)))
    const { error } = await supabase.from('client_checkpoints').update(p).eq('id', row.id)
    if (error) { setNote('Could not save: ' + error.message); load() }
  }
  const mark = (row, key, m) => { const marks = { ...(row.marks || {}) }; const next = { ...(marks[key] || {}), ...m }; if (!next.state) delete next.state; marks[key] = next; patch(row, { marks }) }

  function twoMore(s) {
    const short = s.items.filter(i => !i.met)
    if (!window.confirm(`Give 2 more weeks to hit only what’s missing?\n\n${short.map(i => '• ' + i.label).join('\n')}\n\nWhat they’ve already earned stays earned.`)) return
    const marks = { ...(s.row.marks || {}) }
    for (const i of short) if (i.key !== 'shows') delete marks[i.key]        // calls and reminders count fresh; show weekends add up
    patch(s.row, { passed: s.items.filter(i => i.met).map(i => i.key), retries: s.row.retries + 1, retry_from: today, marks })
  }
  function weekOff(row, name) {
    if (!window.confirm(`Take the next 7 days, starting today, out of ${name}’s phase? Nothing counts against them and their end date moves back a week.`)) return
    patch(row, { off_days: [...new Set([...(row.off_days || []), ...Array.from({ length: 7 }, (_, i) => addDays(today, i))])].sort() })
  }
  async function confirmEarn() {
    const { s, client, body, send } = earn
    setBusy(true)
    const { error } = await supabase.rpc('checkpoint_earn', { p_id: s.row.id, p_today: today, p_next_start: nextMonday(today) })
    if (error) { setBusy(false); setNote('Could not move them up: ' + error.message); setEarn(null); load(); return }
    let msg = ''
    if (send && body.trim()) {
      const { error: e } = await supabase.from('messages').insert({ sender_id: inboxId, recipient_id: client.id, body: body.trim() })
      if (e) msg = ' The message didn’t send: ' + e.message
      else notifyEvent('message', { to: client.id })
    }
    if (s.phase.n === 4) await supabase.from('coach_tasks').insert({ title: `${client.full_name} finished all 4 phases: renewal talk + finisher gear`, due_date: today })
    setBusy(false); setEarn(null)
    setNote((s.phase.n === 4 ? `${client.full_name} finished the roadmap. The renewal talk is on your Today’s Tasks.` : `${client.full_name} starts ${phaseOf(s.phase.n + 1).name} on ${showDate(nextMonday(today))}. Give them a shout-out on the group call.`) + msg)
    load()
  }
  async function undo(client, last) {
    if (!window.confirm(`Put ${client.full_name} back in ${phaseOf(last.phase).name}? The phase they just started is cleared.`)) return
    const { error } = await supabase.rpc('checkpoint_undo', { p_client: client.id })
    if (error) setNote('Could not undo: ' + error.message)
    load()
  }

  if (!clients) return <div className="muted">Loading…</div>
  if (missing) return <div className="card">Run <code>migration_update220_checkpoints.sql</code> in the Supabase SQL Editor first, then reload.</div>

  const mine = id => rows.filter(r => r.client_id === id)
  const fresh = clients.filter(c => !mine(c.id).length)
  const finished = clients.filter(c => mine(c.id).some(r => r.phase === 4 && r.status === 'earned'))
  const running = clients.map(client => ({ client, row: mine(client.id).find(r => r.status === 'active') })).filter(p => p.row && data?.[p.client.id])
    .map(p => ({ ...p, s: score(p.row, p.client, data[p.client.id], today) }))
    // the ones waiting on you first, then whoever ends soonest
    .sort((a, b) => Number(b.s.win.over) - Number(a.s.win.over) || String(a.s.win.end || '9').localeCompare(String(b.s.win.end || '9')))
  const waiting = running.filter(r => r.s.win.over).length

  const startBox = (list, label) => (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <strong style={{ fontSize: 16 }}>{label}</strong>
      <div className="muted" style={{ fontSize: 13.5 }}>{list.map(c => c.full_name || c.email).join(', ')}</div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 13, fontWeight: 700 }}>Week 1 starts<input type="date" value={startOn} onChange={e => e.target.value && setStartOn(e.target.value)} style={{ display: 'block', marginTop: 4 }} /></label>
        <button className="btn" disabled={busy} onClick={() => start(list)}>Start {list.length === 1 ? list[0].full_name : `all ${list.length}`} in The Lock-Up</button>
      </div>
    </div>
  )

  return (
    <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Flag size={25} /> Phase checkpoints</h1>
      <p className="muted" style={{ margin: '-4px 0 4px', fontSize: 14 }}>Dark Match to Main Event. Scored from what they log. Nobody moves up until you tap Earned it.</p>
      {note && <div role="status" className="card" style={{ padding: '9px 13px', fontSize: 14 }}>{note}</div>}
      {fresh.length > 0 && startBox(fresh, rows.length ? 'Not started yet' : 'Start everyone in The Lock-Up')}
      {rows.length > 0 && !data && <div className="muted">Scoring everyone…</div>}
      {waiting > 0 && <div className="eyebrow">{waiting} waiting on you</div>}

      {running.map(({ client: c, row, s }) => {
        const isOpen = open === c.id, last = mine(c.id).filter(r => r.status === 'earned').pop()
        return (
          <div key={c.id} className="card" data-client={c.id} style={{ padding: 0, borderLeft: `4px solid ${s.phase.color}` }}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.id)} style={{ width: '100%', background: 'none', border: 'none', color: 'inherit', textAlign: 'left', padding: '13px 15px', display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', flexWrap: 'wrap' }}>
              <Avatar url={c.avatar_url} name={c.full_name} size={34} />
              <span style={{ flex: '1 1 150px', minWidth: 0 }}><strong style={{ fontSize: 15.5 }}>{c.full_name}</strong><span className="muted" style={{ display: 'block', fontSize: 12.5 }}>{c.status === 'paused' ? 'On pause, nothing counts' : weekText(s)}{s.win.end && !s.win.over && c.status !== 'paused' ? ` · ends ${showDate(s.win.end)}` : ''}</span></span>
              <PhaseChip phase={s.phase} />
              <strong style={{ fontSize: 14, color: s.met === s.total ? 'var(--green)' : s.win.over ? 'var(--red)' : undefined, whiteSpace: 'nowrap' }}>{s.met} of {s.total}</strong>
              {isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            </button>
            {isOpen && (
              <div style={{ padding: '0 15px 15px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                {s.items.map(i => (
                  <div key={i.key} data-item={i.key} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ width: 10, height: 10, borderRadius: 5, background: COLOR[i.state], flexShrink: 0 }} />
                    <span style={{ flex: '1 1 210px', minWidth: 0 }}><span style={{ fontSize: 14.5, fontWeight: 600 }}>{i.label}</span>{i.note && <span className="muted" style={{ display: 'block', fontSize: 12.5 }}>{i.note}</span>}</span>
                    <strong style={{ fontSize: 14, color: COLOR[i.state] === 'var(--muted)' ? undefined : COLOR[i.state] }}>{progressText(i)}</strong>
                    {i.hand && i.state !== 'kept' && i.state !== 'na' && <span style={{ display: 'flex', gap: 4 }}>
                      <button className="btn-ghost" style={small} aria-label={`One less: ${i.label}`} disabled={!i.have} onClick={() => mark(row, i.key, { n: Math.max(0, i.have - 1) })}><Minus size={13} /></button>
                      <button className="btn-ghost" style={small} aria-label={`One more: ${i.label}`} onClick={() => mark(row, i.key, { n: i.have + 1 })}><Plus size={13} /></button>
                    </span>}
                    {i.state === 'pass' || i.state === 'na'
                      ? <button className="btn-ghost" style={small} onClick={() => mark(row, i.key, { state: null })}>Undo “{i.state === 'pass' ? 'Count it' : 'Doesn’t apply'}”</button>
                      : !i.met && <span style={{ display: 'flex', gap: 4 }}>
                        <button className="btn-ghost" style={small} onClick={() => mark(row, i.key, { state: 'pass' })}>Count it</button>
                        <button className="btn-ghost" style={small} onClick={() => mark(row, i.key, { state: 'na' })}>Doesn’t apply</button>
                      </span>}
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                  <button className={s.ready ? 'btn' : 'btn-ghost'} onClick={() => setEarn({ s, client: c, body: earnedMessage(s, c.full_name), send: true })}>Earned it</button>
                  {s.win.over && s.met < s.total && <button className="btn" onClick={() => twoMore(s)}>2 more weeks</button>}
                  <button className="btn-ghost" onClick={() => weekOff(row, c.full_name)}>Week off</button>
                  <Link className="btn-ghost" style={{ textDecoration: 'none' }} to={`/coach/client/${c.id}`}>Open client</Link>
                  {last && <button className="btn-ghost" onClick={() => undo(c, last)}>Back to {phaseOf(last.phase).name}</button>}
                </div>
                {row.retries > 0 && <div className="muted" style={{ fontSize: 12.5 }}>Extra {RETRY_DAYS} days given {row.retries}x.{row.retries >= 2 ? ' Your rule: after 3 talks about the same thing, talk about whether it’s the right fit.' : ''}</div>}
              </div>
            )}
          </div>
        )
      })}

      {finished.length > 0 && <div className="card"><strong>Finished all four phases</strong>{finished.map(c => <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}><span style={{ flex: 1 }}>🔥 {c.full_name}</span><button className="btn-ghost" style={small} onClick={() => undo(c, mine(c.id).find(r => r.phase === 4))}>Undo</button></div>)}</div>}

      {earn && (
        <div onClick={() => !busy && setEarn(null)} style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,.65)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <div role="dialog" aria-label="Earned it" onClick={e => e.stopPropagation()} className="card" style={{ width: '100%', maxWidth: 520, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '88dvh', overflowY: 'auto' }}>
            <h2 style={{ fontSize: 21 }}>{earn.client.full_name} earned {earn.s.phase.name}?</h2>
            {earn.s.met < earn.s.total && <div style={{ fontSize: 13.5, color: 'var(--orange-hot)' }}>Not hit yet: {earn.s.items.filter(i => !i.met).map(i => i.label.toLowerCase()).join('; ')}. Your call.</div>}
            {!earn.s.win.over && <div className="muted" style={{ fontSize: 13.5 }}>Their time in this phase isn’t up yet ({weekText(earn.s).toLowerCase()}).</div>}
            <div className="muted" style={{ fontSize: 13.5 }}>{earn.s.phase.n < 4 ? `${phaseOf(earn.s.phase.n + 1).name} starts ${showDate(nextMonday(today))}.` : 'That’s the whole roadmap. A renewal task goes on your list.'}</div>
            <label style={{ fontSize: 14, display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={earn.send} onChange={e => setEarn({ ...earn, send: e.target.checked })} style={{ width: 'auto' }} /> Send them this message</label>
            {earn.send && <textarea aria-label="Message" rows={6} value={earn.body} onChange={e => setEarn({ ...earn, body: e.target.value })} />}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" disabled={busy} onClick={confirmEarn}>{busy ? 'Saving…' : earn.s.phase.n < 4 ? 'Move them up' : 'Finish the roadmap'}</button>
              <button className="btn-ghost" disabled={busy} onClick={() => setEarn(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
