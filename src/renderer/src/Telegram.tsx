import { useEffect, useState } from 'react'
import { drawReportCard } from './reportCard'
import NotesTab from './Notes'

const ERR: Record<string, string> = {
  no_channel: 'No Telegram Channel Is Set For You Yet. Ask Your Admin To Add It.',
  bot_cannot_post: 'The Bot Cannot Post There Yet. Make It An Admin Of Your Channel / Group.',
  chat_not_found: 'Telegram Channel Not Found. Ask Your Admin To Check The Link.',
  too_soon: 'Just Sent. Please Wait A Moment Before Sending Again.',
  daily_limit: 'Daily Limit Reached (30 Cards). Try Again Tomorrow.',
  not_active: 'Your Account Is Not Active.',
  bot_not_configured: 'Telegram Is Not Set Up On The Server Yet. Ask Your Admin.',
  not_setup: 'Telegram Is Not Set Up On The Server Yet. Ask Your Admin.',
  telegram_busy: 'Telegram Is Busy. Try Again In A Minute.',
  bad_picture: 'Could Not Make The Card. Please Try Again.',
  not_signed_in: 'Please Sign In Again.',
  no_polls: 'Reveal At Least One Poll First.',
  offline: 'No Internet. Check The Connection And Try Again.'
}
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'Just Now' : m === 1 ? '1 Min Ago' : `${m} Min Ago`
}

/** One button: the Daily Leaderboard card goes to the channel / group your admin saved for you. */
export default function TelegramPanel({ onClose }: { onClose: () => void }) {
  const [t, setT] = useState<TgState | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [justSent, setJustSent] = useState(false)
  const [tab, setTabRaw] = useState<'board' | NotesTab>(() => { try { const v = sessionStorage.getItem('pv.tgTab'); return v === 'notes' || v === 'gift' ? v : 'board' } catch { return 'board' } })
  const setTab = (v: 'board' | NotesTab) => { try { sessionStorage.setItem('pv.tgTab', v) } catch { /* ignore */ } setTabRaw(v) }
  const load = async () => {
    const s = await window.api.tgGet()
    setT(s)
    const d = s && s.polls ? await window.api.tgData() : null
    setPreview(d ? await drawReportCard(d) : null)
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && (big ? setBig(false) : onClose())
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [onClose, big])
  const send = async () => {
    if (busy) return
    setBusy(true); setMsg(null)
    try {
      const d = await window.api.tgData()
      if (!d) { setMsg({ ok: false, text: ERR.no_polls }); return }
      const png = await drawReportCard(d)
      setPreview(png)
      const r = await window.api.tgSend(png)
      if (r.ok) { setMsg(null); setJustSent(true); setTimeout(() => setJustSent(false), 1600) }
      else setMsg({ ok: false, text: (r.error === 'too_soon' && r.wait ? `Just Sent. Try Again In ${r.wait}s.` : ERR[r.error ?? ''] ?? 'Could Not Send. Please Try Again.') })
      const s = await window.api.tgGet()
      setT(s)
    } catch {
      setMsg({ ok: false, text: 'Could Not Send. Please Try Again.' })
    } finally {
      setBusy(false)
    }
  }
  const ready = t?.state === 'ready' || (t?.state === 'offline' && !!t.title)
  const where = t?.title || t?.link
  return (
    <div className="tgshade">
      <section className="tgpanel" role="dialog" aria-label="Telegram" onClick={(e) => e.stopPropagation()}>
        <header className="tghead">
          <span className="tglogo" aria-hidden>
            <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M21.9 4.6 18.7 19.7c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13.4 1.4 11.9c-1-.3-1-1 .2-1.5l18.9-7.3c.9-.3 1.6.2 1.4 1.5z" /></svg>
          </span>
          <div><strong>Telegram</strong><small>Leaderboard · Class Notes · Giveaway</small></div>
          <button className="wbtn" onClick={() => { try { sessionStorage.removeItem('pv.tgTab') } catch { /* ignore */ } onClose() }} aria-label="Close">✕</button>
        </header>
        <div className="tgbody">
          {!t ? <div className="tgwhere"><i className="tgspin" /> Checking…</div> : ready ? (
            <div className={'tgwhere' + (t.ok ? ' ok' : ' warn')}>
              <span className="tgdot" />
              <div><b>{where}</b><small>{t.link && t.title ? t.link : t.ok ? 'Ready To Send' : 'Bot Not Yet Admin There'}</small></div>
            </div>
          ) : (
            <div className="tgwhere none">
              <span className="tgdot" />
              <div><b>{t.state === 'not_setup' ? 'Telegram Not Set Up Yet' : t.state === 'offline' ? 'No Internet' : 'No Channel Set For You'}</b><small>{t.state === 'offline' ? 'Connect To The Internet And Try Again.' : 'Ask Your Admin To Add Your Telegram Channel / Group.'}</small></div>
            </div>
          )}
          <div className="tgtabs" role="tablist">
            <button role="tab" aria-selected={tab === 'board'} className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')}>🏆<span>Leaderboard</span></button>
            <button role="tab" aria-selected={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>📘<span>Class Notes</span></button>
            <button role="tab" aria-selected={tab === 'gift'} className={'gift' + (tab === 'gift' ? ' on' : '')} onClick={() => setTab('gift')}>🎁<span>Giveaway</span></button>
          </div>
          {tab !== 'board' ? <NotesTab tab={tab} canSend={ready && !!t?.ok} /> : <>
          {preview ? (
            <button className="tgpreview" title="Tap To Enlarge" onClick={() => setBig(true)}><img src={preview} alt="Daily leaderboard card" /></button>
          ) : (
            <div className="tgempty">{t?.polls ? 'Preparing Card…' : 'Reveal At Least One Poll To Make Today’s Card.'}</div>
          )}
          {(() => {
            const sent = !!t?.sentAt && !busy
            const fresh = sent && (t?.polls ?? 0) === (t?.sentPolls ?? 0)
            const state = busy ? 'sending' : fresh ? 'sent' : 'idle'
            const label = busy ? 'Sending To Telegram…' : fresh ? 'Sent To Telegram' : sent ? 'Send Updated Card' : 'Send To Telegram'
            return (
              <>
                <button className={'tgsendbtn s-' + state + (justSent ? ' pop' : '')} disabled={!ready || !t?.polls || busy} onClick={send} aria-live="polite">
                  {state === 'sending' ? <i className="tgspin" /> : state === 'sent' ? <span className="tgtick" aria-hidden>✓</span> : <span aria-hidden>📤</span>}
                  <span>{label}</span>
                  {state === 'sending' && <i className="tgprog" />}
                </button>
                {msg ? <p role="status" className={'tgmsg ' + (msg.ok ? 'ok' : 'bad')}>{msg.text}</p>
                  : fresh ? <small className="tgnote ok">✓ Delivered {ago(t!.sentAt)} · Tap Again To Re-Send</small>
                  : sent ? <small className="tgnote warn">Sent {ago(t!.sentAt)} · {(t!.polls - t!.sentPolls)} New {t!.polls - t!.sentPolls === 1 ? 'Poll' : 'Polls'} Since Then</small>
                  : busy ? <small className="tgnote">Uploading The Card… Usually 3–5 Seconds</small>
                  : <small className="tgnote">Arrives In About 3–5 Seconds.</small>}
              </>
            )
          })()}
          </>}
        </div>
      </section>
      {big && preview && <button className="tgbig" onClick={(e) => { e.stopPropagation(); setBig(false) }} aria-label="Close preview"><img src={preview} alt="" /></button>}
    </div>
  )
}
