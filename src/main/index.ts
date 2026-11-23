import { app, BrowserWindow, ipcMain, dialog, nativeImage, screen, shell, clipboard } from 'electron'
import { join } from 'path'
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

const ICON = join(__dirname, '../../build/icon.png')
let win: BrowserWindow | null = null
let bubble: BrowserWindow | null = null // small floating icon shown while the panel is collapsed
let collapsed = false
let bubblePos: { x: number; y: number } | null = null
let resizing: { cx: number; cy: number; w: number; h: number } | null = null
const BUBBLE = 96
const BOARD_MAX = 50 // students listed per answer group (first 25 shown, a 'Show More' arrow reveals 26-50)
// Compact sizes: sign-in is a small card, the poll panel is a slim strip (bigger on request; the grip / maximize still work)
const LOGIN_SIZE = { w: 300, h: 432 }
const SUB_SIZE = { w: 330, h: 610 }
let appSize = { w: 280, h: 450 } // compact default: poll start, countdown and results all fit in this
const BOARD_SIZE = { w: 320, h: 600 } // only while the 10-name leaderboard is on screen; the window shrinks back afterwards
const HOF_SIZE = { w: 340, h: 700 } // Hall of Fame screen (capped to the screen; shrinks back when closed)
let beforeBoard: { w: number; h: number } | null = null
let updateInfo: UpdateInfo = { state: 'none' }
let updater: ReturnType<typeof initUpdater> | null = null
let sizedFor: 'login' | 'app' | null = null
let bubbleMoving = false // true while the icon is being dragged by the OS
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
let activeUser = '' // who the current class data belongs to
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
    if (engine.ingest(m)) dirty = true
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
    // while the poll is running NO per-option numbers leave this process, so students cannot copy the leading answer
    bars: mode && phase !== 'running' ? engine.bars(phase === 'revealed' ? correct : null) : [],
    maximized: !!win && !win.isDestroyed() && win.isMaximized(),
    board: phase === 'revealed' && correct ? engine.leaderboard(correct, BOARD_MAX) : [],
    correctCount: phase === 'revealed' && correct ? engine.correctCount(correct) : 0,
    // who picked what: correct AND wrong options, so the teacher can guide the students who went wrong
    groups: phase === 'revealed' && correct ? engine.groups(correct, BOARD_MAX) : [],
    pollNo,
    overall: { polls: session.pollCount(), board: session.leaderboard(10) },
    chat: watcher.stats,
    health: chatHealth(),
    update: updateInfo,
    brand,
    version: app.getVersion()
  }
  const who = cloud.current()
  if (unlocked()) return { ...snap, locked: false, lockWait: 0, lockBusy: false, lockStatus: '', user: who?.displayName ?? '', acc: licence.info(), hof: hof.view() }
  // locked: show nothing from the class
  return { ...snap, locked: true, lockWait: cloud.waitSecs(), lockBusy: resuming, lockUser: lastUser(), lockStatus: outdated ? 'outdated' : licence.lockReason() || (who?.status ?? ''), user: '', status: { state: 'idle' } as typeof status, mode: null, phase: 'idle' as typeof phase, correct: null, correctLabel: null, total: 0, bars: [], board: [], groups: [], correctCount: 0, overall: { polls: 0, board: [] } }
}
function fitWindow() {
  if (!win || win.isDestroyed()) return
  const want = unlocked() ? 'app' : 'login'
  if (want === sizedFor) return
  if (sizedFor === 'app' && !win.isMaximized()) appSize = beforeBoard ?? { w: win.getBounds().width, h: win.getBounds().height } // remember what the teacher chose
  beforeBoard = null
  sizedFor = want
  if (win.isMaximized()) return
  const b = win.getBounds()
  const t = want === 'login' ? LOGIN_SIZE : appSize
  const wa = screen.getDisplayMatching(b).workArea
  const w = Math.min(t.w, wa.width)
  const h = Math.min(t.h, wa.height)
  // grow / shrink from the bottom-right corner, so the panel stays where the teacher put it
  const x = Math.min(Math.max(b.x + b.width - w, wa.x), wa.x + wa.width - w)
  const y = Math.min(Math.max(b.y + b.height - h, wa.y), wa.y + wa.height - h)
  win.setBounds({ x, y, width: w, height: h })
}
function push() {
  fitWindow()
  const snap = snapshot()
  for (const w of [win, bubble]) if (w && !w.isDestroyed() && !(w === bubble && bubbleMoving)) w.webContents.send('state', snap)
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
  push()
}

function load(w: BrowserWindow, hash: string) {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev) w.loadURL(dev + (hash ? '#' + hash : ''))
  else w.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function createWindow() {
  // first open: bottom-right corner of the main screen, a little away from the edges (drag it anywhere afterwards)
  const wa = screen.getPrimaryDisplay().workArea
  const startX = Math.max(wa.x, wa.x + wa.width - LOGIN_SIZE.w - 24)
  const startY = Math.max(wa.y, wa.y + wa.height - LOGIN_SIZE.h - 40)
  win = new BrowserWindow({
    x: startX,
    y: startY,
    width: LOGIN_SIZE.w,
    height: LOGIN_SIZE.h,
    minWidth: 280,
    minHeight: 330,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#070b14',
    icon: nativeImage.createFromPath(ICON),
    webPreferences: WEB
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.on('page-title-updated', (e) => e.preventDefault()) // the title is the brand name, set by us
  sizedFor = 'login'
  win.on('maximize', push)
  win.on('unmaximize', push)
  // Ctrl + / Ctrl - / Ctrl 0 : make everything bigger or smaller
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return
    const z = win!.webContents.getZoomFactor()
    const set = (f: number) => (win!.webContents.setZoomFactor(Math.min(1.8, Math.max(0.6, Math.round(f * 10) / 10))), e.preventDefault())
    if (input.key === '+' || input.key === '=') set(z + 0.1)
    else if (input.key === '-' || input.key === '_') set(z - 0.1)
    else if (input.key === '0') set(1)
  })
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}) // no accidental pinch-zoom on a touch screen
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
    skipTaskbar: true,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    focusable: false, // tapping the icon never pulls focus away from the app underneath
    alwaysOnTop: true,
    webPreferences: WEB
  })
  bubble.setAlwaysOnTop(true, 'screen-saver')
  macAllSpaces(bubble)
  load(bubble, 'bubble')
  // The whole round icon is a native (operating-system) drag handle = perfectly smooth, no JavaScript in the loop.
  // A plain tap on it never moves the window, so on Windows we notice "drag started and ended at the same place" and open the panel.
  if (process.platform === 'win32') {
    let from: number[] | null = null
    bubble.hookWindowMessage(0x0231, () => { // WM_ENTERSIZEMOVE
      from = bubble ? bubble.getPosition() : null
      bubbleMoving = true
    })
    bubble.hookWindowMessage(0x0232, () => { // WM_EXITSIZEMOVE
      bubbleMoving = false
      if (!bubble || bubble.isDestroyed()) return
      const [x, y] = bubble.getPosition()
      const f = from
      from = null
      if (f && Math.abs(x - f[0]) < 4 && Math.abs(y - f[1]) < 4) return void setTimeout(expand, 0) // a tap
      const at = clampToScreen(x, y) // never leave the icon half off-screen
      if (at.x !== x || at.y !== y) bubble.setPosition(at.x, at.y)
      bubblePos = at
      push()
    })
  }
}

function clampToScreen(x: number, y: number) {
  const wa = screen.getDisplayNearestPoint({ x, y }).workArea
  return { x: Math.min(Math.max(x, wa.x), wa.x + wa.width - BUBBLE), y: Math.min(Math.max(y, wa.y), wa.y + wa.height - BUBBLE) }
}

function collapse() {
  if (collapsed || !win || !bubble) return
  collapsed = true
  const b = win.getBounds()
  const at = clampToScreen(bubblePos?.x ?? b.x + b.width - BUBBLE, bubblePos?.y ?? b.y)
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
  const [bx, by] = bubble.getPosition()
  bubblePos = { x: bx, y: by }
  bubble.hide()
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
      watcher.stop()
      closePoll()
    }
    dirty = true
  }, 120_000)
  // every 30 s: add students who only wrote in chat; retry unsent classes (no internet earlier)
  setInterval(() => {
    if (!unlocked()) return
    if (hof.chatPending && hof.update(session.toJSON())) dirty = true
    if (hof.pendingCount > 0) void hof.flush().finally(() => (dirty = true))
  }, 30_000)
  try {
    rmSync(tokFile(), { force: true }) // remove a session saved by the earlier v1.14.0 build
  } catch {
    /* ignore */
  }
  ipcMain.handle('state', () => snapshot())
  ipcMain.handle('watch:start', async (_e, url: string) => {
    if (!unlocked()) return
    watcher.stop()
    const vid = parseVideoId(String(url)) ?? ''
    if (vid && ((lastVideoId && vid !== lastVideoId) || hof.isNewClass(vid)) && phase !== 'running') {
      // a different live class (or the same link on a new day): start a clean Overall leaderboard
      hof.freeze(session.toJSON())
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
      if (!(phase === 'running' && hof.isNewClass(vid))) hof.startClass(vid, session.toJSON()) // never split a running poll across two classes
    }
    push()
    void watcher.start(String(url))
  })
  ipcMain.handle('watch:stop', () => watcher.stop())
  ipcMain.handle('poll:start', (_e, seconds: number) => {
    if (!unlocked()) return
    const s = Math.min(Math.max(Math.round(Number(seconds) || 0), 5), 600)
    if (timer) clearTimeout(timer)
    if (!mode) return
    engine.start(Date.now(), mode)
    pollNo++
    correct = null
    phase = 'running'
    endsAt = Date.now() + s * 1000
    totalMs = s * 1000
    timer = setTimeout(closePoll, s * 1000)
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
    if (!unlocked()) return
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
    if (!unlocked()) return
    if (!mode) return
    const key = normalizeCorrect(mode, String(input))
    if (!key) return
    if (phase === 'running') closePoll()
    correct = key
    phase = 'revealed'
    session.record(pollNo, key, engine.results())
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
  ipcMain.handle('hof:refresh', async () => {
    if (!unlocked()) return false
    await hofSync()
    push()
    return true
  })
  ipcMain.handle('poll:csv', async () => {
    if (!unlocked()) return
    const r = await dialog.showSaveDialog(win!, { defaultPath: 'poll-results.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (!r.canceled && r.filePath) writeFileSync(r.filePath, '﻿' + engine.toCsv(correct), 'utf8')
  })
  ipcMain.handle('win:maxToggle', () => {
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  // Resize grip: the page sends the finger/mouse screen position (works for touch too), at most once per frame.
  // Leaderboard on screen = a little taller (10 names visible); back to the compact size afterwards.
  ipcMain.on('win:board', (_e, on: boolean | 'hof') => {
    if (!win || win.isDestroyed() || !unlocked() || win.isMaximized()) return
    const [cw, ch] = win.getSize()
    const b = win.getBounds()
    const wa = screen.getDisplayMatching(b).workArea
    const to = (w0: number, h0: number) => {
      const w = Math.min(w0, wa.width)
      const h = Math.min(h0, wa.height)
      win!.setBounds({ x: Math.min(Math.max(b.x + b.width - w, wa.x), wa.x + wa.width - w), y: Math.min(Math.max(b.y + b.height - h, wa.y), wa.y + wa.height - h), width: w, height: h })
    }
    if (on) {
      if (!beforeBoard) beforeBoard = { w: cw, h: ch }
      const want = on === 'hof' ? HOF_SIZE : BOARD_SIZE
      const w = Math.max(cw, want.w)
      const h = Math.max(ch, want.h)
      if (w !== cw || h !== ch) to(w, h)
    } else if (beforeBoard) {
      const t = beforeBoard
      beforeBoard = null
      to(t.w, t.h)
    }
  })
  ipcMain.on('win:resizeStart', (_e, sx: number, sy: number) => {
    if (!win || win.isMaximized()) return
    const [w, h] = win.getSize()
    resizing = { cx: Number(sx) || 0, cy: Number(sy) || 0, w, h }
  })
  ipcMain.on('win:resizeMove', (_e, sx: number, sy: number) => {
    if (!win || !resizing) return
    const wa = screen.getDisplayMatching(win.getBounds()).workArea
    const w = Math.min(Math.max(resizing.w + (Number(sx) || 0) - resizing.cx, 280), wa.width)
    const h = Math.min(Math.max(resizing.h + (Number(sy) || 0) - resizing.cy, 380), wa.height)
    win.setSize(Math.round(w), Math.round(h))
  })
  ipcMain.on('win:resizeEnd', () => {
    resizing = null
    beforeBoard = null // the teacher picked a size by hand: keep it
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
    if (r.r === 'ok' && r.access?.status === 'active') {
      // a different teacher on this board starts with a clean slate
      if (activeUser && activeUser !== normUsername(String(username ?? ''))) wipeClass()
      activeUser = normUsername(String(username ?? ''))
      hof.setUser(activeUser)
      void hofSync() // send anything unsent, then fetch this teacher's classes from every computer
    }
    if (r.r === 'ok') void lookupBrand(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, normUsername(String(username ?? '')), brandFetch).then((b) => b !== 'error' && setBrand(b === 'none' ? null : b))
    // another device already holds this account: do not stay signed in here
    if (r.access?.status === 'in_use') licence.logout()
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
    return updater?.install() ?? false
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
    win.setBounds({ x: Math.min(Math.max(b.x + b.width - w, wa.x), wa.x + wa.width - w), y: Math.min(Math.max(b.y + b.height - h, wa.y), wa.y + wa.height - h), width: w, height: h })
  })
})

// Free the account for other devices when the app quits (best effort, never delays quitting by more than 1.5 s).
let released = false
app.on('before-quit', (e) => {
  if (released) return
  released = true
  e.preventDefault()
  hof.endClass(session.toJSON()) // saved on this computer at once; uploaded now if quick, else at the next login
  Promise.race([Promise.all([hof.flush(), licence.release()]), new Promise((r) => setTimeout(r, 2500))]).finally(() => app.quit())
})

app.on('window-all-closed', () => {
  watcher.stop()
  app.quit()
})
