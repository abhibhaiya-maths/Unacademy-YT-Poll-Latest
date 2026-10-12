import { app, BrowserWindow, ipcMain, dialog, nativeImage, screen } from 'electron'
import { join } from 'path'
import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'fs'
import { ChatWatcher } from '../core/watcher.ts'
import { parseVideoId } from '../core/url.ts'
import { PollEngine } from '../core/engine.ts'
import { Session } from '../core/session.ts'
import { CloudAuth, normUsername } from '../core/cloudAuth.ts'
import { Licence } from '../core/licence.ts'
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.ts'
import { normalizeCorrect, labelFor } from '../core/answers.ts'
import type { Mode, WatcherStatus } from '../core/types.ts'
import { guardIpc, lockDownWebContents, singleInstance } from './security.ts'

const ICON = join(__dirname, '../../build/icon.png')
let win: BrowserWindow | null = null
let bubble: BrowserWindow | null = null // small floating icon shown while the panel is collapsed
let collapsed = false
let bubblePos: { x: number; y: number } | null = null
let resizing: { cx: number; cy: number; w: number; h: number } | null = null
const BUBBLE = 96
const WEB = { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }

const engine = new PollEngine()
const session = new Session()
let pollNo = 0
let status: WatcherStatus = { state: 'idle' }
let phase: 'idle' | 'running' | 'closed' | 'revealed' = 'idle'
let mode: Mode | null = null
let correct: string | null = null
let endsAt = 0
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
const unlocked = () => licence.allowed()

/** Stop everything the previous teacher was doing (chat, poll, scores). */
function wipeClass() {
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
    total: engine.total(),
    bars: mode ? engine.bars(phase === 'revealed' ? correct : null) : [],
    maximized: !!win && !win.isDestroyed() && win.isMaximized(),
    board: phase === 'revealed' && correct ? engine.leaderboard(correct, 10) : [],
    correctCount: phase === 'revealed' && correct ? engine.correctCount(correct) : 0,
    pollNo,
    overall: { polls: session.pollCount(), board: session.leaderboard(10) },
    chat: watcher.stats,
    health: chatHealth()
  }
  const who = cloud.current()
  if (unlocked()) return { ...snap, locked: false, lockWait: 0, lockBusy: false, lockStatus: '', user: who?.displayName ?? '', acc: licence.info() }
  // locked: show nothing from the class
  return { ...snap, locked: true, lockWait: cloud.waitSecs(), lockBusy: resuming, lockUser: lastUser(), lockStatus: licence.lockReason() || (who?.status ?? ''), user: '', status: { state: 'idle' } as typeof status, mode: null, phase: 'idle' as typeof phase, correct: null, correctLabel: null, total: 0, bars: [], board: [], correctCount: 0, overall: { polls: 0, board: [] } }
}
function push() {
  const snap = snapshot()
  for (const w of [win, bubble]) if (w && !w.isDestroyed()) w.webContents.send('state', snap)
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
  win = new BrowserWindow({
    width: 380,
    height: 740,
    minWidth: 340,
    minHeight: 420,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#070b14',
    icon: nativeImage.createFromPath(ICON),
    webPreferences: WEB
  })
  win.setAlwaysOnTop(true, 'screen-saver')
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
  createWindow()
  createBubble()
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
    if (vid && lastVideoId && vid !== lastVideoId && phase !== 'running') {
      // a different live class: start a clean Overall leaderboard
      session.reset()
      pollNo = 0
      engine.clear()
      phase = 'idle'
      correct = null
      mode = null
    }
    if (vid) lastVideoId = vid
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
    timer = setTimeout(closePoll, s * 1000)
    push()
  })
  ipcMain.handle('poll:end', () => closePoll())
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
    session.reset()
    pollNo = 0
    push()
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
  ipcMain.on('win:resizeStart', (_e, sx: number, sy: number) => {
    if (!win || win.isMaximized()) return
    const [w, h] = win.getSize()
    resizing = { cx: Number(sx) || 0, cy: Number(sy) || 0, w, h }
  })
  ipcMain.on('win:resizeMove', (_e, sx: number, sy: number) => {
    if (!win || !resizing) return
    const wa = screen.getDisplayMatching(win.getBounds()).workArea
    const w = Math.min(Math.max(resizing.w + (Number(sx) || 0) - resizing.cx, 340), wa.width)
    const h = Math.min(Math.max(resizing.h + (Number(sy) || 0) - resizing.cy, 420), wa.height)
    win.setSize(Math.round(w), Math.round(h))
  })
  ipcMain.on('win:resizeEnd', () => {
    resizing = null
  })
  ipcMain.handle('win:collapse', () => collapse())
  ipcMain.handle('win:expand', () => expand())
  ipcMain.handle('auth:login', async (_e, username: string, pw: string) => {
    const r = await licence.login(String(username ?? ''), String(pw ?? ''))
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
    }
    push()
    return { r: r.r, wait: r.wait, status: r.access?.status ?? '' }
  })
  ipcMain.handle('auth:logout', () => {
    if (phase === 'running') return false
    wipeClass()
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
})

app.on('window-all-closed', () => {
  watcher.stop()
  app.quit()
})
