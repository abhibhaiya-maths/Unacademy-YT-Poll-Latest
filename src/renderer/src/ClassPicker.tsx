import { useState } from 'react'
import type { HofView } from './HallOfFame'

export default function ClassPicker({ v, onCancel, onDone }: { v?: HofView; onCancel?: () => void; onDone: () => void }) {
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const choose = async (id: string) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (await window.api.hofSelectGroup(id)) onDone()
      else setError('Cannot change class during an unfinished poll. Reveal or reset it first.')
    } catch { setError('Could not select the class. Please try again.') }
    finally { setBusy(false) }
  }
  const add = async () => {
    if (busy || !label.trim()) return
    setBusy(true); setError('')
    try {
      const id = await window.api.hofAddGroup(label.trim())
      if (!id) { setError('Use a short name (up to 20 letters, digits, spaces or hyphens). Legacy is reserved.'); return }
      setLabel('')
      if (await window.api.hofSelectGroup(id)) onDone()
      else setError('Class added. Finish the current poll before switching.')
    } catch { setError('Could not add the class. Please try again.') }
    finally { setBusy(false) }
  }
  return <section className="class-picker" aria-label="Choose class">
    <h1>Select Your Class</h1>
    <p>Choose the audience for this session. Poll results and Hall of Fame will stay separate for each class.</p>
    <div className="class-tiles">
      {(v?.groups ?? []).map(g => <button type="button" key={g.id} className={'class-tile' + (v?.activeGroup === g.id ? ' current' : '')} disabled={busy} onClick={() => void choose(g.id)}><strong>{g.label}</strong><span>{v?.activeGroup === g.id ? 'Current class' : 'Select class →'}</span></button>)}
    </div>
    <form className="class-add" onSubmit={e => { e.preventDefault(); void add() }}>
      <label htmlFor="class-name">Add Custom Class / Batch</label>
      <div><input id="class-name" value={label} maxLength={20} placeholder="e.g. JEE Foundation" onChange={e => setLabel(e.target.value)} disabled={busy}/><button className="btn" type="submit" disabled={busy || !label.trim()}>Add</button></div>
    </form>
    {error && <p role="alert" className="class-error">{error}</p>}
    {onCancel && <button className="btn" disabled={busy} onClick={onCancel}>Cancel</button>}
  </section>
}
