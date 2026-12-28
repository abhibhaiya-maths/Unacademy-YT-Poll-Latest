import { Component, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import logo from './logo.png'
import Lock from './Lock'
import UpdateBar, { UpdateChip } from './UpdateBar'
import { AddTime } from './TimerRing'
import type { UpdateInfo } from './UpdateBar'
import { ModeIcon, Trophy, Crown } from './Icons'
import HallOfFame, { type HofView } from './HallOfFame'
import ClassPicker from './ClassPicker'
import Analytics from './Analytics'
import ParticipantGlobe, { type Participant } from './ParticipantGlobe'
import AnswerHistory, { RespondentLookup, type History } from './AnswerHistory'
import TelegramPanel from './Telegram'
import Family, { FAMILY } from './Family'
import { fadeRef } from './scrollFade'
import { useNoDrag } from './overlay'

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
  second?: { count: number; rows: { rank: number; channelId: string; name: string; secs: number; from: string; to: string }[] }
  overall: { polls: number; board: { rank: number; key?: string; name: string; correct: number; polls: number; secs: number }[] }
  streaks?: Record<string, number>
  chat: { received: number; duplicates: number; reconnects: number }
  pollNo?: number
  hof?: HofView
}
type Group = { key: string; label: string; right: boolean; count: number; rows: { rank: number; channelId: string; name: string; secs: number; ans?: string }[] }
const OPTS = ['A', 'B', 'C', 'D']
const PAGE = 10 // first list tab: ranks 1-10; the next tab scrolls through 11-50
const LIST_MAX = 50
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

/** Poll-type tiles: big name, type, and the answer keys together in one row */
const TILE: Record<Mode, { name: string; type: string; keys: string[] }> = {
  single: { name: 'MCQ', type: 'Single Correct', keys: ['A', 'B', 'C', 'D'] },
  multi: { name: 'MCQ', type: 'Multiple Correct', keys: ['AC', 'BD'] },
  tf: { name: 'True / False', type: 'Quick Check', keys: ['True', 'False'] },
  int: { name: 'Integer', type: 'Type A Number', keys: ['1', '2', '3'] }
}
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
  const [page, setPage] = useState<0 | 1 | 2 | 3>(0) // results tab: 0 = Top 3, 1 = ranks 1-25, 2 = ranks 26-50, 3 = 2nd Try
  const [hofOpen, setHofOpen] = useState(true) // Hall of Fame opens after every sign-in, before the class
  const wasLocked = useRef(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const [answerHistory,setAnswerHistory] = useState<History|null>(null)
  const [lookup,setLookup] = useState(false)
  const [tgOpen, setTgOpenRaw] = useState(() => { try { return sessionStorage.getItem('pv.tgOpen') === '1' } catch { return false } })
  // remembered for this run, so a page refresh (e.g. while the PDF engine starts) never throws the teacher out of the panel
  const setTgOpen = (v: boolean) => { try { if (v) sessionStorage.setItem('pv.tgOpen', '1'); else { sessionStorage.removeItem('pv.tgOpen'); sessionStorage.removeItem('pv.tgTab') } } catch { /* ignore */ } setTgOpenRaw(v) }
  const [famOpen, setFamOpen] = useState(false)
  const [switchAsk, setSwitchAsk] = useState(false)
  const ending = '' // (no automatic sending: the teacher taps Send in the Telegram panel)
  const closeApp = () => window.api.close()
  const endClassThen = (_label: string, then: () => void) => then()
  const historyRequest = useRef(0)
  // any full-panel overlay: the title bar must not swallow taps on its buttons (Windows drag area)
  useNoDrag(tgOpen || analyticsOpen || closeLeft !== null || switchAsk || lookup || !!answerHistory || !!celeb)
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
  useEffect(() => { document.documentElement.dataset.max = s?.maximized && !s?.locked ? '1' : '' }, [s?.maximized, s?.locked])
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
  // every new answer reveal starts on the correct group, Top 3
  useEffect(() => {
    setTab(null)
    setPage(0)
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
        // Top 3 stage: ask for the same room the 10-name list uses, so switching tabs never resizes the window
        const stage = root.querySelector<HTMLElement>('.v2stage')
        if (fitPage === 'revealed' && stage) height += Math.max(0, STAGE_H - stage.clientHeight)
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
  const info = MODES.find((m) => m.id === s.mode)
  const home = s.mode === null
  const intOk = /^[+\-\u2212]?\d{1,9}$/.test(intAns.trim())
  const groups = s.groups ?? []
  const grp = groups.find((g) => g.key === tab) ?? groups.find((g) => g.right) ?? null
  const wrongTab = !!grp && !grp.right
  const rows = grp?.rows ?? []
  const hasTop = !wrongTab && rows.length > 0
  // tab 0 = Top 3 stage, 1 = ranks 1-25, 2 = ranks 26-50 (opens right at 26)
  const second = s.second ?? { count: 0, rows: [] }
  const hasSecond = !wrongTab && second.count > 0
  const pg: 0 | 1 | 2 | 3 = page === 0 && !hasTop ? 1 : page === 2 && rows.length <= PAGE ? 1 : page === 3 && !hasSecond ? 1 : page
  const shown = pg === 2 ? rows.slice(PAGE, LIST_MAX) : rows.slice(0, PAGE)
  const pctOf = (n: number) => (s.total ? Math.round((n * 100) / s.total) : 0)
  // single / True-False: each answer has its own group, so the option row doubles as the group switcher
  const groupByBar = groups.length > 0 && groups.every((g) => s.bars.some((b) => b.key === g.key))
  const rightBar = s.bars.find((b) => b.right)

  return (
    <div ref={autoRoot} data-ph={s.phase} data-view={fitPage} className={'app v2' + (!s.maximized ? ' compact-auto' : '') + (big ? ' big' : '') + (s.phase === 'revealed' && view !== 'overall' && !home ? ' rv2' : '')}>
      {lookup && !answerHistory && s.phase === 'revealed' && <RespondentLookup onChoose={openHistory} onClose={()=>{historyRequest.current++;setLookup(false)}}/>}
      {answerHistory && s.phase === 'revealed' && <AnswerHistory data={answerHistory} onClose={closeHistory}/>}
      <header className="title">
        <img className="logo" src={s.brand?.logo ?? logo} alt="" />
        <span className="brandtx">
          <span className="name" title={s.brand?.name ?? 'Unacademy YT Poll'}>{s.brand?.name ?? 'Unacademy YT Poll'}</span>
          {!needsClass && activeGroup && <small className="bsub">{s.hof?.groups.find(g => g.id === activeGroup)?.label}{s.mode && view !== 'overall' && !hofOpen ? ` · Q${(s.pollNo ?? 0) + (s.phase === 'idle' ? 1 : 0)}` : ''}</small>}
          {needsClass && <small className="bsub">Choose Class</small>}
        </span>
        <span className="wgroup">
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
        </span>
        <button className="wbtn wclose" title="Close" onClick={() => { setAnalyticsOpen(false); closeAt.current = Date.now() + CLOSE_SECS * 1000; setCloseLeft(CLOSE_SECS) }}>✕</button>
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
          <div className="tools hof-tools">
            <button className="tool" onClick={() => setAnalyticsOpen(true)}><i aria-hidden>📊</i>Report</button>
            <button className="tool tg" onClick={() => setTgOpen(true)}><i aria-hidden>✈️</i>Telegram</button>
            {s.username && FAMILY[s.username] && <button className="tool fam" onClick={() => setFamOpen(true)}><i aria-hidden>💙</i>Join QR</button>}
          </div>
        } />
      ) : (<>
      {showLink && (
        <section className="link">
          <div className="lkrow">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste Live Link Here" spellCheck={false} disabled={connected || busy} />
            <button className="btn pastebtn" title="Paste The Copied Link" disabled={connected || busy} onClick={async () => { const t = await window.api.readClipboard(); if (t) setUrl(t) }}>Paste</button>
          </div>
          <div className="lkrow">
            <div className={'msg ' + dot}><i />{statusText(s.status, s.health)}</div>
            {connected || busy ? (
              <button className="btn" onClick={() => window.api.watchStop()}>Disconnect</button>
            ) : (
              <button className="btn primary" disabled={!url.trim()} onClick={() => window.api.watchStart(url)}>Connect</button>
            )}
          </div>
          <div className="who">
            <span className="wsign"><i className={'wdot ' + dot} aria-hidden />Signed In As <b>{s.user}</b></span>
            <button className={'linkbtn' + (signOutAsk ? ' danger' : '')} disabled={s.phase === 'running' || !!ending} onClick={() => { if (!signOutAsk) { setSignOutAsk(true); setTimeout(() => setSignOutAsk(false), 4000) } else void endClassThen('Sending Class Report…', () => window.api.logout()) }}>
              {signOutAsk ? 'Tap Again To Sign Out' : 'Sign Out'}
            </button>
          </div>
        </section>
      )}

      {!home && info && view !== 'overall' && (
        <div className="modebar">
          {s.phase !== 'running' && <button className="chip back" title="Change Poll Type" onClick={() => { setView('poll'); window.api.setMode(null) }}>‹ Types</button>}
          <span className={'mchip a-' + info.id}><i>{info.id === 'int' ? '123' : info.id === 'tf' ? 'T/F' : info.id === 'multi' ? 'AC' : 'A'}</i><b>{info.id === 'int' ? 'Integer Answer' : info.id === 'tf' ? 'True / False' : TILE[info.id].type}</b></span>
          <span className="spacer" />
          {s.phase === 'running' && <span className="livetag">● LIVE</span>}
        </div>
      )}

      {false && (
      <section className="chips">
        <span className="chiplabel">Timer</span>
        {DURS.map((d) => (
          <button key={d} className={'chip' + (!custom && dur === d ? ' on' : '')} onClick={() => { setDur(d); setCustom('') }}>
            {d}s
          </button>
        ))}
        <input className="chip custom" inputMode="numeric" placeholder="Custom" title="Type Your Own Seconds" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      </section>
      )}

      {view === 'overall' && s.phase !== 'running' ? (
        <section className="panel overall">
          <div className="oh">
            <span className="ohi" aria-hidden>🏆</span>
            <div>
              <div className="otitle">Overall Today</div>
              <div className="osub">{s.overall.polls} {s.overall.polls === 1 ? 'Poll' : 'Polls'} · Most Correct First</div>
            </div>
          </div>
          {s.overall.board.length > 0 && (
            <div className="otop3">
              {[s.overall.board[1], s.overall.board[0], s.overall.board[2]].map((r, i) => r ? (
                <button key={r.rank} className={'tc p' + r.rank} onClick={r.rank === 1 ? () => setCeleb({ name: r.name, correct: r.correct, secs: r.secs }) : undefined}>
                  <span className="av">{initial(r.name)}</span>
                  <b>{r.name}</b>
                  <span>{r.correct}/{s.overall.polls} · {r.secs.toFixed(1)}s</span>
                </button>
              ) : <span key={'e' + i} className="tc none" />)}
            </div>
          )}
          {s.overall.board.length === 0 ? (
            <div className="empty">
              <div className="emptyicon"><Trophy size={46} /></div>
              <div className="emptyh">Leaderboard Awaits Its First Champion</div>
              <div className="emptyp">Scores Appear Here Once You Reveal The Answer Of A Poll.</div>
            </div>
          ) : null}
          <ScrollList className="obody v2list">
            {s.overall.board.slice(3).map((r) => (
              <li key={r.rank} className={'r' + r.rank + (r.rank === 1 ? ' tap' : '')} title={r.rank === 1 ? 'Tap To Celebrate' : undefined} onClick={r.rank === 1 ? () => setCeleb({ name: r.name, correct: r.correct, secs: r.secs }) : undefined}>
                <b className="rk">{r.rank}</b>
                <span className="who"><span className="nm">{r.name}</span>{r.key && <Streak n={s.streaks?.[r.key]} />}</span>
                <em>{r.correct}/{s.overall.polls} · {r.secs.toFixed(1)}s</em>
              </li>
            ))}
          </ScrollList>
          <div className="tools">
            <button className="tool tg" disabled={s.overall.polls === 0} onClick={() => setTgOpen(true)}><i aria-hidden>✈️</i>Send</button>
            <button className="tool" onClick={() => setAnalyticsOpen(true)}><i aria-hidden>📊</i>Report</button>
            {s.username && FAMILY[s.username] && <button className="tool fam" onClick={() => setFamOpen(true)}><i aria-hidden>💙</i>Join QR</button>}
          </div>
          <button className="btn resetbtn" onClick={() => { if (confirmReset) { window.api.sessionReset(); setView('poll'); setConfirmReset(false) } else setConfirmReset(true) }}>
            {confirmReset ? 'Tap Again To Clear All Scores' : 'Reset Class Scores'}
          </button>
        </section>
      ) : home ? (
      <section className="panel home">
        <div className="homerow">
          <div className="homehead">Pick A Poll Type</div>
          {connected && <span className="livepill"><i />LIVE</span>}
        </div>
        <div className="cards">
          {MODES.map((m) => (
            <button key={m.id} className={'card a-' + m.id} onClick={() => window.api.setMode(m.id)} aria-label={m.title}>
              <span className="ctitle">{TILE[m.id].name}<small>{TILE[m.id].type}</small></span>
              <span className="ckeys">{TILE[m.id].keys.map((k) => <span key={k}>{k}</span>)}</span>
            </button>
          ))}
        </div>
        {s.overall.polls > 0 && (
          <button className="overcard" onClick={() => { setView('overall'); setConfirmReset(false) }}>
            <span className="oi" aria-hidden>🏆</span>
            <span className="ot"><b>Overall Today</b><small>{s.overall.polls} {s.overall.polls === 1 ? 'Poll' : 'Polls'}{s.overall.board[0] ? ' · ' + s.overall.board[0].name + ' Leads' : ''}</small></span>
            <span className="chip">Open</span>
          </button>
        )}
        {(!connected || s.health === 'unreadable') && <div className={'homenote ' + (connected ? 'bad' : 'off')}>{connected ? '⚠ Chat Cannot Be Read Right Now' : '● Live Chat Not Connected'}</div>}
      </section>
      ) : (
      <section className={'panel' + (s.mode === 'int' ? ' m-int' : '')}>
        {timesUp && s.phase === 'closed' && (
          <div className="timesup" onClick={() => setTimesUp(false)} title="Tap To Skip">
            <div className="turing"><span>Time’s<br />Up!</span></div>
            <div className="tufoot">{s.total} {s.total === 1 ? 'Answer' : 'Answers'}</div>
          </div>
        )}
        {s.phase === 'idle' && (<>
          {!connected && <div className="notconn" role="status">● Live Chat Not Connected</div>}
          {readyOpts(s.mode, s.bars).length > 0 && (
            <div className="optrows">
              {readyOpts(s.mode, s.bars).map((b) => (
                <div key={b.key} className={'optrow k-' + optKey(b.key)}>
                  <span className={'L' + (b.label.length > 2 ? ' wide' : '')}>{b.label}</span>
                  <span className="tr"><i /></span>
                  <span className="pc">0%</span>
                </div>
              ))}
            </div>
          )}
          <div className="timerbox">
            <span className="lbl">Timer</span>
            <div className="tmr">
              {DURS.map((d) => (
                <button key={d} className={'chip' + (!custom && dur === d ? ' on' : '')} onClick={() => { setDur(d); setCustom('') }}>{d}s</button>
              ))}
              <input className={'chip custom' + (custom ? ' on' : '')} inputMode="numeric" placeholder="Custom" title="Type Your Own Seconds" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            </div>
          </div>
          <button className="bigstart" disabled={!connected} onClick={() => window.api.pollStart(seconds)}>▶ Start Poll · {seconds}s</button>
        </>)}
        {s.phase === 'running' && (
          <div className="runbox v2run">
            <ParticipantGlobe people={s.participants ?? []} total={s.total} timer={{ endsAt: s.endsAt, totalMs: s.totalMs }} />
            <div className="v2count"><b>{s.total}</b><span>{s.total === 1 ? 'Answer' : 'Answers'}</span></div>
            <AnswerKeys mode={s.mode} />
            <Ribbon mode={s.mode} />
            <AddTime />
          </div>
        )}

        {s.phase === 'closed' && (
          <div className="v2done">
            <span className="mini">0</span>
            <div><b>{s.total} {s.total === 1 ? 'Answer' : 'Answers'}</b><span>Poll Closed</span></div>
          </div>
        )}
        {s.phase === 'closed' && (
          <div className={'v2pick' + (timesUp ? '' : ' go')}>
            <div className="tt"><i />{s.mode === 'multi' ? 'Select All Correct Options' : s.mode === 'int' ? 'Enter The Correct Answer' : 'Select The Correct Option'}</div>
            {(s.mode === 'single' || s.mode === 'multi') && (
              <div className="grid2">
                {OPTS.map((o) => {
                  const b = s.bars.find((x) => x.key === o)
                  const sel = picked.includes(o)
                  return (
                    <button key={o} className={'ans k-' + o + (sel ? ' sel' : '')} aria-pressed={s.mode === 'multi' ? sel : undefined}
                      onClick={() => s.mode === 'single' ? window.api.pollReveal(o) : setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]))}>
                      <span className="L">{o}</span>{sel && <span className="tick" aria-hidden>✓</span>}
                      <span className="pc">{b?.pct ?? 0}%</span><span className="cnt">{b?.count ?? 0} {(b?.count ?? 0) === 1 ? 'Student' : 'Students'}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {s.mode === 'multi' && (
              <button className="v2reveal" disabled={picked.length === 0} onClick={() => window.api.pollReveal([...picked].sort().join(','))}>
                Reveal {picked.length ? [...picked].sort().join(' + ') : 'Answer'}
              </button>
            )}
            {s.mode === 'tf' && (
              <div className="grid2">
                {(['TRUE', 'FALSE'] as const).map((k) => {
                  const b = s.bars.find((x) => x.key === k)
                  return (
                    <button key={k} className={'ans tf k-' + (k === 'TRUE' ? 'T' : 'F')} onClick={() => window.api.pollReveal(k)}>
                      <span className="L">{k === 'TRUE' ? '✓' : '✗'}</span>
                      <span className="tfl">{k === 'TRUE' ? 'True' : 'False'}</span>
                      <span className="pc">{b?.pct ?? 0}%</span><span className="cnt">{b?.count ?? 0} {(b?.count ?? 0) === 1 ? 'Student' : 'Students'}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {s.mode === 'int' && (<>
              {s.bars.length > 0 && (
                <div className="intlist">
                  {s.bars.slice(0, 4).map((b) => (
                    <button key={b.key} className="introw" title={'Reveal ' + b.label} onClick={() => window.api.pollReveal(b.key)}>
                      <b>{b.label}</b><span>{b.pct}%<small>· {b.count}</small></span>
                    </button>
                  ))}
                </div>
              )}
              <div className="introw">
                <input className="intin" inputMode="numeric" placeholder="Whole Number" value={intAns} onChange={(e) => setIntAns(e.target.value.slice(0, 11))} onKeyDown={(e) => { if (e.key === 'Enter' && intOk) window.api.pollReveal(intAns.trim()) }} />
                <button className="v2reveal" disabled={!intOk} onClick={() => window.api.pollReveal(intAns.trim())}>Reveal</button>
              </div>
            </>)}
          </div>
        )}

        {s.phase === 'revealed' && (
          <div className="v2board">
            <div className="v2cor">
              <span className={'L k-' + optKey(rightBar?.key ?? '') + ((s.correctLabel ?? '').length > 2 ? ' wide' : '')}>{s.correctLabel}</span>
              <b>Correct · {s.correctCount} {s.correctCount === 1 ? 'Student' : 'Students'}</b>
              <span className="pc">{pctOf(s.correctCount)}%</span>
              <button className="v2ico" title="Who Changed Their Answer?" aria-label="Who Changed Their Answer?" onClick={() => setLookup(true)}>🔍</button>
            </div>
            {s.bars.length > 0 && (
              <div className="v2dist" style={{ gridTemplateColumns: `repeat(${Math.min(4, s.bars.length)}, minmax(0, 1fr))` }}>
                {s.bars.slice(0, 4).map((b) => {
                  const g = groupByBar ? groups.find((x) => x.key === b.key) : undefined
                  return (
                    <button key={b.key} className={'d k-' + optKey(b.key) + (b.right ? ' ok' : '') + (g && grp?.key === g.key ? ' on' : '')} disabled={!g}
                      title={g ? (g.right ? 'Students Who Answered Correctly' : 'Students Who Picked ' + g.label) : undefined}
                      onClick={() => { if (g) { setTab(g.key); setPage(g.right ? 0 : 1) } }}>
                      <i /><span className="dl">{b.label}</span> {b.pct}%
                    </button>
                  )
                })}
              </div>
            )}
            {!groupByBar && groups.length > 1 && (
              <div className="v2gsw" role="tablist">
                {groups.map((g) => (
                  <button key={g.key} role="tab" aria-selected={grp?.key === g.key} className={(g.right ? 'ok' : 'bad') + (grp?.key === g.key ? ' on' : '')} onClick={() => { setTab(g.key); setPage(g.right ? 0 : 1) }}>
                    {g.right ? '✓' : '✗'} {g.label} <b>{g.count}</b>
                  </button>
                ))}
              </div>
            )}
            {wrongTab && <div className="v2wrong">{grp!.count} {grp!.count === 1 ? 'Student' : 'Students'} {grp!.key === 'WRONG' ? 'Answered Wrong' : 'Picked ' + grp!.label}</div>}
            <div className={'v2tabs' + (wrongTab ? ' two' : hasSecond ? ' four' : '')} role="tablist">
              {!wrongTab && <button role="tab" aria-selected={pg === 0} className={pg === 0 ? 'on' : ''} disabled={!hasTop} onClick={() => setPage(0)}>🏆 Top 3</button>}
              <button role="tab" aria-selected={pg === 1} className={pg === 1 ? 'on' : ''} onClick={() => setPage(1)}>1–{PAGE}</button>
              <button role="tab" aria-selected={pg === 2} className={pg === 2 ? 'on' : ''} disabled={rows.length <= PAGE} onClick={() => setPage(2)}>{PAGE + 1}–{LIST_MAX}</button>
              {hasSecond && <button role="tab" aria-selected={pg === 3} className={'two' + (pg === 3 ? ' on' : '')} title="Right On The 2nd Try: Changed Once, Wrong → Correct" onClick={() => setPage(3)}>🔁 2nd<span className="n">{second.count}</span></button>}
            </div>
            {pg === 3 ? (<>
              <ScrollList className="blist v2list second" key="second">
                {second.rows.map((r) => (
                  <li key={r.rank} className={'r' + r.rank}>
                    <b className="rk">{r.rank}</b>
                    <span className="who"><button className="ahlink nm" title="Tap To See Answer History" onClick={() => openHistory(r.channelId)}>{r.name}</button></span>
                    <span className="sw" aria-label={r.from + ' then ' + r.to}><s className={'k-' + optKey(labelKey(r.from))}>{r.from}</s>→<i>{r.to}</i></span>
                    <em>{r.secs.toFixed(1)}s</em>
                  </li>
                ))}
              </ScrollList>
            </>) : pg === 0 ? (
              <Podium key={(s.pollNo ?? 0) + ':' + (s.correct ?? '')} rows={rows.slice(0, 3)} onPick={openHistory} />
            ) : (<>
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
              <ScrollList className={'blist v2list' + (wrongTab ? ' wrong' : '')} key={(grp?.key ?? '') + ':' + pg}>
                {shown.map((r) =>
                  wrongTab ? (
                    <li key={r.rank}>
                      <b className="rk">{r.rank}</b>
                      <span className="who"><button className="ahlink nm" title="Tap To See Answer History" onClick={() => openHistory(r.channelId)}>{r.name}</button></span>
                      <em>{r.ans ? <span className="ans">{r.ans}</span> : null}{r.secs.toFixed(1)}s</em>
                    </li>
                  ) : (
                    <li key={r.rank} className={'r' + r.rank}>
                      <b className="rk">{r.rank}</b>
                      <span className="who"><button className="ahlink nm" title="Tap To See Answer History" onClick={() => openHistory(r.channelId)}>{r.name}</button><Streak n={s.streaks?.[r.channelId]} /></span>
                      <em>{r.secs.toFixed(1)}s</em>
                    </li>
                  )
                )}
              </ScrollList>
            </>)}
            {grp && grp.count > grp.rows.length && <div className="morenote">+{grp.count - grp.rows.length} More In Save Results</div>}
          </div>
        )}
      </section>
      )}

      {view === 'overall' && s.phase !== 'running' ? (
      <footer className="actions two">
        <button className="btn" onClick={() => setView('poll')}>‹ Back To Poll</button>
        <button className="btn" title="Save All Answers As A Spreadsheet File (Opens In Excel / Google Sheets)" disabled={s.total === 0} onClick={() => window.api.csv()}>Save</button>
      </footer>
      ) : home ? (
      s.total > 0 ? <footer className="actions one"><button className="btn" title="Save All Answers As A Spreadsheet File (Opens In Excel / Google Sheets)" onClick={() => window.api.csv()}>Save Last Poll Results</button></footer> : null
      ) : s.phase === 'revealed' ? (
      <footer className="actions three">
        <button className="btn go" onClick={() => window.api.pollReset()}>▶ Next Poll</button>
        <button className="btn" disabled={s.overall.polls === 0} onClick={() => { setView('overall'); setConfirmReset(false) }}>🏆 Overall</button>
        <button className="btn" title="Save All Answers As A Spreadsheet File (Opens In Excel / Google Sheets)" disabled={s.total === 0} onClick={() => window.api.csv()}>Save</button>
      </footer>
      ) : (
      <footer className="actions three">
        <button className={'btn' + (s.phase === 'running' ? ' stop' : '')} disabled={s.phase !== 'running'} onClick={() => window.api.pollEnd()}>{s.phase === 'running' ? '■ End Poll' : 'End Poll'}</button>
        <button className="btn" disabled={s.phase !== 'closed'} onClick={() => window.api.pollReset()}>New Poll</button>
        {s.phase === 'idle'
          ? <button className="btn" disabled={s.overall.polls === 0} onClick={() => { setView('overall'); setConfirmReset(false) }}>🏆 Overall</button>
          : <button className="btn" title="Save All Answers As A Spreadsheet File (Opens In Excel / Google Sheets)" disabled={s.total === 0 || s.phase === 'running'} onClick={() => window.api.csv()}>Save</button>}
      </footer>
      )}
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
      {tgOpen && !needsClass && <PanelGuard onClose={() => setTgOpen(false)}><TelegramPanel onClose={() => setTgOpen(false)} /></PanelGuard>}
      {famOpen && s.username && <PanelGuard onClose={() => setFamOpen(false)}><Family user={s.username} onClose={() => setFamOpen(false)} /></PanelGuard>}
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

/** What students type, per poll type (one short line under the keys while the timer runs). */
const TYPE_WHAT: Record<Mode, string> = {
  single: 'Type In Live Chat',
  multi: 'Type All Correct, e.g. AC',
  tf: 'Type True or False',
  int: 'Type The Number'
}
const KEY_COLOUR: Record<string, string> = { A: 'A', B: 'B', C: 'C', D: 'D', True: 'B', False: 'D', '123': 'C' }
/** The keys students type in live chat, shown big while the timer runs (no live percentages). */
function AnswerKeys({ mode }: { mode: Mode | null }) {
  const keys = mode === 'tf' ? ['True', 'False'] : mode === 'int' ? ['123'] : OPTS
  return (
    <div className="v2keys" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` }} aria-hidden>
      {keys.map((k) => <span key={k} className={'key k-' + KEY_COLOUR[k]}>{k}</span>)}
    </div>
  )
}
/** a shown answer label back to its key (True / False → TRUE / FALSE) */
const labelKey = (l: string) => (l === 'True' ? 'TRUE' : l === 'False' ? 'FALSE' : l)
/** Yellow ribbon under the keys: what to type, and that one answer is enough (scrolls slowly; still when reduced motion). */
function Ribbon({ mode }: { mode: Mode | null }) {
  const what = mode === 'tf' ? 'TYPE TRUE OR FALSE IN LIVE CHAT' : mode === 'int' ? 'TYPE THE NUMBER IN LIVE CHAT' : mode === 'multi' ? 'TYPE ALL CORRECT OPTIONS (E.G. AC) IN LIVE CHAT' : 'TYPE A, B, C OR D IN LIVE CHAT'
  const item = <><span>💬 {what}</span><i>●</i><span>🔒 ONE ANSWER IS ENOUGH — RESULT AFTER TIME UP</span><i>●</i></>
  return <div className="ribbon" aria-label={what}><div className="tk">{item}{item}</div></div>
}
/** The options shown before the poll starts (all at 0%): the engine's list, or the poll type's own keys. */
const readyOpts = (mode: Mode | null, bars: { key: string; label: string }[]) =>
  bars.length ? bars : mode === 'tf' ? [{ key: 'TRUE', label: 'True' }, { key: 'FALSE', label: 'False' }] : mode === 'single' || mode === 'multi' ? OPTS.map((o) => ({ key: o, label: o })) : []
/** Keeps a panel's own error inside the panel: the rest of the app keeps working and the panel can be reopened. */
class PanelGuard extends Component<{ onClose: () => void; children: ReactNode }, { err: boolean }> {
  state = { err: false }
  static getDerivedStateFromError() { return { err: true } }
  componentDidCatch(e: unknown) { console.error('panel error', e) }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="tgshade"><section className="tgpanel guard">
        <b>Something Went Wrong Here</b>
        <button className="btn" onClick={() => { this.setState({ err: false }) }}>Try Again</button>
        <button className="btn" onClick={this.props.onClose}>Close</button>
      </section></div>
    )
  }
}
const optKey = (k: string) => (/^[A-D]$/.test(k) ? k : k === 'TRUE' ? 'T' : k === 'FALSE' ? 'F' : 'n')

/** The Top 3 height the window asks for: the same room a list of 10 names takes, so switching tabs never resizes the window. */
const STAGE_H = 236
const BURST_COLOURS = ['#FFC93C', '#3D8BFF', '#1DB873', '#FF9F1C', '#F2557E', '#FFFFFF']
// built once per reveal: pieces that settle around the edges (never on the names) + a short burst from the winner
const makeStageConfetti = () => {
  let seed = 7
  const r = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const rest = Array.from({ length: 40 }, (_, i) => {
    const zone = i % 4
    const x = zone === 0 ? r() * 7 : zone === 1 ? 93 + r() * 6 : zone === 2 ? 4 + r() * 92 : 18 + r() * 64
    const y = zone === 2 ? r() * 9 : zone === 3 ? 90 + r() * 7 : 12 + r() * 62
    return { x, y, rot: (r() * 360) | 0, c: BURST_COLOURS[i % BURST_COLOURS.length], round: i % 5 === 0, delay: r() * 0.5 }
  })
  const burst = Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2 + r() * 0.3, d = 90 + r() * 90
    return { dx: Math.cos(a) * d, dy: Math.sin(a) * d * 0.8, rot: (r() * 540) | 0, c: BURST_COLOURS[i % BURST_COLOURS.length] }
  })
  return { rest, burst }
}
const initial = (name: string) => (Array.from(name.trim())[0] ?? '?').toUpperCase()

/** Top 3 celebration: medals drop in 3 → 2 → 1, slow golden rays behind the winner, confetti settles at the edges. */
function Podium({ rows, onPick }: { rows: { rank: number; channelId: string; name: string; secs: number }[]; onPick: (id: string) => void }) {
  const [bits] = useState(makeStageConfetti)
  const slots = [rows[1], rows[0], rows[2]] // left #2 · centre #1 · right #3
  return (
    <div className="v2stage">
      <div className="spot" /><div className="rays" /><div className="floor" />
      <div className="conf" aria-hidden>
        {bits.rest.map((b, i) => <i key={i} className={b.round ? 'o' : ''} style={{ left: b.x + '%', top: b.y + '%', background: b.c, '--r': b.rot + 'deg', animationDelay: b.delay + 's' } as CSSProperties} />)}
        {bits.burst.map((b, i) => <b key={i} style={{ background: b.c, '--dx': b.dx + 'px', '--dy': b.dy + 'px', '--r': b.rot + 'deg' } as CSSProperties} />)}
      </div>
      <div className="pod">
        {slots.map((r, i) => r ? (
          <button key={r.rank} className={'medal p' + r.rank} onClick={() => onPick(r.channelId)} title="Tap To See Answer History">
            {r.rank === 1 ? <span className="crown" aria-hidden><Crown size={30} /></span> : <span className="ribbon" aria-hidden />}
            <span className="ring"><b>{initial(r.name)}</b><span className="no">{r.rank}</span></span>
            <span className="mn">{r.name}</span>
            <span className="tm">{r.secs.toFixed(1)}s</span>
          </button>
        ) : <span key={'e' + i} className="medal none" />)}
      </div>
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
