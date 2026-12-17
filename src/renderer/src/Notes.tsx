import { useEffect, useRef, useState, type DragEvent } from 'react'

const mb = (b: number) => {
  if (!b || b <= 0) return '0 MB'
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

/** Class Notes / Giveaway: add PDFs (drag-drop or picker), Compress, then Send to the teacher's Telegram. */
export default function NotesTab({ tab, canSend }: { tab: NotesTab; canSend: boolean }) {
  const [st, setSt] = useState<NotesState | null>(null)
  const [title, setTitle] = useState('')
  const [over, setOver] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const depth = useRef(0)
  useEffect(() => {
    void window.api.notesGet().then((s) => s && setSt(s))
    return window.api.onNotes(setSt)
  }, [])
  useEffect(() => { setMsg(null) }, [tab])

  const items: NoteItem[] = (st?.items ?? []).filter((i: NoteItem) => i.tab === tab)
  const sending = !!st?.sending.includes(tab)
  const working = items.filter((i) => i.state === 'queued' || i.state === 'compressing')
  const toCompress = items.filter((i) => i.state === 'added' || (i.state === 'error' && !['too_big', 'password', 'bad_pdf'].includes(i.err ?? '')))
  const ready = items.filter((i) => i.state === 'ready')
  const sent = items.filter((i) => i.state === 'sent')
  const gift = tab === 'gift'
  const what = gift ? 'Giveaway' : 'Class Notes'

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
  const compress = async () => { setMsg(null); await window.api.notesCompress(tab) }
  const send = async () => {
    setMsg(null)
    const r = await window.api.notesSend(tab, title)
    if (r.ok) setMsg({ ok: true, text: `✓ ${what} Sent To Telegram` })
    else if (r.error !== 'busy') setMsg({ ok: false, text: errText(r.error) })
  }

  const row = (i: NoteItem) => {
    const pct = i.state === 'compressing' ? (i.total ? Math.round((i.done / i.total) * 100) : 3) : 0
    const meta =
      i.state === 'added' ? `${mb(i.size)} · Not Compressed Yet`
      : i.state === 'queued' ? `${mb(i.size)} · Waiting…`
      : i.state === 'compressing' ? (i.total ? `Compressing · ${i.done}/${i.total} Pages` : 'Opening…')
      : i.state === 'ready' ? (i.err ? errText(i.err) : i.choice === 'original' && i.out === i.size && i.size < 2 * 1024 * 1024 ? `${mb(i.size)} · Already Small ✓` : `${mb(i.size)} → ${mb(i.out)} ✓${i.nParts > 1 ? ` · ${i.nParts} Parts` : ''}`)
      : i.state === 'sending' ? `Sending${i.nParts > 1 ? ` · Part ${Math.min(i.sentParts + 1, i.nParts)} Of ${i.nParts}` : ''}…`
      : i.state === 'sent' ? '✓ Sent To Telegram'
      : errText(i.err)
    return (
      <li key={i.id} className={'nrow s-' + i.state + (i.err ? ' has-err' : '')}>
        <span className="nicon" aria-hidden>{i.state === 'sent' ? '✓' : 'PDF'}</span>
        <div className="ntext">
          <b title={i.name}>{i.name}</b>
          <small>{meta}</small>
          {(i.state === 'compressing' || i.state === 'sending' || i.state === 'queued') && (
            <i className={'nbar' + (i.state !== 'compressing' ? ' run' : '')}><i style={{ width: (i.state === 'compressing' ? pct : 100) + '%' }} /></i>
          )}
        </div>
        <button className="nx" aria-label={'Remove ' + i.name} title="Remove" disabled={i.state === 'sending'} onClick={() => void window.api.notesRemove(i.id)}>✕</button>
      </li>
    )
  }

  const compressLabel = working.length ? `Compressing ${working.length} ${working.length === 1 ? 'PDF' : 'PDFs'}…`
    : toCompress.length ? `🗜️ Compress ${toCompress.length} ${toCompress.length === 1 ? 'PDF' : 'PDFs'}`
    : ready.length ? '✓ All Compressed' : 'Compress'
  const inFlight = sending || items.some((i) => i.state === 'sending')
  const sendState = inFlight ? 'sending' : !ready.length && sent.length && !toCompress.length && !working.length ? 'sent' : 'idle'
  const sendLabel = inFlight ? `Sending ${what}…` : sendState === 'sent' ? `Sent To Telegram` : `Send ${what}${ready.length > 1 ? ` · ${ready.length} PDFs` : ''}`

  return (
    <div className={'notes ' + (gift ? 'gift' : 'cls') + (over ? ' over' : '')} {...drag}>
      {!items.length ? (
        <button className="ndrop" onClick={() => void pick()}>
          <span className="ndrop-ic" aria-hidden>⇪</span>
          <b>Drop {gift ? 'Giveaway' : 'Class Notes'} PDFs Here</b>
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
            <button className="nadd" onClick={() => void pick()} disabled={sending}>＋ Add More PDFs <small>Or Drop Them Here</small></button>
            <button className={'ncompress' + (working.length ? ' busy' : '') + (!toCompress.length && !working.length && ready.length ? ' done' : '')} disabled={!toCompress.length || !!working.length || sending} onClick={() => void compress()}>
              {working.length ? <i className="tgspin" /> : null}<span>{compressLabel}</span>
            </button>
          </div>
        </>
      )}
      {items.length > 0 && (
        <>
          <button className={'tgsendbtn nsend s-' + sendState} disabled={!canSend || !ready.length || inFlight || !!working.length} onClick={() => void send()} aria-live="polite">
            {inFlight ? <i className="tgspin" /> : sendState === 'sent' ? <span className="tgtick" aria-hidden>✓</span> : <span aria-hidden>📤</span>}
            <span>{sendLabel}</span>
            {inFlight && <i className="tgprog" />}
          </button>
          {msg ? <p role="status" className={'tgmsg ' + (msg.ok ? 'ok' : 'bad')}>{msg.text}</p>
            : working.length ? <small className="tgnote">Compressing On This Computer · You Can Keep Teaching</small>
            : toCompress.length ? <small className="tgnote warn">Step 1: Compress · Step 2: Send</small>
            : !canSend ? <small className="tgnote warn">Telegram Is Not Ready For You Yet (See Above).</small>
            : sendState === 'sent' ? <small className="tgnote ok">✓ Delivered · <button className="nclear" onClick={() => void window.api.notesClearSent(tab)}>Clear The List</button></small>
            : ready.length ? <small className="tgnote">Each File Arrives As A PDF With The Date{tab === 'gift' ? ' And 🎁 Free Giveaway' : ''} Caption.</small>
            : null}
        </>
      )}
      {over && <div className="nover" aria-hidden><b>Drop To Add</b></div>}
    </div>
  )
}
