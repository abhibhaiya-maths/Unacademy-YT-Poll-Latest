import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import logo from './logo.png'
import Lock from './Lock'
import UpdateBar, { UpdateChip } from './UpdateBar'
import { TimerRing, AddTime } from './TimerRing'
import type { UpdateInfo } from './UpdateBar'
import { ModeIcon, Trophy, Medal, Crown } from './Icons'
import HallOfFame, { type HofView } from './HallOfFame'
import ClassPicker from './ClassPicker'
import Analytics from './Analytics'
import ParticipantGlobe, { type Participant } from './ParticipantGlobe'
import AnswerHistory, { RespondentLookup, type History } from './AnswerHistory'
import TelegramPanel from './Telegram'
import Family, { FAMILY } from './Family'
import { fadeRef } from './scrollFade'

type Mode = 'single' | 'multi' | 'tf' | 'int'
type Bar = { key: string; label: string; count: number; pct: number; right: boolean }
type S = {
  username?: string
  sizeEpoch?: number
  teacherSized?: boolean
  status: { state: string; message?: string; reason?: string }
  health?: 'ok' | 'unreadable' | 'quiet'
  locked?: boolean
  brand?: { name: string; logo: string | null } | null
  lockWait?: number
  lockBusy?: boolean
  lockUser?: string
  user?: string
  update?: UpdateInfo
  version?: string
  acc?: { user: string; daysLeft: number | null; offlineHoursLeft: number | null }
  lockStatus?: string
  mode: Mode | null
  maximized: boolean
  phase: 'idle' | 'running' | 'closed' | 'revealed'
  correct: string | null
  correctLabel: string | null
  endsAt: number
  totalMs: number
  total: number
  participants?: Participant[]
  bars: Bar[]
  board: { rank: number; name: string; secs: number }[]
  correctCount: number
  groups?: Group[]
  overall: { polls: number; board: { rank: number; key?: string; name: string; correct: number; polls: number; secs: number }[] }
  streaks?: Record<string, number>
  chat: { received: number; duplicates: number; reconnects: number }
  pollNo?: number
  hof?: HofView
}
type Group = { key: string; label: string; right: boolean; count: number; rows: { rank: number; channelId: string; name: string; secs: number; ans?: string }[] }
const OPTS = ['A', 'B', 'C', 'D']
const PAGE = 25 // names in the scroll list; the pager below switches to ranks 26-50
const VISIBLE = 10 // rows in view at once; the rest of the 25 scroll
/** height that shows exactly the first 10 rows of a results list (the list is position:relative) */
const want10 = (el: HTMLElement) => {
  const lis = Array.from(el.children) as HTMLElement[]
  if (!lis.length) return 0
  const last = lis[Math.min(VISIBLE, lis.length) - 1]
  const c = getComputedStyle(el)
  return Math.ceil(last.offsetTop + last.offsetHeight + (parseFloat(c.paddingBottom) || 0) + (parseFloat(c.borderTopWidth) || 0) + (parseFloat(c.borderBottomWidth) || 0))
}
/** a results list with a floating "▼ 15 More · Scroll" hint while names are hidden below */
function ScrollList({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLOListElement>(null)
  const [below, setBelow] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const calc = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const edge = el.scrollTop + el.clientHeight - 6
        let n = 0
        for (const li of Array.from(el.children) as HTMLElement[]) if (li.offsetTop + li.offsetHeight / 2 > edge) n++
        setBelow(n)
      })
    }
    calc()
    el.addEventListener('scroll', calc, { passive: true })
    const ro = new ResizeObserver(calc)
    ro.observe(el)
    const mo = new MutationObserver(calc)
    mo.observe(el, { childList: true })
    return () => { cancelAnimationFrame(raf); el.removeEventListener('scroll', calc); ro.disconnect(); mo.disconnect() }
  }, [])
  return (<>
    <ol ref={ref} className={className}>{children}</ol>
    <div className={'lhint' + (below > 0 ? '' : ' gone')} aria-hidden><span>▼ {below} More · Scroll</span></div>
  </>)
}
const DURS = [15, 30, 45, 60, 90]

const MODES: { id: Mode; title: string; sub: string; hint: string }[] = [
  { id: 'single', title: 'MCQ · Single Correct', sub: 'One Correct Option: A, B, C or D', hint: 'Type A, B, C or D' },
  { id: 'multi', title: 'MCQ · Multiple Correct', sub: 'Two or More Correct Options', hint: 'Type All Correct Options' },
  { id: 'tf', title: 'True / False', sub: 'Statement Is True or False', hint: 'Type True or False' },
  { id: 'int', title: 'Integer Answer', sub: 'A Whole-Number Answer', hint: 'Type A Whole Number' }
]

/** Capitalise the first letter of every word (student names are never passed through this). */
const tc = (t: string) => t.replace(/(^|[\s(\-–·/])([a-z])/g, (_m, p, c) => p + c.toUpperCase()).replace(/(?<=\S )(Or|And)(?= )/g, (w) => w.toLowerCase())


const statusText = (s: S['status'], health?: string) =>
  health === 'unreadable'
    ? '⚠ Chat Not Readable — Update Needed'
    : health === 'quiet' && s.state === 'connected'
    ? '⚠ Connected, But No Chat Messages Yet'
    : tc(
    ({
      idle: 'Not connected',
      connecting: 'Connecting to live chat…',
      connected: 'Live chat connected ✓',
      reconnecting: 'Reconnecting…',
      ended: 'Stream ended / chat closed',
      error: s.message || 'Error'
    } as Record<string, string>)[s.state] ?? s.state
  )

export default function App() {
  const [s, setS] = useState<S | null>(null)
  const [url, setUrl] = useState('')
  const [dur, setDur] = useState(60)
  const [custom, setCustom] = useState('')
  const [left, setLeft] = useState(0)
  const [showLink, setShowLink] = useState(true)
  const [big, setBig] = useState(false)
  const [view, setView] = useState<'poll' | 'overall'>('poll')
  const [confirmReset, setConfirmReset] = useState(false)
  const [signOutAsk, setSignOutAsk] = useState(false)
  const [closeLeft, setCloseLeft] = useState<number | null>(null)
  const closeAt = useRef(0)
  const [celeb, setCeleb] = useState<{ name: string; correct: number; secs: number } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [intAns, setIntAns] = useState('')
  const gripOn = useRef(false)
  const [tab, setTab] = useState<string | null>(null) // answer group on screen (null = the correct one)
  const [more, setMore] = useState(false) // showing names 26-50 too
  const [hofOpen, setHofOpen] = useState(true) // Hall of Fame opens after every sign-in, before the class
  const wasLocked = useRef(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const [answerHistory,setAnswerHistory] = useState<History|null>(null)
  const [lookup,setLookup] = useState(false)
  const [tgOpen, setTgOpen] = useState(false)
  const [famOpen, setFamOpen] = useState(false)
  const [switchAsk, setSwitchAsk] = useState(false)
  const ending = '' // (no automatic sending: the teacher taps Send in the Telegram panel)
  const closeApp = () => window.api.close()
  const endClassThen = (_label: string, then: () => void) => then()
  const historyRequest = useRef(0)
  // Results lists take exactly the room the window has left (no blank band, no hidden action buttons)
  useEffect(() => {
    let raf = 0
    const fitLists = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        // grow / shrink the list by the free space left under the action buttons (the last thing on screen)
        const act = document.querySelector<HTMLElement>('.app .actions')
        if (!act) return
        const slack = window.innerHeight - act.getBoundingClientRect().bottom - 8
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('.blist, .panel.overall .obody'))) {
          const room = Math.round(Math.min(want10(el), Math.max(120, el.clientHeight + slack)))
          if (Math.abs(parseFloat(el.style.maxHeight || '0') - room) > 1) el.style.maxHeight = room + 'px'
        }
      })
    }
    fitLists()
    window.addEventListener('resize', fitLists)
    const mo = new MutationObserver(fitLists)
    const root = document.getElementById('root')
    if (root) mo.observe(root, { childList: true, subtree: true })
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', fitLists); mo.disconnect() }
  }, [])
  // the page background reads this (cheaper than CSS :has() on every timer tick)
  useEffect(() => { document.documentElement.dataset.ph = s?.locked ? 'login' : s?.phase === 'revealed' ? 'revealed' : s?.phase ?? 'idle' }, [s?.phase, s?.locked])
  useEffect(() => { historyRequest.current++; setAnswerHistory(null); setLookup(false) }, [s?.phase,s?.pollNo,s?.locked,s?.hof?.activeGroup])
  const openHistory = async (key: string) => {
    const request = ++historyRequest.current
    const data = await window.api.pollHistory(key)
    if (historyRequest.current === request && data) setAnswerHistory(data)
  }
  const closeHistory = () => { historyRequest.current++; setAnswerHistory(null) }
  const activeGroup = s?.hof?.activeGroup
  const needsClass = !activeGroup || pickerOpen
  const prevGroup = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (prevGroup.current !== activeGroup) {
      setAnalyticsOpen(false)
      setUrl('')
      setShowLink(true)
      setView('poll')
      setBig(false)
      setPickerOpen(false)
      setHofOpen(true)
      prevGroup.current = activeGroup
    }
  }, [activeGroup])
  // Close confirmation: counts down and closes by itself unless the teacher taps Cancel.
  useEffect(() => {
    if (closeLeft === null) return
    const tick = () => {
      const l = Math.ceil((closeAt.current - Date.now()) / 1000)
      if (l <= 0) closeApp()
      else setCloseLeft(l)
    }
    const t = setInterval(tick, 200)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setCloseLeft(null)
    window.addEventListener('keydown', key)
    return () => {
      clearInterval(t)
      window.removeEventListener('keydown', key)
    }
  }, [closeLeft === null])
  // every new answer reveal starts on the correct group, first 25 names
  useEffect(() => {
    setTab(null)
    setMore(false)
  }, [s?.phase, s?.correct])
  const gripPos = useRef<{ x: number; y: number } | null>(null)
  const gripRaf = useRef(0)

  useEffect(() => {
    window.api.state().then(setS)
    return window.api.onState(setS)
  }, [])
  // Privacy: once the live chat says "connected", fold the link panel away after 2 s (it shows the teacher's login name).
  // Only on the change to "connected": an error never hides it, and opening it again by hand later keeps it open.
  const wasConnected = useRef(false)
  useEffect(() => {
    const now = s?.status.state === 'connected'
    const fresh = now && !wasConnected.current
    wasConnected.current = !!now
    if (!fresh) return
    const t = setTimeout(() => setShowLink(false), 2000)
    return () => clearTimeout(t) // disconnected / error within the 2 s: stay open
  }, [s?.status.state])
  // every new sign-in starts on the Hall of Fame
  useEffect(() => {
    if (!s) return
    if (wasLocked.current && !s.locked) setHofOpen(true)
    if (s.locked) setAnalyticsOpen(false)
    wasLocked.current = !!s.locked
  }, [s?.locked])
  useEffect(() => {
    if (!s) return
    if (s.phase === 'running') {
      setShowLink(false)
      setView('poll')
    }
    if (s.phase === 'revealed') setBig(true)
    if (s.phase === 'idle') setBig(false)
    if (s.phase !== 'closed') {
      setPicked([])
      setIntAns('')
    }
  }, [s?.phase])
  useEffect(() => {
    if (s?.phase !== 'running') return setLeft(0)
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000))), 250)
    setLeft(Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000)))
    return () => clearInterval(t)
  }, [s?.phase, s?.endsAt])

  // "Time's up" screen: shown for a few seconds when a running poll closes, then the usual results appear (tap to skip)
  const [timesUp, setTimesUp] = useState(false)
  const prevPhase = useRef<string | undefined>(undefined)
  const tuTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const ph = s?.phase
    if (prevPhase.current === 'running' && ph === 'closed') {
      setTimesUp(true)
      if (tuTimer.current) clearTimeout(tuTimer.current)
      tuTimer.current = setTimeout(() => setTimesUp(false), TIMESUP_MS)
    } else if (ph !== 'closed') setTimesUp(false)
    prevPhase.current = ph
  }, [s?.phase])
  useEffect(() => () => { if (tuTimer.current) clearTimeout(tuTimer.current) }, [])

  // Observe natural content height rather than a fixed Hall of Fame / leaderboard window.
  // The main process caps the result to a compact portion of the actual monitor work area.
  const autoRoot = useRef<HTMLDivElement>(null)
  const fitPage = closeLeft !== null ? 'close' : needsClass ? 'picker' : analyticsOpen ? 'analytics' : (lookup || answerHistory) && s?.phase === 'revealed' ? 'history' : hofOpen && s?.phase !== 'running' ? 'hof' : view === 'overall' ? 'overall' : !s?.mode ? 'home' : s.phase === 'idle' ? 'ready' : s.phase
  useEffect(() => {
    const root = autoRoot.current
    if (!root || !s || s.locked || s.maximized) return
    if (fitPage === 'hof' || fitPage === 'history') root.parentElement?.scrollTo(0, 0)
    let frame = 0, last = -1, lastWidth = -1
    const ctx = document.createElement('canvas').getContext('2d')
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        let height = root.offsetHeight
        // These dialogs are fixed overlays and are intentionally not in the natural flow.
        // A full-height analytics overlay's scrollHeight is at least its viewport height.
        // Measure its children, not the stretched viewport, to prevent grow-on-every-fit.
        const overlayHeight = (selector: string, fallback: number, extra: number) => {
          const panel = root.querySelector<HTMLElement>(selector)
          if (!panel) return fallback + extra
          const css = getComputedStyle(panel)
          const children = Array.from(panel.children).filter(el => getComputedStyle(el).display !== 'none')
          const content = children.reduce((h, el) => {
            const c = getComputedStyle(el)
            return h + (el as HTMLElement).offsetHeight + (parseFloat(c.marginTop) || 0) + (parseFloat(c.marginBottom) || 0)
          }, 0)
          return content + (parseFloat(css.paddingTop) || 0) + (parseFloat(css.paddingBottom) || 0) + (parseFloat(css.borderTopWidth) || 0) + (parseFloat(css.borderBottomWidth) || 0) + Math.max(0, children.length - 1) * (parseFloat(css.rowGap) || 0) + extra
        }
        if (fitPage === 'analytics') height = overlayHeight('.analytics-panel', 400, 50)
        if (fitPage === 'close') height = (root.querySelector('.cdialog')?.scrollHeight ?? 300) + 36
        // The scrollable middle is the only region that can be compressed by the viewport.
        // Add back its hidden content to measure the natural size, not the current viewport.
        const hiddenContent = (el: HTMLElement | null) => el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
        if (fitPage === 'hof') height += hiddenContent(root.querySelector<HTMLElement>('.hof-body'))
        // results lists: ask for the room the whole list needs (the window cap then decides; the list scrolls inside it)
        const grow10 = (el: HTMLElement | null) => el ? Math.max(0, want10(el) - el.clientHeight) : 0
        if (fitPage === 'revealed') height += grow10(root.querySelector<HTMLElement>('.blist'))
        if (fitPage === 'overall') height += grow10(root.querySelector<HTMLElement>('.obody'))
        // full-panel overlays (Telegram, Join Family QR): the window grows to show them whole
        const ov = document.querySelector<HTMLElement>('.fam, .tgpanel')
        if (ov) height = Math.max(height, ov.scrollHeight + 18)
        if (fitPage === 'history') {
          const dialog = root.querySelector<HTMLElement>('.ahdialog')
          height = dialog ? dialog.offsetHeight + hiddenContent(dialog.querySelector<HTMLElement>('.ahbody')) + 12 : 200
        }
        // Measure intrinsic name lengths, independent of the current wrapping/viewport.
        // Reserve room for ranks, badges, times and scrollbars; one very long name
        // can wrap at the width cap instead of widening the teaching panel indefinitely.
        let desired = 0
        if (ctx && ['revealed','overall','hof'].includes(fitPage)) {
          const measureText = (el: Element) => {
            const css = getComputedStyle(el)
            ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
            return ctx.measureText(el.textContent ?? '').width
          }
          root.querySelectorAll('.board li .nm, .overall li .nm, .hof-list .hof-n').forEach(el => {
            const row = el.closest('li')!
            let reserved = 86 // panel padding, rank column, gaps and scrollbar
            row.querySelectorAll('em, .hof-bd, .hof-p').forEach(part => { reserved += measureText(part) + 7 })
            if (row.querySelector('.who svg')) reserved += 19
            desired = Math.max(desired, measureText(el) + reserved)
          })
          const champion = root.querySelector('.hof-cn')
          if (champion) desired = Math.max(desired, measureText(champion) + 86)
        }
        desired = Math.ceil(desired / 8) * 8
        if (Math.abs(height - last) > 2 || desired !== lastWidth) {
          last = height; lastWidth = desired; window.api.fitContent(fitPage, height, desired)
        }
      })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    const observePanels = () => {
      root.querySelectorAll('.analytics-panel, .cdialog, .ahdialog, .ahbody, .hof-body').forEach(el => observer.observe(el))
    }
    observePanels()
    const mutations = new MutationObserver(() => { observePanels(); measure() })
    mutations.observe(root, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', measure)
    measure()
    return () => { observer.disconnect(); mutations.disconnect(); window.removeEventListener('resize', measure); cancelAnimationFrame(frame) }
  }, [fitPage, s?.locked, s?.maximized, s?.sizeEpoch, famOpen, tgOpen])

  if (!s) return null
  if (s.locked) return <Lock wait={s.lockWait ?? 0} busy={!!s.lockBusy} status={s.lockStatus ?? ''} lastUser={s.lockUser ?? ''} update={s.update} version={s.version} brand={s.brand} />
  const connected = s.status.state === 'connected'
  const busy = s.status.state === 'connecting' || s.status.state === 'reconnecting'
  const seconds = custom ? Math.max(5, Math.min(600, parseInt(custom) || 60)) : dur
  const dot = connected && s.health && s.health !== 'ok' ? (s.health === 'unreadable' ? 'bad' : 'warn') : connected ? 'ok' : busy ? 'warn' : s.status.state === 'error' ? 'bad' : 'off'
  const max = Math.max(1, ...s.bars.map((b) => b.count))
  const info = MODES.find((m) => m.id === s.mode)
  const home = s.mode === null
  const intOk = /^[+\-\u2212]?\d{1,9}$/.test(intAns.trim())
  const groups = s.groups ?? []
  const grp = groups.find((g) => g.key === tab) ?? groups.find((g) => g.right) ?? null
  const wrongTab = !!grp && !grp.right
  // page 1 = ranks 1-25, page 2 = ranks 26-50 (opens right at 26, no scrolling back through 1-25)
  const shown = grp ? (more ? grp.rows.slice(PAGE) : grp.rows.slice(0, PAGE)) : []

  return (
    <div ref={autoRoot} data-ph={s.phase} data-view={fitPage} className={'app' + (!s.maximized ? ' compact-auto' : '') + (big ? ' big' : '') + (s.phase === 'revealed' && view !== 'overall' && !home ? ' rev' : '')}>
      {lookup && !answerHistory && s.phase === 'revealed' && <RespondentLookup onChoose={openHistory} onClose={()=>{historyRequest.current++;setLookup(false)}}/>}
      {answerHistory && s.phase === 'revealed' && <AnswerHistory data={answerHistory} onClose={closeHistory}/>}
      <header className="title">
        <img className="logo" src={s.brand?.logo ?? logo} alt="" />
        <span className="name" title={s.brand?.name ?? 'Unacademy YT Poll'}>{s.brand?.name ?? 'Unacademy YT Poll'}</span>
        {activeGroup && !needsClass && s.phase !== 'running' && (
          <button className={'wbtn hofbtn' + (hofOpen ? ' on' : '')} title="Hall Of Fame" aria-pressed={hofOpen} onClick={() => setHofOpen((v) => !v)}>
            <span aria-hidden>🏆</span>
          </button>
        )}
        <button className={'dotbtn ' + dot + (showLink ? ' on' : '')} title={showLink ? 'Hide Link Box' : 'Show Link Box · Chat Status'} aria-pressed={showLink} onClick={() => setShowLink((v) => !v)}>
          <i />
        </button>
        <button className="wbtn" title="Collapse To Floating Icon" onClick={() => window.api.collapse()}>–</button>
        <button className="wbtn" title={s.maximized ? 'Restore Size' : 'Maximize'} onClick={() => window.api.maxToggle()}>
          {s.maximized ? (
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="1.5" y="4.5" width="8" height="8" rx="1.5" /><path d="M4.5 4.5v-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2" /></svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="1.8" y="1.8" width="10.4" height="10.4" rx="2" /></svg>
          )}
        </button>
        <UpdateChip u={s.update} />
        <button className="wbtn" title="Close" onClick={() => { setAnalyticsOpen(false); closeAt.current = Date.now() + CLOSE_SECS * 1000; setCloseLeft(CLOSE_SECS) }}>✕</button>
      </header>

      <UpdateBar u={s.update} pollRunning={s.phase === 'running'} />
      {s.acc && (s.acc.offlineHoursLeft !== null || s.acc.daysLeft !== null) && (
        <div className={'accbar' + (s.acc.offlineHoursLeft !== null ? ' warn' : '')}>
          {s.acc.offlineHoursLeft !== null
            ? `No Internet — Access Stays On For About ${s.acc.offlineHoursLeft}h More`
            : s.acc.daysLeft === 0
              ? 'Your Subscription Ends Today. Please Contact The Admin To Renew.'
              : `Your Subscription Ends In ${s.acc.daysLeft} Day${s.acc.daysLeft === 1 ? '' : 's'}. Please Contact The Admin To Renew.`}
        </div>
      )}

      {needsClass ? (
        <ClassPicker v={s.hof} onCancel={activeGroup ? () => setPickerOpen(false) : undefined} onDone={() => { setPickerOpen(false); setHofOpen(true) }} />
      ) : hofOpen && s.phase !== 'running' ? (
        <HallOfFame v={s.hof} teacher={s.user ?? ''} inClass={(s.pollNo ?? 0) > 0 || s.mode !== null} canSwitch={s.phase !== 'closed'} onSwitch={() => {
          if (connected || busy || s.mode || s.overall.polls > 0) setSwitchAsk(true)
          else setPickerOpen(true)
        }} onStart={() => setHofOpen(false)} tools={
          <div className="hof-tools">
            <button className="hof-tool" onClick={() => setAnalyticsOpen(true)}><span aria-hidden>📊</span> Session Report</button>
            <button className="hof-tool tg" onClick={() => setTgOpen(true)}><span aria-hidden>📤</span> Telegram Card</button>
            {s.username && FAMILY[s.username] && <button className="hof-tool fam" onClick={() => setFamOpen(true)}><span aria-hidden>💙</span> Join {FAMILY[s.username].who}'s Unstoppables · QR</button>}
          </div>
        } />
      ) : (<>
      {showLink && (
        <section className="link">
          <div className="session-class">Active Class: <strong>{s.hof?.groups.find(g => g.id === activeGroup)?.label}</strong></div>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste Live Link Here" spellCheck={false} />
          <button className="btn pastebtn" title="Paste The Copied Link" disabled={connected || busy} onClick={async () => { const t = await window.api.readClipboard(); if (t) setUrl(t) }}>Paste</button>
          {connected || busy ? (
            <button className="btn" onClick={() => window.api.watchStop()}>Disconnect</button>
          ) : (
            <button className="btn primary" disabled={!url.trim()} onClick={() => window.api.watchStart(url)}>Connect</button>
          )}
          <div className={'msg ' + dot}>{statusText(s.status, s.health)}</div>
          <div className="who">
            <span>Signed In As <b>{s.user}</b></span>
            <button className={'linkbtn' + (signOutAsk ? ' danger' : '')} disabled={s.phase === 'running' || !!ending} onClick={() => { if (!signOutAsk) { setSignOutAsk(true); setTimeout(() => setSignOutAsk(false), 4000) } else void endClassThen('Sending Class Report…', () => window.api.logout()) }}>
              {signOutAsk ? 'Tap Again To Sign Out' : 'Sign Out'}
            </button>
          </div>
        </section>
      )}

      {!home && info && view !== 'overall' && (
        <div className="modebar">
          <button className="chip" disabled={s.phase === 'running'} title="Change Poll Type" onClick={() => { setView('poll'); window.api.setMode(null) }}>‹ Poll Types</button>
          <span className="modename"><span className={'modeico a-' + info.id}><ModeIcon id={info.id} size={15} /></span>{info.title}</span>
          <span className="spacer" />
          {s.overall.polls > 0 && s.phase !== 'running' && (
            <button className="chip trophy" onClick={() => { setView('overall'); setConfirmReset(false) }}>
              <Trophy size={14} /> Overall ({s.overall.polls})
            </button>
          )}
        </div>
      )}

      {!home && view !== 'overall' && s.phase === 'idle' && (
      <section className="chips">
        <span className="chiplabel">Timer</span>
        {DURS.map((d) => (
          <button key={d} className={'chip' + (!custom && dur === d ? ' on' : '')} disabled={s.phase === 'running'} onClick={() => { setDur(d); setCustom('') }}>
            {d}s
          </button>
        ))}
        <input className="chip custom" inputMode="numeric" placeholder="Custom" title="Type Your Own Seconds" value={custom} disabled={s.phase === 'running'} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      </section>
      )}

      {view === 'overall' && s.phase !== 'running' ? (
        <section className="panel overall">
          <div className="oh">
            <div>
              <div className="otitle"><Trophy size={22} /> Overall Champions</div>
              <div className="osub">{s.overall.polls} {s.overall.polls === 1 ? 'Poll' : 'Polls'} · 1 Point Per Correct Answer</div>
            </div>
            <button className="arrow" title="Back To Poll" onClick={() => setView('poll')}>✕</button>
          </div>
          {s.overall.board.length > 0 && <div className="colhead"><span>Rank</span><span>Student</span><span>Score · Time</span></div>}
          {s.overall.board.length === 0 ? (
            <div className="empty">
              <div className="emptyicon"><Trophy size={46} /></div>
              <div className="emptyh">Leaderboard Awaits Its First Champion</div>
              <div className="emptyp">Scores Appear Here Once You Reveal The Answer Of A Poll.</div>
            </div>
          ) : null}
          <ScrollList className="obody">
            {s.overall.board.map((r) => (
              <li key={r.rank} className={'r' + r.rank + (r.rank === 1 ? ' tap' : '')} title={r.rank === 1 ? 'Tap To Celebrate' : undefined} onClick={r.rank === 1 ? () => setCeleb({ name: r.name, correct: r.correct, secs: r.secs }) : undefined}>
                <b className="mcell">{r.rank <= 3 ? <Medal rank={r.rank as 1 | 2 | 3} size={r.rank === 1 ? 38 : 34} /> : r.rank}{r.rank === 1 && <span className="mcrown"><Crown size={15} /></span>}</b>
                <span className="who"><span className="nm">{r.name}</span>{r.key && <Streak n={s.streaks?.[r.key]} />}</span>
                <em>{r.correct}/{s.overall.polls} · {r.secs.toFixed(1)}s</em>
              </li>
            ))}
          </ScrollList>
          {s.overall.polls > 0 && <button className="btn tgsend" onClick={() => setTgOpen(true)}><span aria-hidden>📤</span> Send Report Card To Telegram</button>}
          {s.username && FAMILY[s.username] && <button className="btn famopen" onClick={() => setFamOpen(true)}><span aria-hidden>💙</span> Join {FAMILY[s.username].who}'s Unstoppables</button>}
          <button className="btn resetbtn" onClick={() => { if (confirmReset) { window.api.sessionReset(); setView('poll'); setConfirmReset(false) } else setConfirmReset(true) }}>
            {confirmReset ? 'Tap Again To Clear All Scores' : 'Reset Class Scores'}
          </button>
        </section>
      ) : home ? (
      <section className="panel home">
        <div className="homerow">
          <div className="homehead">Choose A Poll Type</div>
          {s.overall.polls > 0 && s.phase !== 'running' && (
            <button className="chip trophy" onClick={() => { setView('overall'); setConfirmReset(false) }}>
              <Trophy size={14} /> Overall ({s.overall.polls})
            </button>
          )}
        </div>
        {s.username && FAMILY[s.username] && <button className="famchip" onClick={() => setFamOpen(true)}><span aria-hidden>💙</span> Join {FAMILY[s.username].who}'s Unstoppables <span className="famchip-q" aria-hidden>QR</span></button>}
        <div className="cards">
          {MODES.map((m) => (
            <button key={m.id} className={'card a-' + m.id} onClick={() => window.api.setMode(m.id)}>
              <span className="plate"><ModeIcon id={m.id} size={30} /></span>
              <span className="ctitle">{m.title}</span>
              <span className="csub">{m.sub}</span>
            </button>
          ))}
        </div>
        <div className="homenote">{connected && s.health === 'unreadable' ? 'Chat Cannot Be Read Right Now, So Poll Results May Stay Empty.' : connected ? 'Live Chat Is Connected. Pick A Poll Type To Begin.' : 'Paste The Live Link Above And Press Connect, Then Pick A Poll Type.'}</div>
      </section>
      ) : (
      <section className={'panel' + (s.mode === 'int' ? ' m-int' : '')}>
        {timesUp && s.phase === 'closed' && (
          <div className="timesup" onClick={() => setTimesUp(false)} title="Tap To Skip">
            <div className="tubanner">Correct Answer Checking…</div>
            <div className="turing"><span>Time’s<br />Up!</span></div>
            <div className="tufoot">Wait For Your Rank…</div>
          </div>
        )}
        <div className="countrow">
          <span />
          <div className="count">
            {s.phase === 'idle'
              ? <><span className="readyh">{connected ? 'Ready When You Are' : 'Connect The Live Link First'}</span><small>{connected ? 'Ask The Question, Then Tap Start Poll' : 'Tap The Status Dot Above To Open The Link Box'}</small></>
              : <><span>{s.total} {s.total === 1 ? 'Participant' : 'Participants'}</span><small>{info?.hint}</small></>}
          </div>
          <div className="clock">{s.phase === 'running' || s.phase === 'idle' ? '' : 'Closed'}</div>
        </div>
        {s.phase === 'running' && (
          <div className="runbox">
            <div className="pglivepair"><div className="timer-stack"><TimerRing endsAt={s.endsAt} totalMs={s.totalMs}/><span className="timer-unit">SECONDS LEFT</span></div><ParticipantGlobe people={s.participants ?? []} total={s.total}/></div>
            <Ticker mode={s.mode} />
            <AddTime />
          </div>
        )}
        {s.mode === 'int' && s.bars.length > 0 && <div className="subcap">Most Common Answers</div>}
        {s.bars.map((b) => (
          <div key={b.key} className={'opt k-' + (/^[A-D]$/.test(b.key) ? b.key : b.key === 'TRUE' ? 'T' : b.key === 'FALSE' ? 'F' : 'n') + (b.right ? ' right' : '') + (s.correct && !b.right ? ' dim' : '')}>
            <span className={'letter' + (b.label.length > 2 ? ' wide' : '')}>{b.label}</span>
            <div className="track"><div className="fill" style={{ width: (b.count / max) * 100 + '%' }} /></div>
            <span className="pct">{b.pct}%</span>
          </div>
        ))}
        {s.mode === 'int' && s.bars.length === 0 && s.phase !== 'running' && <div className="waiting">Waiting For Numeric Answers…</div>}

        {s.phase === 'closed' && s.mode === 'single' && (
          <div className="pick">
            <div>Select The Correct Option</div>
            <div className="row">{OPTS.map((o) => <button key={o} className="btn big" onClick={() => window.api.pollReveal(o)}>{o}</button>)}</div>
          </div>
        )}
        {s.phase === 'closed' && s.mode === 'multi' && (
          <div className="pick">
            <div>Select All Correct Options</div>
            <div className="row">
              {OPTS.map((o) => (
                <button key={o} className={'btn big tog' + (picked.includes(o) ? ' sel' : '')} onClick={() => setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]))}>{o}</button>
              ))}
            </div>
            <button className="btn go" disabled={picked.length === 0} onClick={() => window.api.pollReveal([...picked].sort().join(','))}>
              Reveal {picked.length ? [...picked].sort().join(' + ') : 'Answer'}
            </button>
          </div>
        )}
        {s.phase === 'closed' && s.mode === 'tf' && (
          <div className="pick">
            <div>Is The Statement…</div>
            <div className="row">
              <button className="btn big tf true" onClick={() => window.api.pollReveal('TRUE')}>True</button>
              <button className="btn big tf false" onClick={() => window.api.pollReveal('FALSE')}>False</button>
            </div>
          </div>
        )}
        {s.phase === 'closed' && s.mode === 'int' && (
          <div className="pick">
            <div>Enter The Correct Integer</div>
            <div className="row">
              <input className="intin" inputMode="numeric" placeholder="Enter A Whole Number" value={intAns} onChange={(e) => setIntAns(e.target.value.slice(0, 11))} onKeyDown={(e) => { if (e.key === 'Enter' && intOk) window.api.pollReveal(intAns.trim()) }} />
              <button className="btn go" disabled={!intOk} onClick={() => window.api.pollReveal(intAns.trim())}>Reveal</button>
            </div>
          </div>
        )}

        {s.phase === 'revealed' && (
          <div className="board">
            <div className="bh">
              <span className="bt"><Trophy size={18} /> Correct Answer <span className="bans">{s.correctLabel}</span></span>
              <span className="bh-acts">
                <button className="arrow ahsearch" title="Who Changed Their Answer?" aria-label="Who Changed Their Answer?" onClick={()=>setLookup(true)}>🔍</button>
                <button className="arrow" title="Shrink / Expand" onClick={() => setBig((v) => !v)}>{big ? '▴' : '▾'}</button>
              </span>
            </div>
            {groups.length > 1 && (
              <div className="gtabs" role="tablist">
                {groups.map((g) => (
                  <button
                    key={g.key}
                    role="tab"
                    aria-selected={grp?.key === g.key}
                    className={'gtab ' + (g.right ? 'ok' : 'bad') + (grp?.key === g.key ? ' on' : '')}
                    title={g.right ? 'Students Who Answered Correctly' : 'Students Who Picked ' + g.label}
                    onClick={() => { setTab(g.key); setMore(false) }}
                  >
                    <span className="gl">{g.right ? '✓' : '✗'} {g.label}</span>
                    <span className="gc">{g.count}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="bsub">
              {wrongTab
                ? `${grp!.count} ${grp!.count === 1 ? 'Student' : 'Students'} ${grp!.key === 'WRONG' ? 'Answered Wrong' : 'Picked ' + grp!.label + ' (Wrong)'}`
                : `${s.total} ${s.total === 1 ? 'Participant' : 'Participants'} · ${s.correctCount} Correct`}
              {groups.length <= 1 && shown.length > 10 ? ' · Scroll For More' : ''}
            </div>
            {shown.length > 0 && <div className="colhead"><span>{wrongTab ? '#' : 'Rank'}</span><span>Student</span><span>{grp?.key === 'WRONG' ? 'Answer · Time' : 'Time'}</span></div>}
            {shown.length === 0 && (() => {
              const what = s.mode === 'tf' ? 'True / False' : s.mode === 'int' ? 'Integer' : s.mode === 'multi' ? 'Multiple Correct' : 'Single Correct'
              const none = s.total === 0
              return (
                <div className="empty small">
                  <div className="emptyh">{none ? 'No Responses Received' : wrongTab ? (grp!.key === 'WRONG' ? 'No Wrong Answers' : `Nobody Picked ${grp!.label}`) : 'No Correct Responses'}</div>
                  <div className="emptyp">
                    {none
                      ? `No Student Answered This ${what} Poll Before It Closed.`
                      : wrongTab
                        ? 'Great — No Student Fell For This One.'
                        : `${s.total} ${s.total === 1 ? 'Student Answered' : 'Students Answered'}, But None Matched The Correct Answer.`}
                  </div>
                </div>
              )
            })()}
            <ScrollList className={'blist' + (wrongTab ? ' wrong' : '')} key={(grp?.key ?? '') + (more ? '+' : '')}>
              {shown.map((r) =>
                wrongTab ? (
                  <li key={r.rank}>
                    <b>{r.rank}</b>
                    <span className="who"><button className="ahlink nm" title="Tap To See Answer History" onClick={()=>openHistory(r.channelId)}>{r.name}</button></span>
                    <em>{r.ans ? <span className="ans">{r.ans}</span> : null}{r.secs.toFixed(1)}s</em>
                  </li>
                ) : (
                  <li key={r.rank} className={'r' + r.rank}>
                    <b className="mcell">{r.rank <= 3 ? <Medal rank={r.rank as 1 | 2 | 3} size={r.rank === 1 ? 38 : 34} /> : r.rank}{r.rank === 1 && <span className="mcrown"><Crown size={15} /></span>}</b>
                    <span className="who"><button className="ahlink nm" title="Tap To See Answer History" onClick={()=>openHistory(r.channelId)}>{r.name}</button><Streak n={s.streaks?.[r.channelId]} /></span>
                    <em>{r.secs.toFixed(1)}s</em>
                  </li>
                )
              )}
            </ScrollList>
            {grp && grp.rows.length > PAGE && (
              <div className="lpager">
                <div className="lseg" role="tablist">
                  <button role="tab" aria-selected={!more} className={more ? '' : 'on'} onClick={() => setMore(false)}>Top {PAGE}<small>{wrongTab ? '#' : 'Ranks'} 1–{PAGE}</small></button>
                  <button role="tab" aria-selected={more} className={more ? 'on' : ''} onClick={() => setMore(true)}>Next {grp.rows.length - PAGE}<small>{wrongTab ? '#' : 'Ranks'} {PAGE + 1}–{grp.rows.length}</small></button>
                </div>
              </div>
            )}
            {grp && grp.count > grp.rows.length && <div className="morenote">+{grp.count - grp.rows.length} More In Save Results</div>}
          </div>
        )}
      </section>
      )}

      <footer className="actions">
        <button className="btn go" disabled={!connected || home || s.phase === 'running'} onClick={() => window.api.pollStart(seconds)}>Start Poll</button>
        <button className="btn stop" disabled={s.phase !== 'running'} onClick={() => window.api.pollEnd()}>End Poll</button>
        <button className="btn" disabled={home || s.phase === 'idle' || s.phase === 'running'} onClick={() => window.api.pollReset()}>New Poll</button>
        <button className="btn" title="Save All Answers As A Spreadsheet File (Opens In Excel / Google Sheets)" disabled={s.total === 0 || s.phase === 'running'} onClick={() => window.api.csv()}>Save Results</button>
      </footer>
      </>)}
      {!s.maximized && (
        <div
          className={'grip' + (s.teacherSized ? ' manual' : '')}
          title={s.teacherSized ? 'Drag To Resize · Double-Tap For Auto Size' : 'Drag To Resize'}
          onDoubleClick={() => window.api.autoSize()}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            gripOn.current = true
            gripPos.current = null
            window.api.resizeStart(e.screenX, e.screenY)
          }}
          onPointerMove={(e) => {
            if (!gripOn.current) return
            gripPos.current = { x: e.screenX, y: e.screenY }
            if (gripRaf.current) return
            gripRaf.current = requestAnimationFrame(() => {
              gripRaf.current = 0
              const p = gripPos.current
              if (p && gripOn.current) window.api.resizeMove(p.x, p.y)
            })
          }}
          onPointerUp={() => {
            gripOn.current = false
            window.api.resizeEnd()
          }}
          onPointerCancel={() => {
            gripOn.current = false
            window.api.resizeEnd()
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M14 5L5 14M14 10l-4 4" /></svg>
        </div>
      )}
      {closeLeft !== null && (
        <div className="confirm" onClick={() => setCloseLeft(null)}>
          <div className="cdialog" role="alertdialog" onClick={(e) => e.stopPropagation()}>
            <div className="cdicon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 3v9" /><path d="M6.4 6.6a8 8 0 1 0 11.2 0" /></svg>
            </div>
            <div className="cdtitle">{s.phase === 'running' ? 'A Poll Is Still Running' : `Close ${s.brand?.name ?? 'Unacademy YT Poll'}?`}</div>
            <div className="cdtext">
              {s.phase === 'running'
                ? 'Closing Now Will End The Live Poll And Its Answers Will Be Lost.'
                : s.overall.polls > 0
                ? `Overall Scores Of ${s.overall.polls} ${s.overall.polls === 1 ? 'Poll' : 'Polls'} Will Be Cleared. Hall Of Fame Is Saved.`
                : 'Are You Sure You Want To Close The App?'}
            </div>
            <div className="cdtimer">Closing Automatically In <b>{closeLeft}s</b></div>
            <div className="cdbar"><i style={{ animationDuration: CLOSE_SECS + 's' }} /></div>
            {activeGroup && !ending && <button className="btn analytics-report-link" onClick={() => {setCloseLeft(null);setAnalyticsOpen(true)}}><span aria-hidden>📊</span> View Session Report</button>}
            {ending ? <div className="cdsending"><i />{ending}</div> : (
            <div className="cdbtns">
              <button className="btn cdcancel" onClick={() => setCloseLeft(null)}>Cancel</button>
              <button className="btn cdclose" onClick={closeApp}>Close Now</button>
            </div>)}
          </div>
        </div>
      )}
      {analyticsOpen && !needsClass && <div className="analytics-overlay"><Analytics groupLabel={s.hof?.groups.find(g => g.id === activeGroup)?.label} onClose={() => setAnalyticsOpen(false)} /></div>}
      {tgOpen && !needsClass && <TelegramPanel onClose={() => setTgOpen(false)} />}
      {famOpen && s.username && <Family user={s.username} onClose={() => setFamOpen(false)} />}
      {switchAsk && (
        <div className="confirm" onClick={() => setSwitchAsk(false)}>
          <div className="cdialog" role="alertdialog" onClick={(e) => e.stopPropagation()}>
            <div className="cdicon sw" aria-hidden>⇄</div>
            <div className="cdtitle">Change Class?</div>
            <div className="cdtext">Revealed Scores Are Saved To This Class's Hall Of Fame. The Live Link And Today's Overall Board Will Reset.</div>
            {ending ? <div className="cdsending"><i />{ending}</div> : (
            <div className="cdbtns">
              <button className="btn cdcancel" onClick={() => setSwitchAsk(false)}>Cancel</button>
              <button className="btn cdclose sw" onClick={() => void endClassThen('Sending Class Report…', () => { setSwitchAsk(false); setPickerOpen(true) })}>Change Class</button>
            </div>)}
          </div>
        </div>
      )}
      {celeb && <Celebration who={celeb} polls={s.overall.polls} onClose={() => setCeleb(null)} />}
    </div>
  )
}

/** "🔥 3" badge: correct answers in a row up to the latest poll (shown from 2). */
function Streak({ n }: { n?: number }) {
  if (!n || n < 2) return null
  return <span className={'streak' + (n >= 5 ? ' hot' : '')} title={`${n} Correct In A Row`}>🔥{n}</span>
}

/** What students must type, per poll type (shown in the ticker while the timer runs). */
const TYPE_WHAT: Record<Mode, string> = {
  single: 'Just Type A, B, C or D',
  multi: 'Type All Correct Options, e.g. AC',
  tf: 'Just Type True or False',
  int: 'Just Type The Number'
}
/** Scrolling news-style ticker under the timer: tells students to answer in YouTube Live Chat. */
function Ticker({ mode }: { mode: Mode | null }) {
  const what = TYPE_WHAT[mode ?? 'single']
  const one = (
    <span className="tkseg">
      <span className="tkchat">💬</span> Type Your Answer In <b>Live Chat</b><i>•</i>{what}<i>•</i>
      <span className="tkchat">💬</span> Type Your Answer In <b>Live Chat</b><i>•</i>{what}<i>•</i>
    </span>
  )
  return (
    <div className="ticker" role="marquee" aria-label={`Type Your Answer In Live Chat. ${what}`}>
      <div className="tktrack" aria-hidden>{one}{one}</div>
    </div>
  )
}

const CLOSE_SECS = 10
const TIMESUP_MS = 2000
const CONFETTI_COLORS = ['#fbbf24', '#f97316', '#ef4444', '#22c55e', '#38bdf8', '#a78bfa', '#f472b6', '#ffffff']
// built once: every piece gets its own direction, speed and spin, so each blast looks different
const makeConfetti = () =>
  Array.from({ length: 90 }, (_, i) => {
    const left = i % 2 === 0
    const dir = left ? 1 : -1
    return {
      side: left ? 'l' : 'r',
      dx: dir * (30 + Math.random() * 190),
      up: 190 + Math.random() * 330,
      fall: 120 + Math.random() * 260,
      rot: (Math.random() * 900 - 450) | 0,
      size: 6 + Math.random() * 7,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      delay: Math.random() * 0.22,
      round: Math.random() < 0.3
    }
  })

/** Rank-1 celebration: two party poppers blast confetti, then the champion's name appears. Tap anywhere to close. */
function Celebration({ who, polls, onClose }: { who: { name: string; correct: number; secs: number }; polls: number; onClose: () => void }) {
  const [bits] = useState(makeConfetti)
  useEffect(() => {
    const t = setTimeout(onClose, 12000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="celeb" onClick={onClose}>
      {bits.map((b, i) => (
        <i
          key={i}
          className={'cf ' + b.side + (b.round ? ' round' : '')}
          style={{ '--dx': b.dx + 'px', '--up': -b.up + 'px', '--fall': b.fall + 'px', '--rot': b.rot + 'deg', width: b.size, height: b.size * (b.round ? 1 : 1.7), background: b.color, animationDelay: b.delay + 's' } as CSSProperties}
        />
      ))}
      <div className="popper l"><svg width="46" height="46" viewBox="0 0 48 48" aria-hidden><path d="M6 44L18 14l16 16z" fill="#f59e0b"/><path d="M6 44L18 14l5 5z" fill="#fde68a"/><path d="M12 32l10 10M16 24l14 14" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round"/><circle cx="34" cy="10" r="2.6" fill="#38bdf8"/><circle cx="42" cy="20" r="2.2" fill="#f472b6"/><circle cx="26" cy="6" r="2" fill="#22c55e"/></svg></div>
      <div className="popper r"><svg width="46" height="46" viewBox="0 0 48 48" aria-hidden><path d="M6 44L18 14l16 16z" fill="#f59e0b"/><path d="M6 44L18 14l5 5z" fill="#fde68a"/><path d="M12 32l10 10M16 24l14 14" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round"/><circle cx="34" cy="10" r="2.6" fill="#38bdf8"/><circle cx="42" cy="20" r="2.2" fill="#f472b6"/><circle cx="26" cy="6" r="2" fill="#22c55e"/></svg></div>
      <div className="cbox">
        <div className="cglow" />
        <div className="crank">Rank 1</div>
        <div className="ccrown"><Crown size={46} /></div>
        <div className="cname">{who.name}</div>
        <div className="cdesc">Overall Champion</div>
        <div className="cscore">{who.correct} / {polls} Correct · {who.secs.toFixed(1)}s</div>
        <div className="chint">Tap Anywhere To Close</div>
      </div>
    </div>
  )
}
