import { useEffect, useState } from 'react'
import logo from './logo.png'
import { drawReportCard } from './reportCard'

/** Draws this class's card and sends it. 'auto' is skipped by the app if it is off or was already sent. */
export async function sendReport(kind: 'manual' | 'auto'): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const d = await window.api.tgData()
  if (!d) return { ok: false, error: 'Choose A Class First.' }
  if (!d.polls) return { ok: false, error: 'Reveal At Least One Poll First.' }
  const png = await drawReportCard(d, logo)
  return window.api.tgSend(png, kind)
}

/** Sends the card on its own when the class ends (close app / change class / sign out), if switched on. Never waits more than 10 s. */
export async function autoReport(): Promise<void> {
  try {
    const t = await window.api.tgGet()
    if (!t?.ready || !t.auto || t.sent || !t.polls) return
    await Promise.race([sendReport('auto'), new Promise((r) => setTimeout(r, 10000))])
  } catch {
    /* never block closing */
  }
}

export default function TelegramPanel({ onClose }: { onClose: () => void }) {
  const [t, setT] = useState<TgState | null>(null)
  const [token, setToken] = useState('')
  const [link, setLink] = useState('')
  const [chats, setChats] = useState<{ id: string; title: string; type: string }[] | null>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const load = () => window.api.tgGet().then(setT)
  useEffect(() => { void load() }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [onClose])
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setMsg(null)
    try { await fn() } catch { setMsg({ ok: false, text: 'Something Went Wrong. Please Try Again.' }) }
    setBusy('')
    void load()
  }
  const saveToken = () => run('token', async () => {
    const r = await window.api.tgToken(token)
    if (r.ok) { setToken(''); setMsg({ ok: true, text: `Bot @${r.bot} Connected.` }) } else setMsg({ ok: false, text: r.error ?? 'Could Not Connect The Bot.' })
  })
  const saveLink = () => run('link', async () => {
    const ok = await window.api.tgChat(link.trim(), link.trim().replace(/^https?:\/\//, ''))
    setMsg(ok ? { ok: true, text: 'Saved. Tap Preview, Then Send Now To Test.' } : { ok: false, text: 'Paste A Public Link Like t.me/yourchannel.' })
    if (ok) setLink('')
  })
  const find = () => run('find', async () => {
    const r = await window.api.tgChats()
    if (!r.ok) return setMsg({ ok: false, text: r.error ?? 'Could Not Check.' })
    setChats(r.chats ?? [])
    if (!r.chats?.length) setMsg({ ok: false, text: 'Not Found Yet. Add The Bot To The Group, Type /start There, Then Tap Again.' })
  })
  const pick = (c: { id: string; title: string }) => run('pick', async () => {
    if (await window.api.tgChat(c.id, c.title)) { setChats(null); setMsg({ ok: true, text: `Cards Will Go To “${c.title}”.` }) }
  })
  const showPreview = () => run('preview', async () => {
    const d = await window.api.tgData()
    if (!d) return setMsg({ ok: false, text: 'Choose A Class First.' })
    setPreview(await drawReportCard(d, logo))
  })
  const send = () => run('send', async () => {
    const r = await sendReport('manual')
    setMsg(r.ok ? { ok: true, text: 'Report Card Sent To Telegram ✓' } : { ok: false, text: r.error ?? 'Could Not Send.' })
  })

  const step2 = !!t?.hasToken
  return (
    <div className="tgshade" onClick={onClose}>
      <section className="tgpanel" role="dialog" aria-label="Telegram Report Card" onClick={(e) => e.stopPropagation()}>
        <header className="tghead">
          <span className="tglogo" aria-hidden>
            <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M21.9 4.6 18.7 19.7c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13.4 1.4 11.9c-1-.3-1-1 .2-1.5l18.9-7.3c.9-.3 1.6.2 1.4 1.5z" /></svg>
          </span>
          <div><strong>Telegram Report Card</strong><small>Class Champions Card</small></div>
          <button className="wbtn" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="tgbody">
          <div className={'tgstep' + (step2 ? ' done' : '')}>
            <b>1</b>
            <div>
              <h4>Connect Your Bot {t?.bot && <span className="tgok">@{t.bot} ✓</span>}</h4>
              {!t?.hasToken && <p>Open <b>@BotFather</b> In Telegram → Send <b>/newbot</b> → Copy The Token.</p>}
              <div className="tgrow">
                <input type="password" autoComplete="off" spellCheck={false} placeholder={t?.hasToken ? 'New Token' : 'Paste Bot Token'} value={token} onChange={(e) => setToken(e.target.value.trim())} />
                <button className="btn primary" disabled={!token || !!busy} onClick={saveToken}>{busy === 'token' ? '…' : 'Connect'}</button>
              </div>
            </div>
          </div>
          <div className={'tgstep' + (t?.ready ? ' done' : '') + (step2 ? '' : ' off')}>
            <b>2</b>
            <div>
              <h4>Where To Send {t?.chatTitle && <span className="tgok">{t.chatTitle} ✓</span>}</h4>
              <p>Make The Bot An <b>Admin</b> Of Your Channel, Then Paste Its Link.</p>
              <div className="tgrow">
                <input placeholder="t.me/yourchannel" spellCheck={false} value={link} disabled={!step2} onChange={(e) => setLink(e.target.value)} />
                <button className="btn primary" disabled={!step2 || !link.trim() || !!busy} onClick={saveLink}>Save</button>
              </div>
              <button className="linkbtn" disabled={!step2 || !!busy} onClick={find}>{busy === 'find' ? 'Checking…' : 'Private Group? Find It Here'}</button>
              {chats && chats.length > 0 && (
                <div className="tgchats">{chats.map((c) => <button key={c.id} className="btn" onClick={() => pick(c)}>{c.type === 'channel' ? '📢' : '👥'} {c.title}</button>)}</div>
              )}
            </div>
          </div>
          <div className={'tgstep' + (t?.ready ? '' : ' off')}>
            <b>3</b>
            <div>
              <h4>Send</h4>
              <label className="tgtoggle">
                <input type="checkbox" checked={!!t?.auto} disabled={!t?.ready} onChange={(e) => run('auto', async () => { await window.api.tgAuto(e.target.checked) })} />
                <span>Send Automatically When The Class Ends</span>
              </label>
              <small className="tgnote">When You Close The App, Change Class Or Sign Out. Once Per Class.</small>
              <div className="tgrow">
                <button className="btn" disabled={!!busy} onClick={showPreview}>{busy === 'preview' ? '…' : 'Preview'}</button>
                <button className="btn go" disabled={!t?.ready || !t.polls || !!busy} onClick={send}>{busy === 'send' ? 'Sending…' : t?.sent ? 'Send Again' : 'Send Now'}</button>
              </div>
              {t?.sent && <small className="tgnote ok">Sent For This Class ✓</small>}
            </div>
          </div>
          {msg && <p role="status" className={'tgmsg ' + (msg.ok ? 'ok' : 'bad')}>{msg.text}</p>}
          {preview && <button className="tgpreview" title="Tap To Close Preview" onClick={() => setPreview(null)}><img src={preview} alt="Report card preview" /></button>}
          {t?.hasToken && <button className="linkbtn danger" disabled={!!busy} onClick={() => run('forget', async () => { await window.api.tgForget(); setChats(null) })}>Remove Telegram Setup</button>}
        </div>
      </section>
    </div>
  )
}
