import { useEffect, useRef, useState, type DragEvent } from 'react'

const SMALL = 1.5 * 1024 * 1024
const PART_MAX = 19 * 1024 * 1024
const mb = (b: number) => {
  if (!b || b <= 0) return '0 KB'
  if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB'
  const m = b / (1024 * 1024)
  return (m < 10 ? m.toFixed(1) : Math.round(m).toString()) + ' MB'
}
const ERR: Record<string, string> = {
  too_big: 'Too Big (Max 700 MB). Split It Into Two PDFs.',
  password: 'This PDF Has A Password. Remove It And Add Again.',
  bad_pdf: 'This File Is Not A Readable PDF.',
  unreadable: 'Could Not Read This File. Is It Still There?',
  crashed: 'Could Not Compress This PDF. Try Splitting It.',
  engine: 'Compressor Did Not Start. Send It As It Is, Or Restart The App.',
  failed: 'Could Not Compress This PDF.',
  no_channel: 'No Telegram Channel Is Set For You Yet. Ask Your Admin.',
  bot_cannot_post: 'The Bot Cannot Post There Yet. Make It An Admin Of Your Channel / Group.',
  chat_not_found: 'Telegram Channel Not Found. Ask Your Admin To Check The Link.',
  doc_daily_limit: 'Daily PDF Limit Reached (80 Files / 800 MB). Try Again Tomorrow.',
  not_active: 'Your Account Is Not Active.',
  bot_not_configured: 'Telegram Is Not Set Up On The Server Yet. Ask Your Admin.',
  not_setup: 'Telegram Is Not Set Up On The Server Yet. Ask Your Admin.',
  bad_picture: 'The Server Needs The v1.23 Update. Ask Your Admin.',
  bad_pdf_server: 'Telegram Did Not Accept This PDF.',
  telegram_busy: 'Telegram Is Busy. Tap Send Again In A Minute.',
  telegram_failed: 'Telegram Did Not Accept The File. Tap Send To Try Again.',
  slow_upload: 'Internet Too Slow. Tap Send Again: It Continues Where It Stopped.',
  offline: 'No Internet. Tap Send Again When Connected.',
  not_signed_in: 'Please Sign In Again.'
}
const errText = (c?: string) => ERR[c ?? ''] ?? 'Something Went Wrong. Please Try Again.'
const STAGE: Record<string, string> = { starting: 'Starting…', reading: 'Reading File…', cleaning: 'Cleaning Up…', opening: 'Opening Pages…', joining: 'Joining Into One File…' }
const selectable = (i: NoteItem) => i.state === 'added' || (i.state === 'error' && !['too_big', 'password', 'bad_pdf'].includes(i.err ?? ''))
const secs = (s: number) => (s < 60 ? `~${Math.max(1, Math.round(s))}s Left` : `~${Math.round(s / 60)} Min Left`)

/**
 * Class Notes / Giveaway: add PDFs (drag-drop or picker); each shows its size so the teacher ticks only
 * the files worth compressing; "Compress Selected"; then Send (unticked files that fit go as they are).
 */
export default function NotesTab({ tab, canSend }: { tab: NotesTab; canSend: boolean }) {
  const [st, setSt] = useState<NotesState | null>(null)
  const [title, setTitle] = useState('')
  const [over, setOver] = useState(false)
  const [sel, setSel] = useState<string[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const depth = useRef(0)
  const speed = useRef(new Map<string, { t: number; d: number }>())
  useEffect(() => {
    void window.api.notesGet().then((s) => s && setSt(s))
    void window.api.notesWarm() // the compressor starts now, so Compress begins at once
    return window.api.onNotes(setSt)
  }, [])
  useEffect(() => { setMsg(null) }, [tab])

  const items: NoteItem[] = (st?.items ?? []).filter((i: NoteItem) => i.tab === tab)
  // keep only ticks on files that can still be compressed
  const picked = sel.filter((id) => items.some((i) => i.id === id && selectable(i)))
  const choosable = items.filter(selectable)
  const allOn = choosable.length > 0 && choosable.every((i) => picked.includes(i.id))
  const toggle = (id: string) => setSel(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])
  const toggleAll = () => setSel(allOn ? [] : choosable.map((i) => i.id))

  const sending = !!st?.sending.includes(tab)
  const working = items.filter((i) => i.state === 'queued' || i.state === 'compressing')
  const sendable = items.filter((i) => i.state === 'ready' || (i.state === 'added' && i.size <= PART_MAX))
  const mustFirst = items.filter((i) => i.state === 'added' && i.size > PART_MAX)
  const sent = items.filter((i) => i.state === 'sent')
  const inFlight = sending || items.some((i) => i.state === 'sending')
  const gift = tab === 'gift'
  const what = gift ? 'Giveaway' : 'Class Notes'
  const pct = (() => {
    const t = working.reduce((a, i) => a + (i.total || 0), 0)
    return t ? Math.round((working.reduce((a, i) => a + i.done, 0) / t) * 100) : 0
  })()

  const added = (r: { added: number; skipped: number }) => {
    if (r.skipped) setMsg({ ok: false, text: r.added ? `${r.added} Added · ${r.skipped} Skipped (Not A PDF Or Already In The List)` : 'Only PDF Files Can Be Added.' })
    else setMsg(null)
  }
  const pick = async () => added(await window.api.notesPick(tab))
  const onDrop = async (e: DragEvent) => {
    e.preventDefault(); depth.current = 0; setOver(false)
    const paths = (Array.from(e.dataTransfer.files) as File[]).map((f: File) => window.api.filePath(f)).filter(Boolean)
    if (!paths.length) return setMsg({ ok: false, text: 'Only PDF Files Can Be Added.' })
    added(await window.api.notesAdd(tab, paths))
  }
  const drag = {
    onDragEnter: (e: DragEvent) => { e.preventDefault(); depth.current++; setOver(true) },
    onDragOver: (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) },
    onDrop: (e: DragEvent) => void onDrop(e)
  }
  const compress = async () => {
    setMsg(null)
    const ids = picked
    setSel([])
    await window.api.notesCompress(tab, ids)
  }
  const send = async () => {
    setMsg(null)
    const r = await window.api.notesSend(tab, title)
    if (r.ok) setMsg({ ok: true, text: `✓ ${what} Sent To Telegram` })
    else if (r.error !== 'busy') setMsg({ ok: false, text: errText(r.error) })
  }

  const eta = (i: NoteItem) => {
    if (i.state !== 'compressing' || i.stage !== 'pages' || !i.total) { speed.current.delete(i.id); return '' }
    const now = Date.now()
    const s = speed.current.get(i.id)
    if (!s) { speed.current.set(i.id, { t: now, d: i.done }); return '' }
    const did = i.done - s.d
    if (did < 2) return ''
    return ' · ' + secs(((now - s.t) / 1000 / did) * (i.total - i.done))
  }

  const row = (i: NoteItem) => {
    const can = selectable(i)
    const on = picked.includes(i.id)
    const hint = i.size <= SMALL ? 'small' : i.size > PART_MAX ? 'must' : 'medium'
    const p = i.state === 'compressing' && i.total ? Math.round((i.done / i.total) * 100) : 0
    const meta =
      i.state === 'added' ? (hint === 'small' ? 'Small File · No Need To Compress' : hint === 'must' ? 'Over 19 MB · Tick To Compress Before Sending' : 'Tick To Compress · Or Send As It Is')
      : i.state === 'queued' ? (i.stage === 'smaller' ? 'Making It One File…' : 'Waiting…')
      : i.state === 'compressing' ? (i.stage === 'pages' && i.total ? `Compressing · Page ${i.done}/${i.total}${eta(i)}` : STAGE[i.stage ?? 'starting'] ?? 'Starting…')
      : i.state === 'ready' ? (i.err ? errText(i.err) : i.choice === 'original' ? 'Ready · Sends As It Is' : `Compressed → ${mb(i.out)} ✓${i.nParts > 1 ? ` · ${i.nParts} Parts` : ''}`)
      : i.state === 'sending' ? `Sending${i.nParts > 1 ? ` · Part ${Math.min(i.sentParts + 1, i.nParts)} Of ${i.nParts}` : ''}…`
      : i.state === 'sent' ? '✓ Sent To Telegram'
      : errText(i.err)
    return (
      <li key={i.id} className={'nrow s-' + i.state + (i.err ? ' has-err' : '') + (on ? ' picked' : '')}>
        {can ? (
          <button className={'ncheck' + (on ? ' on' : '')} role="checkbox" aria-checked={on} aria-label={'Compress ' + i.name} onClick={() => toggle(i.id)}>{on ? '✓' : ''}</button>
        ) : (
          <span className={'nstat s-' + i.state} aria-hidden>{i.state === 'compressing' ? `${p}%` : i.state === 'queued' ? '…' : i.state === 'sending' ? '↑' : i.state === 'error' ? '!' : '✓'}</span>
        )}
        <div className="ntext" onClick={can ? () => toggle(i.id) : undefined}>
          <div className="nline"><b title={i.name}>{i.name}</b><span className={'nsize ' + hint}>{mb(i.size)}</span></div>
          <small>{meta}</small>
          {(i.state === 'compressing' || i.state === 'sending' || i.state === 'queued') && (
            <i className={'nbar' + (i.state !== 'compressing' || !i.total ? ' run' : '')}><i style={{ width: (i.state === 'compressing' && i.total ? p : 100) + '%' }} /></i>
          )}
        </div>
        {i.state !== 'sending' && <button className="nx" aria-label={'Remove ' + i.name} title="Remove" onClick={() => void window.api.notesRemove(i.id)}>✕</button>}
      </li>
    )
  }

  const sendState = inFlight ? 'sending' : !sendable.length && sent.length && !working.length && !mustFirst.length ? 'sent' : 'idle'
  const sendLabel = inFlight ? `Sending ${what}…` : sendState === 'sent' ? 'Sent To Telegram' : `Send ${what}${sendable.length > 1 ? ` · ${sendable.length} PDFs` : ''}`

  return (
    <div className={'notes ' + (gift ? 'gift' : 'cls') + (over ? ' over' : '')} {...drag}>
      {!items.length ? (
        <button className="ndrop" onClick={() => void pick()}>
          <span className="ndrop-ic" aria-hidden>⇪</span>
          <b>Drop {what} PDFs Here</b>
          <small>Or Tap To Choose · Many Files At Once</small>
          <span className="ndrop-btn">＋ Choose PDFs</span>
        </button>
      ) : (
        <>
          <label className="ntitle">
            <span>Title <em>(Optional)</em></span>
            <input value={title} maxLength={120} onChange={(e: { target: { value: string } }) => setTitle(e.target.value)} placeholder={gift ? 'e.g. Limits Question Bank' : 'e.g. Limits Lecture 4'} />
          </label>
          <div className="nbox">
            <ul className="nlist">{items.map(row)}</ul>
            <button className="nadd" onClick={() => void pick()} disabled={inFlight}>＋ Add More PDFs <small>Or Drop Them Here</small></button>
            <div className="nbar2">
              <button className={'nall' + (allOn ? ' on' : '')} role="checkbox" aria-checked={allOn} disabled={!choosable.length || !!working.length} onClick={toggleAll}>
                <span className="ncheck sm" aria-hidden>{allOn ? '✓' : ''}</span>Select All
              </button>
              <button className={'ncompress' + (working.length ? ' busy' : '')} disabled={!picked.length || !!working.length || inFlight} onClick={() => void compress()}>
                {working.length ? <><i className="tgspin" /><span>Compressing… {pct}%</span></> : <span>🗜️ Compress{picked.length ? ` ${picked.length}` : ''} {picked.length === 1 ? 'File' : 'Selected'}</span>}
              </button>
            </div>
          </div>
        </>
      )}
      {items.length > 0 && (
        <>
          <button className={'tgsendbtn nsend s-' + sendState} disabled={!canSend || !sendable.length || inFlight || !!working.length} onClick={() => void send()} aria-live="polite">
            {inFlight ? <i className="tgspin" /> : sendState === 'sent' ? <span className="tgtick" aria-hidden>✓</span> : <span aria-hidden>📤</span>}
            <span>{sendLabel}</span>
            {inFlight && <i className="tgprog" />}
          </button>
          {msg ? <p role="status" className={'tgmsg ' + (msg.ok ? 'ok' : 'bad')}>{msg.text}</p>
            : working.length ? <small className="tgnote">Compressing On This Computer · You Can Keep Teaching</small>
            : !canSend ? <small className="tgnote warn">Telegram Is Not Ready For You Yet (See Above).</small>
            : mustFirst.length ? <small className="tgnote warn">{mustFirst.length === 1 ? '1 File Is' : `${mustFirst.length} Files Are`} Over 19 MB: Tick And Compress {mustFirst.length === 1 ? 'It' : 'Them'} First.</small>
            : picked.length ? <small className="tgnote warn">Ticked Files: Tap Compress First · Or Send Sends Them As They Are.</small>
            : sendState === 'sent' ? <small className="tgnote ok">✓ Delivered · <button className="nclear" onClick={() => void window.api.notesClearSent(tab)}>Clear The List</button></small>
            : sendable.length ? <small className="tgnote">Tick Big Files To Compress Them · Small Ones Go As They Are.</small>
            : null}
        </>
      )}
      {over && <div className="nover" aria-hidden><b>Drop To Add</b></div>}
    </div>
  )
}
