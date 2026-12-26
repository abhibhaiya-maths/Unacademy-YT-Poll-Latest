import { fadeRef } from './scrollFade'
import { useState } from 'react'
import type { HofView } from './HallOfFame'

/** "Class 9" / "Class 9th" → big 9th; "JEE 2027" → big JEE with 2027 under it; anything else: the name itself. */
function TileName({ label }: { label: string }) {
  const m = /^class\s*(\d{1,2})\s*(st|nd|rd|th)?$/i.exec(label.trim())
  if (m) {
    const n = +m[1]
    const suf = m[2]?.toLowerCase() || (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
    return <span className="n">{n}<sup>{suf}</sup></span>
  }
  const parts = label.trim().split(/\s+/)
  if (parts.length > 1 && parts[0].length <= 6) return <span className="n">{parts[0]}<span className="y">{parts.slice(1).join(' ')}</span></span>
  return <span className="n long">{label}</span>
}

export default function ClassPicker({ v, onCancel, onDone }: { v?: HofView; onCancel?: () => void; onDone: () => void }) {
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(false)
  const [adding, setAdding] = useState(false)
  const groups = v?.groups ?? []
  const last = v?.lastGroup && !v.activeGroup ? groups.find((g) => g.id === v.lastGroup) : null
  const choose = async (id: string) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (await window.api.hofSelectGroup(id)) onDone()
      else setError('Finish Or Reset The Current Poll Before Changing Class.')
    } catch { setError('Could Not Select The Class. Please Try Again.') }
    finally { setBusy(false) }
  }
  const hide = async (id: string) => {
    if (busy) return
    setBusy(true); setError('')
    try { if (!(await window.api.hofHideGroup(id))) setError('The Class In Use Cannot Be Removed.') } finally { setBusy(false) }
  }
  const add = async () => {
    if (busy || !label.trim()) return
    setBusy(true); setError('')
    try {
      const id = await window.api.hofAddGroup(label.trim())
      if (!id) { setError('Use Up To 20 Letters, Numbers, Spaces Or Hyphens.'); return }
      setLabel('')
      setAdding(false)
      if (await window.api.hofSelectGroup(id)) onDone()
      else setError('Class Added. Finish The Current Poll Before Switching.')
    } catch { setError('Could Not Add The Class. Please Try Again.') }
    finally { setBusy(false) }
  }
  return <section className="class-picker" aria-label="Choose class">
    <div className="cp-head">
      <h1>Which Class Today?</h1>
      {groups.length > 1 && <button type="button" className="linkbtn" onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit'}</button>}
    </div>

    <div className="class-tiles" ref={fadeRef}>
      {groups.map((g, i) => (
        <div key={g.id} className="cp-tilewrap">
          <button type="button" className={'class-tile c' + (i % 8) + (v?.activeGroup === g.id ? ' current' : '') + (last?.id === g.id ? ' last' : '')} disabled={busy || edit} onClick={() => void choose(g.id)} aria-label={g.label}>
            {(last?.id === g.id || v?.activeGroup === g.id) && <span className="tick" aria-hidden>✓</span>}
            <TileName label={g.label} />
            {(v?.activeGroup === g.id || last?.id === g.id) && <span className="m">{v?.activeGroup === g.id ? 'Current' : 'Last Used'}</span>}
          </button>
          {edit && v?.activeGroup !== g.id && <button type="button" className="cp-x" aria-label={'Remove ' + g.label} title="Remove From This List (Saved Results Are Kept)" onClick={() => void hide(g.id)}>✕</button>}
        </div>
      ))}
      {!edit && (adding ? (
        <form className="cp-addform" onSubmit={e => { e.preventDefault(); void add() }}>
          <input autoFocus value={label} maxLength={20} placeholder="e.g. Dropper Batch" onChange={e => setLabel(e.target.value)} disabled={busy} />
          <button className="btn primary" type="submit" disabled={busy || !label.trim()}>Add</button>
          <button className="btn" type="button" onClick={() => { setAdding(false); setLabel(''); setError('') }}>✕</button>
        </form>
      ) : (
        <button type="button" className="class-tile cp-new" disabled={busy} onClick={() => setAdding(true)}>
          <span className="pl" aria-hidden>+</span><span>Add Class</span>
        </button>
      ))}
    </div>
    {edit && <p className="cp-note">Removing Only Hides It Here. Its Hall Of Fame Is Kept.</p>}
    {error && <p role="alert" className="class-error">{error}</p>}
    {last && !edit && (
      <button type="button" className="cp-continue" disabled={busy} onClick={() => void choose(last.id)}>
        Continue With {last.label} →
      </button>
    )}
    {onCancel && <button className="btn" disabled={busy} onClick={onCancel}>Cancel</button>}
  </section>
}
