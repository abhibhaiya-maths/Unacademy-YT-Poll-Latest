import { app, BrowserWindow, ipcMain, dialog, nativeImage, screen, shell, clipboard } from 'electron'
import { buildCard, caption as tgCaption, pngBytes } from '../core/dailyCard.ts'
import { cohortLabel } from '../core/cohorts.ts'
import { join } from 'path'
import { randomUUID } from 'node:crypto'
import { hostname, release as osRelease } from 'node:os'
import { AnalyticsTracker, selectValues, METRICS } from '../core/analytics.ts'
import { AnalyticsStore } from '../core/analyticsStore.ts'
import { writeFileSync, readFileSync, mkdirSync, rmSync, renameSync } from 'fs'
import { ChatWatcher } from '../core/watcher.ts'
import { parseVideoId } from '../core/url.ts'
import { PollEngine } from '../core/engine.ts'
import { Session } from '../core/session.ts'
import { HofSync } from '../core/hofSync.ts'
import { CloudAuth, normUsername } from '../core/cloudAuth.ts'
import { Licence } from '../core/licence.ts'
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.ts'
import { normalizeCorrect, labelFor } from '../core/answers.ts'
import type { Mode, WatcherStatus } from '../core/types.ts'
import { extendPoll } from '../core/timer.ts'
import { cleanBrand, lookupBrand, brandLookupGate, olderThan, type Brand } from '../core/brand.ts'
import { buildMailto, CONTACT_EMAIL, INSTAGRAM_URL } from '../core/contact.ts'
import { initUpdater, type UpdateInfo } from './updater.ts'
import { guardIpc, lockDownWebContents, singleInstance } from './security.ts'
import { setupNotes } from './notes.ts'
import { bottomRight, fitSize, resizeAtAnchor, clampRect, FIT_WIDTH, COMPACT_WIDTH, UI_ZOOM, MIN_PANEL_WIDTH, MIN_PANEL_HEIGHT, MIN_HISTORY_HEIGHT, type FitView } from '../core/windowGeometry.ts'

const ICON = join(__dirname, '../../build/icon.png')
let win: BrowserWindow | null = null
let bubble: BrowserWindow | null = null // small floating icon shown while the panel is collapsed
let collapsed = false
let resizing: { cx: number; cy: number; w: number; h: number; x: number; y: number } | null = null
const BUBBLE = 96
const BOARD_MAX = 50 // students listed per answer group (first 25 shown, a 'Show More' arrow reveals 26-50)
// Compact sizes: sign-in is a small card, the poll panel is a slim strip (bigger on request; the grip / maximize still work)
// the teacher's zoom (Ctrl + / Ctrl -); starts at the compact UI_ZOOM and is kept across page loads
let uiZoom = UI_ZOOM
const zs = (n: number) => Math.round(n * uiZoom)
const LOGIN_BASE = { w: COMPACT_WIDTH, h: 432 }
const SUB_BASE = { w: COMPACT_WIDTH, h: 610 }
const LOGIN_SIZE = { get w() { return zs(LOGIN_BASE.w) }, get h() { return zs(LOGIN_BASE.h) } }
const SUB_SIZE = { get w() { return zs(SUB_BASE.w) }, get h() { return zs(SUB_BASE.h) } }
let fitView: FitView | null = null
let manualFit = false // manual resize wins until a different screen is opened
let teacherSized = false // once the teacher drags the resizer, their width AND height stay on every screen (double-tap the grip = auto size again)
let sizeEpoch = 0
let windowMoving = false // true while the teacher drags the panel: auto-size waits, so the drag never stutters
let windowMovingTimer: ReturnType<typeof setTimeout> | null = null
let selfMoveUntil = 0 // our own setBounds also fires 'move'; that must not count as the teacher dragging
let pendingFit: { view: FitView; height: number; width: number } | null = null // a fit that arrived mid-drag, applied when the drag ends
let teacherH = 0 // the height the teacher chose with the resizer (results screens may grow past it, never below)
let userResizing = false
/** Where the teacher put the panel (its top-right corner). Every grow / shrink starts from here, so after a
 * big screen pushed the panel up (no room below), the next smaller screen sits exactly here again. */
let home: { right: number; top: number } | null = null
function setHome() { if (win && !win.isDestroyed() && !win.isMaximized()) { const b = win.getBounds(); home = { right: b.x + b.width, top: b.y } } }
function fromHome(b: Electron.Rectangle): Electron.Rectangle {
  return home ? { x: home.right - b.width, y: home.top, width: b.width, height: b.height } : b
}
const TALL_VIEWS = new Set<string>(['revealed', 'overall'])
function setBoundsSelf(next: Electron.Rectangle) {
  if (!win || win.isDestroyed()) return
  selfMoveUntil = Date.now() + 400
  win.setBounds(next)
}
function applyFit(view: FitView, height: number, measuredWidth: number) {
  if (!win || win.isDestroyed() || !unlocked() || win.isMaximized() || resizing) return
  const b = win.getBounds(), wa = screen.getDisplayMatching(b).workArea
  const changedView = fitView !== view
  if (changedView) {
    // A manually chosen width survives navigation; only height is re-fitted.
    if (manualFit && fitView !== null) fitWidth = b.width
    fitView = view; manualFit = false
    win.setMinimumSize(MIN_WIN_W, MIN_WIN_H)
  }
  const zoom = win.webContents.getZoomFactor()
  if (teacherSized) {
    // The teacher's size wins, with one exception: the results / Overall screens always get room for
    // 10 names. They grow (keeping the teacher's width) and go back to the teacher's height afterwards.
    const base = teacherH || b.height
    const fit = fitSize(wa, view, height, zoom, b.width).height
    // results / Overall may grow past the teacher's height; every other screen uses the teacher's height as
    // a maximum and shrinks to its content, so there is never an empty band under the buttons
    const h = TALL_VIEWS.has(view) ? Math.max(base, fit) : Math.min(base, fit)
    const nb = resizeAtAnchor(wa, fromHome(b), { width: b.width, height: h })
    if (Math.abs(b.height - nb.height) > 2 || Math.abs(b.y - nb.y) > 2 || Math.abs(b.x - nb.x) > 2) setBoundsSelf(nb)
    return
  }
  if (manualFit) return
  void measuredWidth
  const size = fitSize(wa, view, height, zoom, fitWidth ?? Math.round(COMPACT_WIDTH * zoom)) // one steady width (300) on every screen; long names shorten with …
  const next = resizeAtAnchor(wa, fromHome(b), size)
  // Keep the panel steady on screen (and in OBS): inside one screen it may grow, but it only shrinks
  // for a real change (>= 48 DIP) and never while a poll is running.
  const shrink = b.height - next.height
  if (!changedView && shrink > 0 && (shrink < 48 || view === 'running')) return
  // tolerance on both sides: Windows display scaling (125 % / 150 %) rounds a 300-wide window to 299/301
  if (Math.abs(b.height - next.height) > 2 || Math.abs(b.width - next.width) > 2 || Math.abs(b.y - next.y) > 2) setBoundsSelf(next)
}
const MIN_WIN_W = 180 // smallest window the teacher may drag to; below ~250 the content scrolls instead of squeezing
const MIN_WIN_H = 140
let fitWidth: number | null = null
let updateInfo: UpdateInfo = { state: 'none' }
let updater: ReturnType<typeof initUpdater> | null = null
let sizedFor: 'login' | 'app' | null = null
let bubbleMoving = false
let bubbleDrag: { sx: number; sy: number; x: number; y: number; moved: boolean } | null = null
let bubbleDragTimeout: ReturnType<typeof setTimeout> | null = null
let bubblePos: { x: number; y: number } | null = null // where the teacher last left the floating icon
const WEB = { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }

const engine = new PollEngine()
const session = new Session()
let pollNo = 0
let status: WatcherStatus = { state: 'idle' }
let phase: 'idle' | 'running' | 'closed' | 'revealed' = 'idle'
let mode: Mode | null = null
let correct: string | null = null
let endsAt = 0
let totalMs = 0 // length of the running poll incl. any time added (the countdown ring is drawn against it)
let timer: NodeJS.Timeout | null = null
let dirty = false

// Class scores live only while the app is open: closing the app (or starting a different class link) starts a fresh leaderboard.
let lastVideoId = ''

// Login lock: nothing in the app works (or is shown) until the SERVER says this teacher is active.
// Owner's decision: the password is asked EVERY time the app opens. Nothing is remembered on disk
// (the store below keeps no token), so closing the app = signed out.
const tokFile = () => join(app.getPath('userData'), 'session.bin')
const cloud = new CloudAuth({
  url: SUPABASE_URL,
  key: SUPABASE_PUBLISHABLE_KEY,
  fetch: (url, init) => fetch(url, init) as any,
  store: { load: () => null, save: () => {} }
})
const licence = new Licence(cloud, { mono: () => performance.now(), wall: () => Date.now() })
// Hall of Fame: class summaries saved on this computer first, then synced to the teacher's account
const hofDir = () => join(app.getPath('userData'), 'hall-of-fame')
const hof = new HofSync({
  load: (f) => JSON.parse(readFileSync(join(hofDir(), f), 'utf8')),
  save: (f, d) => {
    mkdirSync(hofDir(), { recursive: true })
    const tmp = join(hofDir(), f + '.tmp')
    writeFileSync(tmp, JSON.stringify(d), 'utf8')
    renameSync(tmp, join(hofDir(), f)) // never leaves a half-written file behind
  },
  rpc: (name, body) => cloud.rpc(name, body),
  now: () => Date.now()
})
let hofTimer: NodeJS.Timeout | null = null
/** Upload soon (a few seconds after the last change, so several quick reveals become one upload). */
function hofSoon() {
  if (hofTimer) clearTimeout(hofTimer)
  hofTimer = setTimeout(() => {
    hofTimer = null
    void hof.flush().finally(() => (dirty = true))
  }, 4000)
}
async function hofSync() {
  await hof.flush()
  await hof.pull()
  dirty = true
}
let resuming = false
let adminOut = false // the admin logged this board out: the login screen says so

// ---------- boards (v1.24): which smart boards an educator's app runs on (admin panel only)
// A random id kept on this computer + its Windows name go with the 2-minute check. Purely extra:
// any failure (offline, old server, anything) is ignored and never touches the poll.
let boardKeyCache = ''
function boardKey(): string {
  if (boardKeyCache) return boardKeyCache
  const f = join(app.getPath('userData'), 'board.json')
  try {
    const k = String(JSON.parse(readFileSync(f, 'utf8'))?.k ?? '')
    if (/^[A-Za-z0-9-]{16,64}$/.test(k)) return (boardKeyCache = k)
  } catch { /* first run on this computer */ }
  const k = randomUUID()
  try { mkdirSync(app.getPath('userData'), { recursive: true }); writeFileSync(f, JSON.stringify({ k }), 'utf8') } catch { /* still works for this run */ }
  return (boardKeyCache = k)
}
let boardBusy = false
/** tell the server this board is in use; true = the admin logged this login out */
async function boardPing(kind: 'ping' | 'blocked'): Promise<boolean> {
  if (boardBusy && kind === 'ping') return false
  boardBusy = true
  try {
    const name = (() => { try { return hostname().slice(0, 64) } catch { return '' } })()
    const sys = process.platform === 'win32' ? 'Windows ' + osRelease() : process.platform + ' ' + osRelease()
    const r = await Promise.race([
      cloud.rpc('device_ping', { p_key: boardKey(), p_name: name, p_version: app.getVersion(), p_os: sys, p_kind: kind }),
      new Promise<null>((res) => setTimeout(() => res(null), 10_000))
    ])
    return !!(r && typeof r === 'object' && r.ok && r.body && r.body.logout === true)
  } catch {
    return false
  } finally {
    boardBusy = false
  }
}
/** the admin logged this board out: end everything safely and show the login screen */
async function adminLogoutHere() {
  try {
    if (phase === 'running') closePoll()
    finishAnalytics()
    watcher.stop()
    wipeClass()
    await Promise.race([hof.flush(), new Promise((r) => setTimeout(r, 3000))])
  } catch { /* never stop the sign-out */ }
  hof.setUser('')
  licence.logout()
  activeUser = ''
  adminOut = true
  if (collapsed) expand()
  push()
}
let activeUser = '' // who the current class data belongs to
let analytics: AnalyticsTracker | null = null
let analyticsPoll = 0
let analyticsWindow: BrowserWindow | null = null
let analyticsSaveError = false
const analyticsStore = () => new AnalyticsStore(join(app.getPath('userData'), 'educator-analytics'))
function recordAnalytics() {
  if (analytics && analyticsPoll && phase !== 'idle') analytics.record(analyticsPoll, engine.results(), phase === 'revealed' ? correct : null)
}
function saveAnalytics(end = false) {
  if (!analytics || !activeUser) return
  try { recordAnalytics(); analyticsStore().save(activeUser, analytics.report(Date.now(), end ? 'ended' : 'active')); analyticsSaveError = false }
  catch { analyticsSaveError = true }
}
function finishAnalytics() { saveAnalytics(true); analytics = null; analyticsPoll = 0; if (analyticsWindow && !analyticsWindow.isDestroyed()) analyticsWindow.close() }
function startAnalytics(video: string) {
  if (!activeUser || !hof.activeGroup || analytics) return
  analytics = new AnalyticsTracker(randomUUID(), hof.activeGroup, video, Date.now()); analyticsPoll = 0; saveAnalytics()
}
function openPrivateAnalytics() {
  if (!unlocked() || !hof.activeGroup) return false
  if (analyticsWindow && !analyticsWindow.isDestroyed()) { analyticsWindow.show(); return true }
  const area = screen.getDisplayMatching(win?.getBounds() ?? screen.getPrimaryDisplay().bounds).workArea
  const w = analyticsWindow = new BrowserWindow({ ...bottomRight(area,{width:zs(COMPACT_WIDTH),height:Math.min(zs(560),Math.floor(area.height*.78))}),minWidth:zs(MIN_PANEL_WIDTH),minHeight:zs(MIN_PANEL_HEIGHT),show:false,alwaysOnTop:true,backgroundColor:'#0b1018',webPreferences:WEB,title:'Educator Analytics' })
  w.setContentProtection(true); w.once('ready-to-show',()=>{ if(!w.isDestroyed() && unlocked()) w.show() }); w.on('closed',()=>{if(analyticsWindow===w) analyticsWindow=null}); w.webContents.on('dom-ready',()=>{ if(!w.isDestroyed()) w.webContents.setZoomFactor(uiZoom) }); load(w,'analytics'); return true
}

// Only the USERNAME (not a secret) is remembered, so the login screen can pre-fill it.
const userFile = () => join(app.getPath('userData'), 'last-user.txt')
const lastUser = () => {
  try {
    const u = readFileSync(userFile(), 'utf8').trim()
    return /^[a-z0-9_]{3,24}$/.test(u) ? u : ''
  } catch {
    return ''
  }
}

// ---- Per-teacher brand (institute name + logo), set by the owner in the admin panel ----
// No brand = the normal Unacademy YT Poll name and logo. Looked up as soon as a username is typed;
// the last one is cached so it shows at once next time.
const DEFAULT_NAME = 'Unacademy YT Poll'
let brand: Brand | null = null
const brandGate = brandLookupGate()
const brandFile = () => join(app.getPath('userData'), 'brand.json')
function loadBrandCache() {
  try {
    brand = cleanBrand(JSON.parse(readFileSync(brandFile(), 'utf8')))
  } catch {
    brand = null
  }
}
function applyBrand() {
  for (const w of [win, bubble]) {
    if (!w || w.isDestroyed()) continue
    try {
      if (w === win) w.setTitle(brand?.name ?? DEFAULT_NAME)
      w.setIcon(brand?.logo ? nativeImage.createFromDataURL(brand.logo) : nativeImage.createFromPath(ICON))
    } catch {
      /* icon is cosmetic only */
    }
  }
}
function setBrand(b: Brand | null) {
  if (b?.name === brand?.name && b?.logo === brand?.logo) return
  brand = b
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    if (b) writeFileSync(brandFile(), JSON.stringify(b), 'utf8')
    else rmSync(brandFile(), { force: true })
  } catch {
    /* cache only */
  }
  applyBrand()
  push()
}
const brandFetch = (url: string, init?: any) => fetch(url, init) as any

// A very old copy can be switched off from the server (min_app_version, 004 SQL). Unknown / offline / not set up = allowed.
let outdated = false
async function checkMinVersion() {
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/min_app_version', {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: '{}'
    })
    if (r.ok) outdated = olderThan(app.getVersion(), await r.json())
  } catch {
    /* offline: do not block */
  }
  return outdated
}
const unlocked = () => licence.allowed() && !outdated

/** Stop everything the previous teacher was doing (chat, poll, scores). */
function wipeClass() {
  finishAnalytics()
  hof.endClass(session.toJSON())
  hofSoon()
  watcher.stop()
  if (timer) clearTimeout(timer)
  timer = null
  engine.stop()
  engine.clear()
  session.reset()
  pollNo = 0
  phase = 'idle'
  correct = null
  mode = null
  lastVideoId = ''
}

let lastHealth = 'ok'
const watcher = new ChatWatcher({
  fetch: (url, init) => fetch(url, init) as any,
  onMessage: (m) => {
    if (engine.ingest(m)) { dirty = true }
    hof.chat(m.channelId, m.name)
  },
  onStatus: (s) => {
    status = s
    dirty = true
  }
})

// 'unreadable' = YouTube replies but we cannot understand it; 'quiet' = connected but no message seen for a while
function chatHealth(): 'ok' | 'unreadable' | 'quiet' {
  if (status.state !== 'connected') return 'ok'
  const st = watcher.stats
  if (st.badPolls >= 3) return 'unreadable'
  if (st.received === 0 && st.polls >= 3 && Date.now() - st.startedAt > 60_000) return 'quiet'
  return 'ok'
}

function snapshot() {
  const snap = {
    status,
    mode,
    phase,
    correct,
    correctLabel: mode && correct ? labelFor(mode, correct) : null,
    endsAt,
    totalMs,
    total: engine.total(),
    participants: phase === 'running' ? engine.participants() : [],
    // while the poll is running NO per-option numbers leave this process, so students cannot copy the leading answer
    bars: mode && phase !== 'running' ? engine.bars(phase === 'revealed' ? correct : null) : [],
    maximized: !!win && !win.isDestroyed() && win.isMaximized(),
    board: phase === 'revealed' && correct ? engine.leaderboard(correct, BOARD_MAX) : [],
    correctCount: phase === 'revealed' && correct ? engine.correctCount(correct) : 0,
    // who picked what: correct AND wrong options, so the teacher can guide the students who went wrong
    groups: phase === 'revealed' && correct ? engine.groups(correct, BOARD_MAX) : [],
    // "2nd Try": changed once, wrong → correct (display only, never scored)
    second: phase === 'revealed' && correct ? engine.secondTry(correct, BOARD_MAX) : { count: 0, rows: [] },
    pollNo,
    overall: { polls: session.pollCount(), board: session.leaderboard(10) },
    // "🔥 3 in a row" badges: only after a reveal, never while a poll runs
    streaks: phase === 'running' ? {} : session.streaks(2),
    chat: watcher.stats,
    health: chatHealth(),
    update: updateInfo,
    brand,
    username: activeUser, // used only for account-specific extras (e.g. the owner's own QR codes)
    sizeEpoch,
    teacherSized,
    version: app.getVersion()
  }
  const who = cloud.current()
  if (unlocked()) return { ...snap, locked: false, lockWait: 0, lockBusy: false, lockStatus: '', user: who?.displayName ?? '', acc: licence.info(), hof: hof.view() }
  // locked: show nothing from the class
  return { ...snap, locked: true, lockWait: cloud.waitSecs(), lockBusy: resuming, lockUser: lastUser(), lockStatus: outdated ? 'outdated' : adminOut ? 'admin_logout' : licence.lockReason() || (who?.status ?? ''), user: '', status: { state: 'idle' } as typeof status, mode: null, phase: 'idle' as typeof phase, correct: null, correctLabel: null, total: 0, participants: [], bars: [], board: [], groups: [], second: { count: 0, rows: [] }, correctCount: 0, overall: { polls: 0, board: [] }, streaks: {} }
}
function fitWindow() {
  if (!win || win.isDestroyed()) return
  const want = unlocked() ? 'app' : 'login'
  if (want === sizedFor) return
  fitView = null; manualFit = false; fitWidth = null; teacherSized = false
  sizedFor = want
  win.setMinimumSize(MIN_WIN_W, MIN_WIN_H)
  if (win.isMaximized()) win.unmaximize()
  const b = win.getBounds()
  const wa = screen.getDisplayMatching(b).workArea
  // grow / shrink from the panel's own top-right corner (expands downward): it stays where the teacher put it
  win.setBounds(resizeAtAnchor(wa, b, want === 'login' ? { width: LOGIN_SIZE.w, height: LOGIN_SIZE.h } : { width: zs(COMPACT_WIDTH), height: zs(450) }))
}
let lastHiddenPush = 0
function push() {
  fitWindow()
  const snap: any = snapshot()
  if (win && !win.isDestroyed() && (!collapsed || Date.now() - lastHiddenPush > 1000)) {
    // while only the icon is visible, the hidden panel is updated at most once a second (less work = smoother drag)
    lastHiddenPush = Date.now()
    win.webContents.send('state', snap)
  }
  if (bubble && !bubble.isDestroyed() && collapsed && !bubbleMoving) {
    bubble.webContents.send('state', { phase: snap.phase, endsAt: snap.endsAt, status: snap.status, brand: snap.brand, native: process.platform === 'win32' })
  }
}
// batch UI updates (max ~4/sec) so heavy chat never freezes the panel
setInterval(() => {
  const h = chatHealth()
  if (h !== lastHealth) {
    lastHealth = h
    dirty = true
  }
  if (dirty) {
    dirty = false
    push()
  }
}, 250)

function closePoll() {
  if (timer) clearTimeout(timer)
  timer = null
  engine.stop()
  if (phase === 'running') phase = 'closed'
  saveAnalytics()
  push()
}

function load(w: BrowserWindow, hash: string) {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev) w.loadURL(dev + (hash ? '#' + hash : ''))
  else w.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function createWindow() {
  // first open: bottom-right corner of the main screen, easy to reach on a tall board (drag it anywhere afterwards)
  const wa = screen.getPrimaryDisplay().workArea
  const start = bottomRight(wa, { width: LOGIN_SIZE.w, height: LOGIN_SIZE.h })
  win = new BrowserWindow({
    ...start,
    minWidth: MIN_WIN_W,
    minHeight: MIN_WIN_H,
    frame: false,
    // transparent so the panel's rounded corners show the desktop behind them (nothing square outside the curve)
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    icon: nativeImage.createFromPath(ICON),
    webPreferences: WEB
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.on('page-title-updated', (e) => e.preventDefault()) // the title is the brand name, set by us
  sizedFor = 'login'
  setHome() // first home: the bottom-right corner it opened in
  win.on('maximize', push)
  win.on('unmaximize', () => { fitView = null; manualFit = false; fitWidth = null; push() })
  win.on('will-resize', () => { manualFit = true; teacherSized = true; userResizing = true })
  win.on('resized', () => { if (userResizing && win && !win.isDestroyed()) { teacherH = win.getBounds().height; setHome() } userResizing = false })
  // Native drag of the title bar: hold every programmatic resize until the window has been still for 350 ms.
  const movingNow = () => {
    if (Date.now() < selfMoveUntil) return // our own resize, not the teacher
    windowMoving = true
    if (windowMovingTimer) clearTimeout(windowMovingTimer)
    windowMovingTimer = setTimeout(() => {
      windowMoving = false
      setHome() // the teacher dropped the panel here: this is its home now
      const p = pendingFit; pendingFit = null
      if (p) applyFit(p.view, p.height, p.width) // nothing measured during the drag is lost
    }, 350)
  }
  win.on('will-move', movingNow)
  win.on('move', movingNow)
  // Ctrl + / Ctrl - / Ctrl 0 : make everything bigger or smaller
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return
    const z = win!.webContents.getZoomFactor()
    const set = (f: number) => { uiZoom = Math.min(1.8, Math.max(0.6, Math.round(f * 100) / 100)); win!.webContents.setZoomFactor(uiZoom); e.preventDefault() }
    if (input.key === '+' || input.key === '=') set(z + 0.1)
    else if (input.key === '-' || input.key === '_') set(z - 0.1)
    else if (input.key === '0') set(UI_ZOOM)
  })
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}) // no accidental pinch-zoom on a touch screen
  // compact size on every load (Chromium may reset zoom on navigation)
  const applyZoom = () => { if (win && !win.isDestroyed() && win.webContents.getZoomFactor() !== uiZoom) win.webContents.setZoomFactor(uiZoom) }
  win.webContents.on('dom-ready', applyZoom)
  win.webContents.on('did-navigate-in-page', applyZoom)
  macAllSpaces(win)
  load(win, '')
}

// macOS: the all-Spaces setting below resets the Dock icon to Electron's default a moment later, so re-apply ours
function dockIcon() {
  if (process.platform === 'darwin') app.dock?.setIcon(nativeImage.createFromPath(ICON))
}

// macOS: let our windows appear on top of other apps' full-screen Spaces (e.g. a full-screen browser)
function macAllSpaces(w: BrowserWindow) {
  if (process.platform !== 'darwin') return
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  w.setAlwaysOnTop(true, 'screen-saver', 1)
  app.dock?.show()
}

function createBubble() {
  bubble = new BrowserWindow({
    width: BUBBLE,
    height: BUBBLE,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false, // a double-tap or a drag to the screen edge must never maximize / snap the icon
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    focusable: false, // tapping the icon never pulls focus away from the app underneath
    alwaysOnTop: true,
    webPreferences: WEB
  })
  bubble.setAlwaysOnTop(true, 'screen-saver')
  macAllSpaces(bubble)
  load(bubble, 'bubble')
  nativeBubbleDrag(bubble)

}

/**
 * Windows: the icon is dragged by Windows itself (like any title bar), so it moves exactly with the pen /
 * finger / mouse with no app code in between: no stutter. A press that ends without moving = tap = open.
 * Windows tells us both moments directly: WM_NCLBUTTONDOWN (pressed) and WM_EXITSIZEMOVE / WM_NCLBUTTONUP (let go).
 */
function nativeBubbleDrag(b: BrowserWindow) {
  if (process.platform !== 'win32') return
  const WM_NCLBUTTONDOWN = 0x00a1, WM_NCLBUTTONUP = 0x00a2, WM_NCLBUTTONDBLCLK = 0x00a3, WM_EXITSIZEMOVE = 0x0232
  // Pen and touch on the drag area arrive as non-client POINTER messages, not as mouse clicks; without these a
  // finger / pen tap was never seen as "let go", so only the small ⤢ button could open the app.
  const WM_NCPOINTERDOWN = 0x0242, WM_NCPOINTERUP = 0x0243, WM_POINTERUP = 0x0247
  let press: { t: number; x: number; y: number } | null = null
  let safety: ReturnType<typeof setTimeout> | null = null
  const release = () => {
    if (!press || b.isDestroyed()) return
    const p = press
    press = null
    if (safety) clearTimeout(safety)
    bubbleMoving = false
    const [x, y] = b.getPosition()
    if (Math.hypot(x - p.x, y - p.y) < 6) { if (Date.now() - p.t < 1500) setImmediate(expand); return }
    // moved: keep it fully on screen and remember the spot
    const at = clampToScreen(x, y)
    if (at.x !== x || at.y !== y) b.setPosition(at.x, at.y)
    bubblePos = at
    push()
  }
  const pressed = () => {
    if (press && Date.now() - press.t < 2000) return // the same press reported twice (pointer + promoted mouse)
    const [x, y] = b.getPosition()
    press = { t: Date.now(), x, y }
    bubbleMoving = true
    if (safety) clearTimeout(safety)
    safety = setTimeout(() => { press = null; bubbleMoving = false }, 20_000)
  }
  b.hookWindowMessage(WM_NCLBUTTONDOWN, pressed)
  b.hookWindowMessage(WM_NCPOINTERDOWN, pressed)
  b.hookWindowMessage(WM_NCPOINTERUP, () => setImmediate(release))
  b.hookWindowMessage(WM_POINTERUP, () => setImmediate(release))
  b.hookWindowMessage(WM_EXITSIZEMOVE, () => setImmediate(release))
  b.hookWindowMessage(WM_NCLBUTTONUP, () => setImmediate(release))
  b.hookWindowMessage(WM_NCLBUTTONDBLCLK, () => { press = null; bubbleMoving = false; setImmediate(expand) })
  b.on('moved', () => setImmediate(release))
}

function clampToScreen(x: number, y: number) {
  const wa = screen.getDisplayNearestPoint({ x, y }).workArea
  return { x: Math.min(Math.max(x, wa.x), wa.x + wa.width - BUBBLE), y: Math.min(Math.max(y, wa.y), wa.y + wa.height - BUBBLE) }
}

function collapse() {
  if (collapsed || !win || !bubble) return
  collapsed = true
  if (analyticsWindow && !analyticsWindow.isDestroyed()) analyticsWindow.close()
  const b = win.getBounds()
  // the icon goes back where the teacher last left it; the first time, to the panel's own bottom-right corner
  const at = clampToScreen(bubblePos?.x ?? b.x + b.width - BUBBLE, bubblePos?.y ?? b.y + b.height - BUBBLE)
  bubble.setPosition(at.x, at.y)
  macAllSpaces(bubble)
  bubble.showInactive()
  bubble.setAlwaysOnTop(true, 'screen-saver')
  win.hide()
  push()
}

function expand() {
  if (!collapsed || !win || !bubble) return
  collapsed = false
  lastHiddenPush = 0
  bubbleDrag = null; bubbleMoving = false
  if (bubbleDragTimeout) clearTimeout(bubbleDragTimeout)
  const bb = bubble.getBounds()
  const area = screen.getDisplayMatching(bb).workArea
  bubble.hide()
  // the panel opens out of the icon (its bottom-right corner sits where the icon is), fully on screen;
  // that spot becomes the panel's home
  if (!win.isMaximized()) {
    const wb = win.getBounds()
    setBoundsSelf(clampRect(area, { x: bb.x + bb.width - wb.width, y: bb.y + bb.height - wb.height, width: wb.width, height: wb.height }))
    setHome()
  }
  macAllSpaces(win)
  win.show()
  win.setAlwaysOnTop(true, 'screen-saver')
  push()
}

// Other apps (e.g. a full-screen whiteboard) can push themselves above us, so keep re-claiming the top.
setInterval(() => {
  if (bubbleMoving) return // never touch the window stack while the icon is being dragged (this caused a stutter every 1.5 s)
  const w = collapsed ? bubble : win
  if (w && !w.isDestroyed() && w.isVisible()) {
    w.setAlwaysOnTop(true, 'screen-saver')
    w.moveTop()
  }
  dockIcon()
}, 1500)

const gotLock = singleInstance(() => {
  const t = collapsed ? bubble : win
  if (t && !t.isDestroyed()) {
    if (t.isMinimized()) t.restore()
    t.show()
  }
})
if (!gotLock) app.quit()

app.whenReady().then(() => {
  if (!gotLock) return
  guardIpc()
  lockDownWebContents()
  dockIcon()
  for (const ms of [300, 1000, 2500, 5000, 10000]) setTimeout(dockIcon, ms)
  app.on('activate', dockIcon)
  loadBrandCache()
  createWindow()
  createBubble()
  const keepOnScreen = () => {
    if (bubbleMoving) return
    // only pull things back if a screen change left them (partly) off-screen; otherwise they stay put
    if (collapsed && bubble && !bubble.isDestroyed()) {
      const b = bubble.getBounds()
      const at = clampToScreen(b.x, b.y)
      if (at.x !== b.x || at.y !== b.y) { bubble.setPosition(at.x, at.y); bubblePos = at }
    } else if (win && !win.isDestroyed() && !win.isMaximized()) {
      const b = win.getBounds(), next = clampRect(screen.getDisplayMatching(b).workArea, b)
      if (next.x !== b.x || next.y !== b.y || next.width !== b.width || next.height !== b.height) win.setBounds(next)
    }
  }
  screen.on('display-metrics-changed', keepOnScreen)
  screen.on('display-removed', keepOnScreen)
  applyBrand()
  void checkMinVersion().then(() => push())
  updater = initUpdater((u) => {
    updateInfo = u
    dirty = true
  })
  // Re-ask the server every 2 minutes; if the owner suspended this account (or it expired), lock at once.
  setInterval(async () => {
    if (!unlocked()) return
    await licence.tick()
    if (!unlocked()) {
      finishAnalytics()
      watcher.stop()
      closePoll()
    } else if (await boardPing('ping')) {
      await adminLogoutHere() // logged out from the admin panel
    }
    dirty = true
  }, 120_000)
  // every 30 s: add students who only wrote in chat; retry unsent classes (no internet earlier)
  setInterval(() => {
    if (!unlocked()) return
    saveAnalytics() // periodic checkpoint; no student identities are written
    if (hof.chatPending && hof.update(session.toJSON())) dirty = true
    if (hof.pendingCount > 0) void hof.flush().finally(() => (dirty = true))
  }, 30_000)
  try {
    rmSync(tokFile(), { force: true }) // remove a session saved by the earlier v1.14.0 build
  } catch {
    /* ignore */
  }
  ipcMain.handle('state', () => snapshot())
  ipcMain.handle('poll:respondents', (e, query: string, offset: number) => {
    if (e.sender !== win?.webContents || !unlocked() || phase !== 'revealed' || typeof query !== 'string' || !Number.isSafeInteger(offset) || offset < 0) return { rows: [], more: false }
    return engine.respondents(query.slice(0,60), offset)
  })
  ipcMain.handle('poll:history', (e, key: string) => {
    if (e.sender !== win?.webContents || !unlocked() || phase !== 'revealed' || typeof key !== 'string' || key.length > 256) return null
    return engine.history(key)
  })
  ipcMain.handle('watch:start', async (_e, url: string) => {
    if (!unlocked() || !hof.activeGroup) return
    watcher.stop()
    const vid = parseVideoId(String(url)) ?? ''
    if (phase === 'running' || phase === 'closed') {
      // The stream dropped / restarted in the middle of a poll: just reconnect. The poll, its answers,
      // the Overall scores and the Hall of Fame class all carry on (never split one poll across two classes).
      push()
      void watcher.start(String(url))
      return
    }
    if (vid && ((lastVideoId && vid !== lastVideoId) || hof.isNewClass(vid))) {
      // a different live class (or the same link on a new day): start a clean Overall leaderboard
      finishAnalytics()
      hof.endClass(session.toJSON())
      hofSoon()
      session.reset()
      pollNo = 0
      engine.clear()
      phase = 'idle'
      correct = null
      mode = null
    }
    if (vid) {
      lastVideoId = vid
      hof.startClass(vid, session.toJSON())
      startAnalytics(vid)
    }
    push()
    void watcher.start(String(url))
  })
  ipcMain.handle('watch:stop', () => watcher.stop())
  ipcMain.handle('poll:start', (_e, seconds: number) => {
    if (!unlocked() || !hof.activeGroup || status.state !== 'connected' || !lastVideoId || phase === 'running') return
    const s = Math.min(Math.max(Math.round(Number(seconds) || 0), 5), 600)
    if (timer) clearTimeout(timer)
    if (!mode) return
    engine.start(Date.now(), mode)
    pollNo++
    analyticsPoll = analytics?.startPoll() ?? 0
    correct = null
    phase = 'running'
    endsAt = Date.now() + s * 1000
    totalMs = s * 1000
    timer = setTimeout(closePoll, s * 1000)
    saveAnalytics()
    push()
  })
  ipcMain.handle('poll:end', () => closePoll())
  ipcMain.handle('poll:addTime', (_e, sec: number) => {
    if (!unlocked() || phase !== 'running') return false
    const n = extendPoll(endsAt, totalMs, sec, Date.now())
    if (!n) return false
    endsAt = n.endsAt
    totalMs = n.totalMs
    if (timer) clearTimeout(timer)
    timer = setTimeout(closePoll, Math.max(0, endsAt - Date.now()))
    push()
    return true
  })
  ipcMain.handle('mode:set', (_e, m: Mode | null) => {
    if (!unlocked() || !hof.activeGroup) return
    if (phase === 'running') return
    if (m !== null && !['single', 'multi', 'tf', 'int'].includes(m)) return
    closePoll()
    if (m) engine.setMode(m)
    else engine.clear()
    mode = m
    phase = 'idle'
    correct = null
    push()
  })
  ipcMain.handle('poll:reveal', (_e, input: string) => {
    if (!unlocked() || !hof.activeGroup || !lastVideoId || !['running', 'closed', 'revealed'].includes(phase)) return
    if (!mode) return
    const key = normalizeCorrect(mode, String(input))
    if (!key) return
    if (phase === 'running') closePoll()
    correct = key
    phase = 'revealed'
    session.record(pollNo, key, engine.results())
    saveAnalytics()
    if (hof.update(session.toJSON())) hofSoon()
    push()
  })
  ipcMain.handle('poll:reset', () => {
    closePoll()
    engine.clear()
    phase = 'idle'
    correct = null
    push()
  })
  ipcMain.handle('session:reset', () => {
    if (!unlocked()) return
    hof.freeze(session.toJSON())
    hofSoon()
    session.reset()
    pollNo = 0
    push()
  })
  ipcMain.handle('hof:selectGroup', (_e, id: string) => {
    if (!unlocked() || !hof.hasGroup(id) || phase === 'running' || phase === 'closed') return false
    if (id !== hof.activeGroup) {
      wipeClass() // persist the old group before clearing watcher, poll and session state
      hof.selectGroup(id)
    }
    push()
    return true
  })
  // ---- Telegram Daily Leaderboard card: ONE central bot, each teacher's own channel (set by the owner in the admin panel).
  // The app never has the bot token and never chooses where it goes: the "telegram-send" server function does.
  const tgOk = (e: Electron.IpcMainInvokeEvent) => unlocked() && !!activeUser && e.sender === win?.webContents
  // what was sent for THIS class (same teacher + class + live link): drives the green "Sent" state
  let tgSent: { key: string; at: number; polls: number } | null = null
  const tgKey = () => `${activeUser}|${hof.activeGroup}|${lastVideoId}`
  const sentInfo = () => (tgSent && tgSent.key === tgKey() ? { sentAt: tgSent.at, sentPolls: tgSent.polls } : { sentAt: 0, sentPolls: 0 })
  let tgChannel: { title: string; link: string; ok: boolean } | null = null
  const tgDate = () => {
    const d = new Date()
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleDateString('en-IN', { weekday: 'short' })
  }
  ipcMain.handle('tg:get', async (e) => {
    if (!tgOk(e)) return null
    const r = await cloud.rpc('my_telegram', {})
    if (r === 'offline') return { state: 'offline', title: tgChannel?.title ?? '', link: tgChannel?.link ?? '', ok: tgChannel?.ok ?? false, polls: session.pollCount(), ...sentInfo() }
    if (r === 'signedout' || !r.ok) return { state: r !== 'signedout' && r.status === 404 ? 'not_setup' : 'none', title: '', link: '', ok: false, polls: session.pollCount(), ...sentInfo() }
    const row = Array.isArray(r.body) ? r.body[0] : null
    tgChannel = row ? { title: String(row.title ?? '').slice(0, 128), link: String(row.link ?? '').slice(0, 80), ok: !!row.ok } : null
    return { state: tgChannel ? 'ready' : 'none', title: tgChannel?.title ?? '', link: tgChannel?.link ?? '', ok: tgChannel?.ok ?? false, polls: session.pollCount(), ...sentInfo() }
  })
  // Everything the page needs to draw the card (this class only; no channel IDs leave the main process)
  const cardData = () => {
    const sum = session.summary()
    const all = session.cardRows(100000)
    const fast = session.fastestCorrect()
    return buildCard({
      teacher: cloud.current()?.displayName || activeUser,
      link: tgChannel?.link ?? '',
      logo: brand?.logo ?? null,
      group: cohortLabel(hof.activeGroup!),
      date: tgDate(),
      polls: sum.polls, students: sum.students, accuracy: sum.accuracy,
      all, prev: hof.previousRanks(), fastest: fast
    })
  }
  ipcMain.handle('tg:data', (e) => (tgOk(e) && hof.activeGroup ? cardData() : null))
  // Class Notes / Giveaway PDFs: compressed in hidden windows, sent through the same server function
  setupNotes({
    owner: () => win,
    allowed: tgOk,
    preload: join(__dirname, '../preload/compress.js'),
    load: (w) => {
      const dev = process.env['ELECTRON_RENDERER_URL']
      if (dev) void w.loadURL(dev + '/compressor.html')
      else void w.loadFile(join(__dirname, '../renderer/compressor.html'))
    },
    assetDirs: () => [join(__dirname, '../renderer/pdfjs'), join(app.getAppPath(), 'node_modules/pdfjs-dist')],
    info: () => ({ group: hof.activeGroup ? cohortLabel(hof.activeGroup) : null, date: tgDate(), username: activeUser || null }),
    send: async ({ bytes, filename, caption }) => {
      const token = await cloud.freshToken()
      if (token === 'offline') return { ok: false, error: 'offline' }
      if (token === 'signedout') return { ok: false, error: 'not_signed_in' }
      const form = new FormData()
      form.append('caption', caption)
      form.append('filename', filename)
      form.append('document', new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' }), filename)
      try {
        const r = await fetch(SUPABASE_URL + '/functions/v1/telegram-send', {
          method: 'POST',
          headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token, 'x-pv-kind': 'doc' },
          body: form,
          signal: AbortSignal.timeout(180_000) // a 19 MB piece on slow internet
        })
        const b: any = await r.json().catch(() => null)
        if (r.ok && b?.ok) return { ok: true }
        return { ok: false, error: String(b?.error ?? (r.status === 404 ? 'not_setup' : r.status === 413 ? 'too_big' : 'telegram_failed')), wait: Number(b?.wait) || 0 }
      } catch (err: any) {
        return { ok: false, error: err?.name === 'TimeoutError' ? 'slow_upload' : 'offline' }
      }
    }
  })
  ipcMain.handle('tg:send', async (e, dataUrl: unknown) => {
    if (!tgOk(e)) return { ok: false, error: 'not_signed_in' }
    if (!hof.activeGroup || session.pollCount() === 0) return { ok: false, error: 'no_polls' }
    const png = pngBytes(dataUrl)
    if (!png) return { ok: false, error: 'bad_picture' }
    const token = await cloud.freshToken()
    if (token === 'offline') return { ok: false, error: 'offline' }
    if (token === 'signedout') return { ok: false, error: 'not_signed_in' }
    const d = cardData()
    const form = new FormData()
    form.append('caption', tgCaption({ teacher: d.teacher, group: d.group, date: d.date, polls: d.polls, students: d.students, champion: d.rows[0]?.name ?? null }))
    form.append('photo', new Blob([png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer], { type: 'image/png' }), 'daily-leaderboard.png')
    try {
      const r = await fetch(SUPABASE_URL + '/functions/v1/telegram-send', {
        method: 'POST',
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token },
        body: form,
        signal: AbortSignal.timeout(30000)
      })
      const b: any = await r.json().catch(() => null)
      if (r.ok && b?.ok) { tgSent = { key: tgKey(), at: Date.now(), polls: session.pollCount() }; return { ok: true, sentAt: tgSent.at } }
      return { ok: false, error: String(b?.error ?? (r.status === 404 ? 'not_setup' : 'telegram_failed')), wait: Number(b?.wait) || 0 }
    } catch {
      return { ok: false, error: 'offline' }
    }
  })
  ipcMain.handle('hof:hideGroup', (_e, id: string) => {
    if (!unlocked()) return false
    const ok = hof.hideGroup(id)
    push()
    return ok
  })
  ipcMain.handle('hof:addGroup', (_e, label: string) => {
    if (!unlocked()) return null
    const id = hof.addGroup(label)
    push()
    return id
  })
  ipcMain.handle('hof:refresh', async () => {
    if (!unlocked()) return false
    await hofSync()
    push()
    return true
  })
  ipcMain.handle('poll:csv', async () => {
    if (!unlocked()) return
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${hof.activeGroup ?? 'class'}-poll-results.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (!r.canceled && r.filePath) writeFileSync(r.filePath, '﻿' + engine.toCsv(correct), 'utf8')
  })
  ipcMain.handle('win:maxToggle', () => {
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    // transparent windows on Windows maximise by bounds; make sure the renderer always hears the new state
    setTimeout(() => { if (win && !win.isDestroyed()) { if (!win.isMaximized()) { fitView = null; manualFit = false; fitWidth = null } push() } }, 60)
  })
  // Measure the actual content; never call maximize for an automatic fit.
  ipcMain.on('win:fit', (e, view: FitView, height: number, measuredWidth = 0) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    if (!Object.hasOwn(FIT_WIDTH, view) || !Number.isFinite(height) || height < 1 || height > 100000) return
    if (windowMoving || resizing) { pendingFit = { view, height, width: Number(measuredWidth) || 0 }; return }
    applyFit(view, height, Number(measuredWidth) || 0)
  })
  ipcMain.on('win:resizeStart', (e, sx: number, sy: number) => {
    if (!win || e.sender !== win.webContents || win.isMaximized() || !Number.isFinite(sx) || !Number.isFinite(sy)) return
    const b = win.getBounds()
    resizing = { cx: sx, cy: sy, w: b.width, h: b.height, x: b.x, y: b.y }
    manualFit = true
    teacherSized = true
  })
  ipcMain.on('win:resizeMove', (e, sx: number, sy: number) => {
    if (!win || e.sender !== win.webContents || !resizing || !Number.isFinite(sx) || !Number.isFinite(sy)) return
    const wa = screen.getDisplayMatching(win.getBounds()).workArea
    const w = Math.min(Math.max(resizing.w + sx - resizing.cx, MIN_WIN_W), wa.width)
    const h = Math.min(Math.max(resizing.h + sy - resizing.cy, MIN_WIN_H), wa.height)
    win.setBounds(clampRect(wa, { x: resizing.x, y: resizing.y, width: Math.round(w), height: Math.round(h) }))
  })
  // Double-tap the resize grip: back to automatic size (300 wide, height fits each screen)
  ipcMain.on('win:autoSize', (e) => {
    if (e.sender !== win?.webContents) return
    teacherSized = false; manualFit = false; fitWidth = null; fitView = null; teacherH = 0; sizeEpoch++
    push()
  })
  ipcMain.on('win:resizeEnd', (e) => {
    if (e.sender !== win?.webContents) return
    resizing = null
    if (win && !win.isDestroyed()) teacherH = win.getBounds().height
    pendingFit = null
  })
  // Pointer input supports pen/touch/mouse across the entire bubble. Only bubble IPC is accepted.
  const resetDragWatchdog = () => {
    if (bubbleDragTimeout) clearTimeout(bubbleDragTimeout)
    bubbleDragTimeout = setTimeout(() => { bubbleDrag = null; bubbleMoving = false; push() }, 5000)
  }
  // Smooth bubble drag: while held, the main process follows the system pointer itself (~120 Hz) instead of
  // waiting for each renderer event to cross IPC. Pen and touch move the system pointer on Windows too;
  // if they ever do not, the renderer's own points (bubble:move) still drive it.
  let follow: ReturnType<typeof setInterval> | null = null
  let lastCursor = { x: NaN, y: NaN }, cursorStart = { x: 0, y: 0 }, cursorMovedAt = 0
  const stopFollow = () => { if (follow) clearInterval(follow); follow = null }
  const startFollow = () => {
    stopFollow()
    cursorStart = lastCursor = screen.getCursorScreenPoint()
    follow = setInterval(() => {
      if (!bubbleDrag || !bubble || bubble.isDestroyed()) return stopFollow()
      const c = screen.getCursorScreenPoint()
      if (c.x === lastCursor.x && c.y === lastCursor.y) return
      lastCursor = c
      cursorMovedAt = Date.now()
      moveBubble(bubbleDrag.sx + c.x - cursorStart.x, bubbleDrag.sy + c.y - cursorStart.y)
    }, 8)
  }
  const moveBubble = (sx: number, sy: number) => {
    if (!bubble || !bubbleDrag || !Number.isFinite(sx) || !Number.isFinite(sy)) return
    const dx = sx - bubbleDrag.sx, dy = sy - bubbleDrag.sy
    if (!bubbleDrag.moved && Math.hypot(dx, dy) < 6) return
    bubbleDrag.moved = true
    const at = clampToScreen(Math.round(bubbleDrag.x + dx), Math.round(bubbleDrag.y + dy))
    const [cx, cy] = bubble.getPosition()
    if (cx !== at.x || cy !== at.y) bubble.setBounds({ x: at.x, y: at.y, width: BUBBLE, height: BUBBLE }) // fixed size: no DPI drift while moving
  }
  ipcMain.on('bubble:down', (e, sx: number, sy: number) => {
    if (!collapsed || !bubble || e.sender !== bubble.webContents || !Number.isFinite(sx) || !Number.isFinite(sy)) return
    const [x, y] = bubble.getPosition()
    bubbleDrag = { sx, sy, x, y, moved: false }; bubbleMoving = true; resetDragWatchdog()
    startFollow()
  })
  ipcMain.on('bubble:move', (e, sx: number, sy: number) => {
    if (!collapsed || e.sender !== bubble?.webContents || !bubbleDrag) return
    if (Date.now() - cursorMovedAt > 60) moveBubble(sx, sy) // the system pointer is not moving: use the pen/touch points
    resetDragWatchdog()
  })
  ipcMain.on('bubble:up', (e, sx: number, sy: number, cancel: boolean) => {
    if (!collapsed || e.sender !== bubble?.webContents || !bubbleDrag) return
    stopFollow()
    if (!cancel && Date.now() - cursorMovedAt > 60) moveBubble(sx, sy)
    const tap = !cancel && !bubbleDrag.moved
    if (bubbleDrag.moved && bubble && !bubble.isDestroyed()) { const [x, y] = bubble.getPosition(); bubblePos = { x, y } }
    bubbleDrag = null; bubbleMoving = false
    if (bubbleDragTimeout) clearTimeout(bubbleDragTimeout)
    if (tap) expand(); else push()
  })
  ipcMain.handle('win:collapse', () => collapse())
  ipcMain.handle('win:expand', () => expand())
  ipcMain.handle('auth:login', async (_e, username: string, pw: string) => {
    const r = await licence.login(String(username ?? ''), String(pw ?? ''))
    if (r.r === 'ok' && r.access?.status === 'active' && (await checkMinVersion())) {
      // this copy is older than the owner allows: do not stay signed in; the update bar offers the new version
      await licence.release()
      licence.logout()
      push()
      return { r: 'ok', wait: 0, status: 'outdated' }
    }
    if (r.r === 'ok') {
      try {
        mkdirSync(app.getPath('userData'), { recursive: true })
        writeFileSync(userFile(), normUsername(String(username ?? '')), 'utf8')
      } catch {
        /* not important */
      }
    }
    if (r.r === 'ok') adminOut = false
    if (r.r === 'ok' && r.access?.status === 'active') {
      // this board shows up in the admin panel at once (not only after 2 minutes)
      void boardPing('ping').then((out) => { if (out) void adminLogoutHere() })
      // a different teacher on this board starts with a clean slate
      // A different teacher on this board starts with a clean slate. The SAME teacher signing in again
      // (e.g. after the internet came back) keeps the class, its link and the Overall scores.
      const who = normUsername(String(username ?? ''))
      if (activeUser !== who) {
        if (activeUser) wipeClass()
        activeUser = who
        hof.setUser(activeUser)
        hof.selectGroup(null) // the class picker opens, offering "Continue With <last class>"
      }
      void hofSync() // send anything unsent, then fetch this teacher's classes from every computer
    }
    if (r.r === 'ok') void lookupBrand(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, normUsername(String(username ?? '')), brandFetch).then((b) => b !== 'error' && setBrand(b === 'none' ? null : b))
    // another device already holds this account: do not stay signed in here
    // (the refused attempt is noted for the admin panel first: max 2.5 s, never blocks the screen for long)
    if (r.access?.status === 'in_use') {
      await Promise.race([boardPing('blocked'), new Promise((res) => setTimeout(res, 2500))])
      licence.logout()
    }
    push()
    return { r: r.r, wait: r.wait, status: r.access?.status ?? '' }
  })
  // Called while the username is being typed. The page sends ONLY the text typed; the address and key live here.
  ipcMain.handle('brand:lookup', async (_e, username: string) => {
    if (unlocked()) return false
    const u = normUsername(String(username ?? '').slice(0, 40))
    if (!/^[a-z0-9_]{3,24}$/.test(u)) return false
    const c = brandGate.cached(u)
    if (c !== undefined) {
      setBrand(c === 'none' ? null : c)
      return true
    }
    if (!brandGate.allow()) return false
    const r = await lookupBrand(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, u, brandFetch)
    if (r === 'error') return false
    brandGate.remember(u, r)
    setBrand(r === 'none' ? null : r)
    return true
  })
  ipcMain.handle('auth:logout', async () => {
    if (phase === 'running') return false
    wipeClass()
    await Promise.race([hof.flush(), new Promise((r) => setTimeout(r, 3000))]) // last upload before signing out (max 3 s)
    hof.setUser('')
    await licence.release()
    licence.logout()
    activeUser = ''
    push()
    return true
  })
  ipcMain.handle('auth:change', async (_e, username: string, current: string, next: string) => {
    const r = await cloud.changePassword(String(username ?? ''), String(current ?? ''), String(next ?? ''))
    push()
    return r
  })
  // Analytics IPC is independently scoped to the signed-in teacher and active class.
  const analyticsAllowed = (e: Electron.IpcMainInvokeEvent) => unlocked() && !!activeUser && !!hof.activeGroup && (e.sender === win?.webContents || e.sender === analyticsWindow?.webContents)
  const reportFor = (id: unknown) => {
    if (!hof.activeGroup) return null
    if (id === 'current') { recordAnalytics(); return analytics?.report(Date.now()) ?? null }
    return analyticsStore().list(activeUser,hof.activeGroup).find(r=>r.id===id) ?? null
  }
  ipcMain.handle('analytics:open', e => analyticsAllowed(e) && openPrivateAnalytics())
  ipcMain.handle('analytics:meta', e => {
    if(!analyticsAllowed(e)) return null
    const group = hof.activeGroup!
    try { analyticsStore().prune(activeUser, group, Date.now()) } catch { /* ignore */ }
    return { group, current:!!analytics, error:analyticsSaveError, history:analyticsStore().list(activeUser,group).filter(r=>r.id!==analytics?.id).map(r=>({id:r.id,started:r.started,status:r.status})) }
  })
  ipcMain.handle('analytics:values',(e,id:unknown,keys:unknown)=>{
    if(!analyticsAllowed(e)) return null
    const r=reportFor(id); if(!r) return null
    return selectValues(r,keys)
  })
  ipcMain.handle('analytics:sample',(e,input:unknown)=>{
    if(!analyticsAllowed(e)||e.sender!==analyticsWindow?.webContents||!analytics) return false
    const ok=analytics.sample(input,Date.now());if(ok) saveAnalytics();return ok
  })
  ipcMain.handle('analytics:export',async(e,id:unknown)=>{
    if(!analyticsAllowed(e)||e.sender!==analyticsWindow?.webContents) return false
    const r=reportFor(id);if(!r)return false
    const target=analyticsWindow!;const out=await dialog.showSaveDialog(target,{defaultPath:`${r.group}-analytics-${new Date(r.started).toISOString().slice(0,10)}.csv`,filters:[{name:'CSV',extensions:['csv']}]})
    if(out.canceled||!out.filePath||!analyticsAllowed(e))return false
    try { writeFileSync(out.filePath,'metric,value,source\n'+METRICS.map(k=>`${k},${r.values[k]??''},${['watching','likes','views','peak','average'].includes(k)?'manual observations':'poll app'}`).join('\n')+'\n\nobserved_at,watching,likes,views\n'+r.samples.map(s=>`${new Date(s.at).toISOString()},${s.watching??''},${s.likes??''},${s.views??''}`).join('\n'),'utf8');return true }catch{return false}
  })
  ipcMain.handle('win:close', () => app.quit())
  // "New user? Get a subscription": works before sign-in. The page only names WHAT to open; the addresses are fixed here.
  ipcMain.handle('contact:open', async (_e, what: string, plan?: string, name?: string) => {
    try {
      if (what === 'mail') await shell.openExternal(buildMailto(plan, name))
      else if (what === 'insta') await shell.openExternal(INSTAGRAM_URL)
      else return false
      return true
    } catch {
      return false
    }
  })
  // "Paste" button next to the live-link box (the page itself may not read the clipboard)
  ipcMain.handle('update:check', () => {
    updater?.check(true)
    return true
  })
  ipcMain.handle('update:install', () => {
    if (phase === 'running') return false // never restart in the middle of a live poll
    return updater?.install(saveBeforeQuit) ?? false
  })
  ipcMain.handle('clipboard:readText', () => String(clipboard.readText() ?? '').trim().slice(0, 300))
  ipcMain.handle('contact:copy', () => {
    clipboard.writeText(CONTACT_EMAIL)
    return true
  })
  // sign-in card is small; the subscription page needs a little more room (grows from the bottom-right corner)
  ipcMain.on('win:lockSize', (_e, tall: boolean) => {
    if (!win || win.isDestroyed() || unlocked() || win.isMaximized()) return
    const b = win.getBounds()
    const t = tall ? SUB_SIZE : LOGIN_SIZE
    const wa = screen.getDisplayMatching(b).workArea
    const w = Math.min(t.w, wa.width)
    const h = Math.min(t.h, wa.height)
    win.setBounds({ x: Math.min(Math.max(b.x + b.width - w, wa.x), wa.x + wa.width - w), y: Math.min(Math.max(b.y, wa.y), wa.y + wa.height - h), width: w, height: h })
  })
})

// Free the account for other devices when the app quits (best effort, never delays quitting by more than 1.5 s).
let released = false
/** Save the class and free the account (max 2.5 s). Done once; after it, quitting is instant. */
async function saveBeforeQuit() {
  if (released) return
  released = true
  finishAnalytics()
  hof.endClass(session.toJSON()) // saved on this computer at once; uploaded now if quick, else at the next login
  await Promise.race([Promise.all([hof.flush(), licence.release()]), new Promise((r) => setTimeout(r, 2500))])
}
app.on('before-quit', (e) => {
  if (released) { setTimeout(() => app.exit(0), 3000).unref?.(); return } // already saved (e.g. Restart & Update): close at once so the installer can run
  e.preventDefault()
  void saveBeforeQuit().finally(() => { closeEverything(); app.quit() })
})
/** Close every window (bubble, hidden PDF workers, analytics) and make sure the process really ends, so a
 * Windows update / reinstall never finds an old copy still running ("cannot be closed"). */
function closeEverything() {
  for (const w of BrowserWindow.getAllWindows()) { try { if (!w.isDestroyed()) w.destroy() } catch { /* ignore */ } }
  setTimeout(() => app.exit(0), 3000).unref?.()
}

app.on('window-all-closed', () => {
  watcher.stop()
  app.quit()
})
