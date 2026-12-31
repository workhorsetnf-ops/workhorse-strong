// Metric tests (Update 200): CoachRx-style test groups with each client's
// current result and history. Used in two places:
//   coach: Metrics panel on the client workspace (can add/edit tests and groups)
//   coach: Index -> Metric groups (Update 235), no client: just the tests themselves
//   client: Profile -> Performance tests (logs their own results)
import { useEffect, useState } from 'react'
import { Plus, ChevronDown, ChevronRight, Video, Pencil, Trash2, Trophy, TrendingUp, TrendingDown } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { localDateStr } from '../lib/weeks'
import { UNITS, parseValue, formatValue, summarize, sortResults } from '../lib/metrics'

const GROUP_COLORS = ['var(--orange)', 'var(--blue)', 'var(--gold)', 'var(--teal)', 'var(--purple)', 'var(--pink)', 'var(--green)']
const fmtDate = d => (d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const iconBtn = { background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 4, display: 'flex' }
const missingTables = e => /does not exist|schema cache/i.test(e?.message || '')

export default function MetricTests({ clientId, coach = false }) {
  const { profile } = useAuth() || {}
  const [groups, setGroups] = useState(null)
  const [tests, setTests] = useState([])
  const [results, setResults] = useState([])
  const [open, setOpen] = useState({})
  const [openTest, setOpenTest] = useState(null)
  const [editing, setEditing] = useState(null) // test id, or 'new:<groupId>'
  const [err, setErr] = useState('')
  const setup = coach && !clientId   // the Index page

  async function load() {
    const [g, t, r] = await Promise.all([
      supabase.from('metric_groups').select('*').order('position'),
      supabase.from('metric_tests').select('*').order('position'),
      setup ? { data: [] } : supabase.from('metric_results').select('*').eq('client_id', clientId),
    ])
    const e = g.error || t.error || r.error
    if (e) { setErr(missingTables(e) ? 'Run migration_update200_metric_tests.sql in Supabase to switch on tests.' : e.message); setGroups([]); return }
    setErr(''); setGroups(g.data || []); setTests(t.data || []); setResults(r.data || [])
  }
  useEffect(() => { if (clientId || setup) load() }, [clientId])

  async function addGroup() {
    const name = prompt('Name for the new test group')
    if (!name?.trim()) return
    const { error } = await supabase.from('metric_groups').insert({ name: name.trim(), position: (groups?.length || 0) })
    if (error) return alert(error.message)
    load()
  }
  async function renameGroup(g) {
    const name = prompt('Rename group', g.name)
    if (!name?.trim() || name.trim() === g.name) return
    await supabase.from('metric_groups').update({ name: name.trim() }).eq('id', g.id); load()
  }
  async function deleteGroup(g) {
    const n = tests.filter(t => t.group_id === g.id).length
    if (!confirm(`Delete "${g.name}"${n ? ` and its ${n} test${n === 1 ? '' : 's'}` : ''}? Every client's results for ${n === 1 ? 'that test' : 'those tests'} go too. This can't be undone.`)) return
    await supabase.from('metric_groups').delete().eq('id', g.id); load()
  }

  if (groups === null) return <p className="muted">Loading tests…</p>
  if (err) return <p style={{ fontSize: 13, color: 'var(--red)' }}>{err}</p>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {coach && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn-ghost" onClick={addGroup} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', fontSize: 13 }}><Plus size={15} /> Group</button>
        </div>
      )}
      {groups.length === 0 && <p className="muted" style={{ fontSize: 13 }}>{coach ? 'No test groups yet. Add one to start.' : 'Your coach hasn’t set up any tests yet.'}</p>}
      {groups.map((g, gi) => {
        const color = GROUP_COLORS[gi % GROUP_COLORS.length]
        const gTests = tests.filter(t => t.group_id === g.id)
        const tested = gTests.filter(t => results.some(r => r.test_id === t.id)).length
        const isOpen = !!open[g.id]
        return (
          <div key={g.id} style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--steel)', borderLeft: `4px solid ${color}`, padding: '11px 12px' }}>
              <button type="button" onClick={() => setOpen(o => ({ ...o, [g.id]: !isOpen }))} aria-expanded={isOpen}
                style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', color: 'var(--white)', cursor: 'pointer', textAlign: 'left', padding: 0 }}>
                {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <strong style={{ fontSize: 15 }}>{g.name}</strong>
                <span style={{ fontSize: 12, fontWeight: 700, color }}>{setup ? `${gTests.length} test${gTests.length === 1 ? '' : 's'}` : `${tested}/${gTests.length}`}</span>
              </button>
              {coach && <>
                <button type="button" style={iconBtn} aria-label={`Rename ${g.name}`} onClick={() => renameGroup(g)}><Pencil size={14} /></button>
                <button type="button" style={iconBtn} aria-label={`Delete ${g.name}`} onClick={() => deleteGroup(g)}><Trash2 size={14} /></button>
                <button type="button" style={{ ...iconBtn, color: 'var(--white)' }} aria-label={`Add test to ${g.name}`} onClick={() => { setOpen(o => ({ ...o, [g.id]: true })); setEditing('new:' + g.id) }}><Plus size={17} /></button>
              </>}
            </div>
            {isOpen && (
              <div style={{ background: 'var(--coal)' }}>
                {editing === 'new:' + g.id && <TestEditor groupId={g.id} position={gTests.length} onDone={() => { setEditing(null); load() }} />}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 14px', fontSize: 11, fontWeight: 800, letterSpacing: '.06em', color: 'var(--muted)' }}>
                  <span>NAME</span><span>{setup ? 'MEASURED IN' : 'CURRENT'}</span>
                </div>
                {gTests.length === 0 && <p className="muted" style={{ fontSize: 13, padding: '4px 14px 12px' }}>No tests in this group yet.</p>}
                {gTests.map(t => {
                  const mine = results.filter(r => r.test_id === t.id)
                  const sum = summarize(mine, t.better)
                  const isOpenT = openTest === t.id
                  return (
                    <div key={t.id} style={{ borderTop: '1px solid var(--line)' }}>
                      <div role="button" tabIndex={0} onClick={() => setOpenTest(isOpenT ? null : t.id)} onKeyDown={e => e.key === 'Enter' && setOpenTest(isOpenT ? null : t.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', cursor: 'pointer', background: isOpenT ? 'rgb(var(--wash-rgb) / .03)' : 'transparent' }}>
                        <span style={{ flex: 1, fontSize: 14 }}>{t.name}</span>
                        {t.video_url && <a href={t.video_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} aria-label={`Video for ${t.name}`} style={{ color: 'var(--muted)', display: 'flex' }}><Video size={16} /></a>}
                        <span style={{ minWidth: 86, textAlign: 'right', fontWeight: 800, fontSize: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 5,
                          color: sum.current ? 'var(--white)' : 'var(--muted)' }}>
                          {sum.isBest && <Trophy size={13} color="var(--gold)" aria-label="Best ever" />}
                          {sum.change === 1 && <TrendingUp size={14} color="var(--green)" aria-label="Better than last time" />}
                          {sum.change === -1 && <TrendingDown size={14} color="var(--red)" aria-label="Worse than last time" />}
                          {setup ? (UNITS.find(([k]) => k === t.unit)?.[1] || t.unit) : sum.current ? formatValue(sum.current.value, t.unit) : '–'}
                        </span>
                      </div>
                      {isOpenT && (editing === t.id
                        ? <TestEditor test={t} onDone={() => { setEditing(null); load() }} />
                        : <TestDetail test={t} results={mine} clientId={clientId} me={profile?.id} coach={coach} color={color}
                            onEdit={() => setEditing(t.id)} onChange={load} />)}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function TestDetail({ test, results, clientId, me, coach, color, onEdit, onChange }) {
  const [val, setVal] = useState('')
  const [date, setDate] = useState(localDateStr())
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const list = sortResults(results)
  const sum = summarize(results, test.better)

  async function save() {
    const v = parseValue(val, test.unit)
    if (v === null) return setMsg(test.unit === 'time' ? 'Enter a time like 7:24' : 'Enter a number')
    const { error } = await supabase.from('metric_results').insert({ client_id: clientId, test_id: test.id, value: v, tested_on: date || localDateStr(), note: note.trim() })
    if (error) return setMsg('Couldn’t save: ' + error.message)
    setVal(''); setNote(''); setMsg('Saved'); onChange()
  }
  async function del(r) {
    if (!confirm(`Delete the ${formatValue(r.value, test.unit)} result from ${fmtDate(r.tested_on)}?`)) return
    await supabase.from('metric_results').delete().eq('id', r.id); onChange()
  }
  async function deleteTest() {
    if (!confirm(`Delete the "${test.name}" test? Every client's results for it go too. This can't be undone.`)) return
    await supabase.from('metric_tests').delete().eq('id', test.id); onChange()
  }

  return (
    <div style={{ padding: '4px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      {test.description && <p style={{ fontSize: 13, lineHeight: 1.5, borderLeft: `2px solid ${color}`, paddingLeft: 8 }}>{test.description}</p>}
      {sum.best && sum.count > 1 && (
        <p className="muted" style={{ fontSize: 12.5 }}>Best: <strong style={{ color: 'var(--white)' }}>{formatValue(sum.best.value, test.unit)}</strong> ({fmtDate(sum.best.tested_on)}) · {test.better === 'lower' ? 'Lower is better' : 'Higher is better'}</p>
      )}
      {test.max_lift && <p className="muted" style={{ fontSize: 12 }}>Updates the {test.max_lift} max used for % loads.</p>}

      {clientId && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <input aria-label={`${test.name} result`} inputMode={test.unit === 'time' ? 'text' : 'decimal'} placeholder={test.unit === 'time' ? 'm:ss' : test.unit}
          value={val} onChange={e => setVal(e.target.value)} onKeyDown={e => e.key === 'Enter' && save()} style={{ flex: '1 1 90px', minWidth: 0 }} />
        <input type="date" aria-label="Test date" value={date} max={localDateStr()} onChange={e => setDate(e.target.value)} style={{ flex: '1 1 130px', minWidth: 0 }} />
        <input placeholder="Note (optional)" aria-label="Note" value={note} onChange={e => setNote(e.target.value)} style={{ flex: '2 1 140px', minWidth: 0 }} />
        <button type="button" className="btn" onClick={save} style={{ padding: '8px 14px', fontWeight: 800 }}>Log</button>
      </div>}
      {msg && <p role="status" style={{ fontSize: 12.5, color: msg === 'Saved' ? 'var(--green)' : 'var(--red)' }}>{msg}</p>}

      {list.length > 0 && (
        <div>
          <div className="eyebrow" style={{ fontSize: 11, marginBottom: 4 }}>History</div>
          {list.map(r => {
            const mineToDelete = coach || r.logged_by === me
            return (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
                <span className="muted" style={{ width: 96, flexShrink: 0 }}>{fmtDate(r.tested_on)}</span>
                <strong style={{ width: 80, flexShrink: 0 }}>{formatValue(r.value, test.unit)}</strong>
                <span className="muted" style={{ flex: 1, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {r.note}{r.logged_by && r.logged_by !== clientId ? `${r.note ? ' · ' : ''}by coach` : ''}
                </span>
                {mineToDelete && <button type="button" style={iconBtn} aria-label="Delete result" onClick={() => del(r)}><Trash2 size={13} /></button>}
              </div>
            )
          })}
        </div>
      )}

      {coach && (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onEdit} style={{ fontSize: 12.5, padding: '5px 10px', display: 'flex', alignItems: 'center', gap: 5 }}><Pencil size={13} /> Edit test</button>
          <button type="button" className="btn-ghost" onClick={deleteTest} style={{ fontSize: 12.5, padding: '5px 10px', display: 'flex', alignItems: 'center', gap: 5, color: 'var(--red)' }}><Trash2 size={13} /> Delete test</button>
        </div>
      )}
    </div>
  )
}

function TestEditor({ test, groupId, position = 0, onDone }) {
  const [f, setF] = useState({
    name: test?.name || '', unit: test?.unit || 'reps', better: test?.better || 'higher',
    description: test?.description || '', video_url: test?.video_url || '', max_lift: test?.max_lift || '',
  })
  const [msg, setMsg] = useState('')
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  async function save() {
    if (!f.name.trim()) return setMsg('Give the test a name.')
    const row = { name: f.name.trim(), unit: f.unit, better: f.better, description: f.description.trim(), video_url: f.video_url.trim(),
      max_lift: f.unit === 'lb' && f.max_lift.trim() ? f.max_lift.trim() : null }
    const { error } = test
      ? await supabase.from('metric_tests').update(row).eq('id', test.id)
      : await supabase.from('metric_tests').insert({ ...row, group_id: groupId, position })
    if (error) return setMsg(error.message)
    onDone()
  }
  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, background: 'rgb(var(--wash-rgb) / .03)', borderTop: '1px solid var(--line)' }}>
      <input placeholder="Test name (e.g. 2k Row)" aria-label="Test name" value={f.name} onChange={e => set('name', e.target.value)} />
      <div style={{ display: 'flex', gap: 6 }}>
        <select aria-label="Unit" value={f.unit} onChange={e => set('unit', e.target.value)} style={{ flex: 1 }}>
          {UNITS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Which way is better" value={f.better} onChange={e => set('better', e.target.value)} style={{ flex: 1 }}>
          <option value="higher">Higher is better</option>
          <option value="lower">Lower is better</option>
        </select>
      </div>
      {f.unit === 'lb' && (
        <input placeholder="Feeds the % max for (e.g. Back Squat) — optional" aria-label="Max lift name" value={f.max_lift} onChange={e => set('max_lift', e.target.value)} />
      )}
      <textarea rows={2} placeholder="How to run the test (shown to the client)" aria-label="Description" value={f.description} onChange={e => set('description', e.target.value)} />
      <input placeholder="Demo video link (optional)" aria-label="Video link" value={f.video_url} onChange={e => set('video_url', e.target.value)} />
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn" onClick={save} style={{ fontWeight: 800 }}>{test ? 'Save test' : 'Add test'}</button>
        <button type="button" className="btn-ghost" onClick={onDone}>Cancel</button>
      </div>
      {msg && <p style={{ fontSize: 12.5, color: 'var(--red)' }}>{msg}</p>}
    </div>
  )
}
