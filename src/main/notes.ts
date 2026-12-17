// Class Notes / Giveaway PDFs → compress in hidden windows → send to the teacher's own Telegram.
// Crash safety:
//  - compression never runs in the panel: each job runs in a hidden window (its own process); if it dies,
//    the panel keeps working and the file is retried once at a lower resolution
//  - the main process never holds a whole PDF: the compressor pulls 16 MB pieces, finished parts go to temp files
//  - at most two jobs at once, and a big file (> 80 MB) always runs alone
//  - a job that stops reporting for 2 minutes is stopped
import { BrowserWindow, ipcMain, dialog, app, type IpcMainInvokeEvent, type IpcMainEvent } from 'electron'
import { join, basename } from 'node:path'
import { promises as fsp, rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PART_MAX, INPUT_MAX, BIG_FILE, partFileName, notesCaption, notesFooter, type NotesTab } from '../core/notesPlan.ts'

export type NoteItem = {
  id: string; tab: NotesTab; name: string; size: number
  state: 'added' | 'queued' | 'compressing' | 'ready' | 'sending' | 'sent' | 'error'
  done: number; total: number; out: number; nParts: number; sentParts: number
  choice?: 'original' | 'lossless' | 'image'; err?: string
}
type Item = NoteItem & { path: string; parts: string[]; tmp: { image: string[]; lossless: string[] }; retried: boolean; lowRes: boolean; removed: boolean; fh: fsp.FileHandle | null }
type Worker = { win: BrowserWindow; job: Item | null; ready: Promise<void>; beat: number }
export type NotesDeps = {
  owner: () => BrowserWindow | null
  allowed: (e: IpcMainInvokeEvent) => boolean
  preload: string
  load: (w: BrowserWindow) => void
  assetDirs: () => string[]
  info: () => { group: string | null; date: string; username: string | null }
  send: (o: { bytes: Buffer; filename: string; caption: string }) => Promise<{ ok: boolean; error?: string; wait?: number }>
}

const MAX_WORKERS = 2
const STALL_MS = 120_000
const MAX_PER_TAB = 40

export function setupNotes(d: NotesDeps) {
  const items: Item[] = []
  const workers: Worker[] = []
  const sending = new Set<NotesTab>()
  const tmpDir = join(app.getPath('temp'), 'ytpoll-notes')
  const clean = () => { try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* in use */ } }
  clean()
  mkdirSync(tmpDir, { recursive: true })
  app.on('will-quit', () => { for (const w of workers) if (!w.win.isDestroyed()) w.win.destroy(); clean() })

  // ---------- state to the panel (at most ~8 updates a second)
  const pub = (i: Item): NoteItem => ({ id: i.id, tab: i.tab, name: i.name, size: i.size, state: i.state, done: i.done, total: i.total, out: i.out, nParts: i.nParts, sentParts: i.sentParts, choice: i.choice, err: i.err })
  const list = () => ({ items: items.filter((i) => !i.removed).map(pub), sending: [...sending] })
  let pushTimer: ReturnType<typeof setTimeout> | null = null
  const push = () => {
    if (pushTimer) return
    pushTimer = setTimeout(() => {
      pushTimer = null
      const w = d.owner()
      if (w && !w.isDestroyed()) w.webContents.send('notes:state', list())
    }, 120)
  }
  const dropTemp = (files: string[]) => { for (const f of files) fsp.rm(f, { force: true }).catch(() => {}) }
  const closeFile = async (i: Item) => { const f = i.fh; i.fh = null; await f?.close().catch(() => {}) }

  // ---------- the hidden compressor windows
  const makeWorker = (): Worker => {
    const win = new BrowserWindow({
      show: false, width: 320, height: 240, skipTaskbar: true, focusable: false,
      webPreferences: { preload: d.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false }
    })
    const w: Worker = { win, job: null, beat: Date.now(), ready: new Promise((res) => win.webContents.once('did-finish-load', () => res())) }
    win.webContents.on('render-process-gone', () => lost(w))
    win.on('closed', () => { const k = workers.indexOf(w); if (k >= 0) workers.splice(k, 1) })
    d.load(win)
    workers.push(w)
    return w
  }
  const workerOf = (e: IpcMainEvent | IpcMainInvokeEvent) => workers.find((w) => !w.win.isDestroyed() && w.win.webContents === e.sender) ?? null
  const jobOf = (e: IpcMainEvent | IpcMainInvokeEvent, id: unknown) => { const w = workerOf(e); return w && w.job && w.job.id === id ? { w, i: w.job } : null }

  /** a compressor window died or hung: never the panel. Retry once smaller, else send the original if it fits. */
  const lost = (w: Worker) => {
    const i = w.job
    w.job = null
    const k = workers.indexOf(w); if (k >= 0) workers.splice(k, 1)
    if (!w.win.isDestroyed()) w.win.destroy()
    if (i && !i.removed) {
      void closeFile(i)
      dropTemp([...i.tmp.image, ...i.tmp.lossless]); i.tmp = { image: [], lossless: [] }
      if (!i.retried) { i.retried = true; i.lowRes = true; i.state = 'queued'; i.done = 0 }
      else fallbackOrFail(i, 'crashed')
    }
    push(); schedule()
  }
  const fallbackOrFail = (i: Item, code: string) => {
    if (i.size <= PART_MAX) { i.state = 'ready'; i.choice = 'original'; i.parts = []; i.nParts = 1; i.out = i.size; i.err = undefined }
    else { i.state = 'error'; i.err = code }
  }
  setInterval(() => {
    for (const w of [...workers]) if (w.job && Date.now() - w.beat > STALL_MS) lost(w)
  }, 5000).unref?.()
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const idleLater = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => { for (const w of [...workers]) if (!w.job && !w.win.isDestroyed()) w.win.destroy() }, 45_000) // give the memory back
  }

  const schedule = () => {
    for (const i of items) {
      if (i.removed || i.state !== 'queued') continue
      const busy = workers.filter((w) => w.job)
      const alone = i.size > BIG_FILE || i.lowRes
      if (busy.length >= MAX_WORKERS) break
      if (busy.some((w) => w.job!.size > BIG_FILE || w.job!.lowRes)) break
      if (alone && busy.length > 0) break
      const w = workers.find((x) => !x.job && !x.win.isDestroyed()) ?? makeWorker()
      start(w, i)
    }
    if (!workers.some((w) => w.job)) idleLater()
  }
  const start = (w: Worker, i: Item) => {
    w.job = i; w.beat = Date.now()
    i.state = 'compressing'; i.done = 0; i.total = 0; i.err = undefined
    push()
    void w.ready.then(() => { if (w.job === i && !w.win.isDestroyed()) w.win.webContents.send('cmp:job', { id: i.id, size: i.size, dpi: i.lowRes ? 110 : undefined }) })
  }
  const finish = (w: Worker) => {
    const i = w.job
    w.job = null
    if (i?.removed) { const k = items.indexOf(i); if (k >= 0) items.splice(k, 1) }
    push(); schedule()
  }

  // ---------- compressor → main
  ipcMain.handle('cmp:readChunk', async (e, id: unknown, offset: unknown, length: unknown) => {
    const j = jobOf(e, id)
    if (!j || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || (length as number) < 1 || (length as number) > 32 * 1024 * 1024 || (offset as number) < 0) return null
    j.w.beat = Date.now()
    try {
      j.i.fh ??= await fsp.open(j.i.path, 'r')
      const buf = Buffer.alloc(Math.min(length as number, Math.max(0, j.i.size - (offset as number))))
      const { bytesRead } = await j.i.fh.read(buf, 0, buf.length, offset as number)
      return bytesRead === buf.length ? buf : buf.subarray(0, bytesRead)
    } catch { return null }
  })
  const assetCache = new Map<string, Buffer>()
  ipcMain.handle('cmp:asset', (e, kind: unknown, name: unknown) => {
    if (!workerOf(e)) return null
    const dir = kind === 'cMapUrl' ? 'cmaps' : kind === 'standardFontDataUrl' ? 'standard_fonts' : kind === 'wasmUrl' ? 'wasm' : ''
    if (!dir || typeof name !== 'string' || !/^[\w.+-]{1,80}$/.test(name)) return null
    const key = dir + '/' + name
    if (assetCache.has(key)) return assetCache.get(key)!
    for (const base of d.assetDirs()) {
      const f = join(base, dir, name)
      if (existsSync(f)) { try { const b = readFileSync(f); assetCache.set(key, b); return b } catch { /* next */ } }
    }
    return null
  })
  ipcMain.on('cmp:progress', (e, id: unknown, done: unknown, total: unknown) => {
    const j = jobOf(e, id); if (!j) return
    j.w.beat = Date.now()
    j.i.done = Number(done) || 0; j.i.total = Number(total) || 0
    push()
  })
  ipcMain.handle('cmp:part', async (e, id: unknown, set: unknown, index: unknown, bytes: unknown) => {
    const j = jobOf(e, id)
    if (!j || (set !== 'image' && set !== 'lossless') || !Number.isSafeInteger(index) || !(bytes instanceof Uint8Array) || bytes.length > PART_MAX * 1.08) return false
    j.w.beat = Date.now()
    const f = join(tmpDir, `${j.i.id}-${set}-${index}.pdf`)
    try { await fsp.writeFile(f, bytes) } catch { return false }
    j.i.tmp[set][index as number] = f
    return true
  })
  ipcMain.on('cmp:done', (e, id: unknown, r: any) => {
    const j = jobOf(e, id); if (!j) return
    const i = j.i
    void closeFile(i)
    const choice = r?.choice === 'image' || r?.choice === 'lossless' ? r.choice : 'original'
    const files = choice === 'original' ? [] : i.tmp[choice as 'image' | 'lossless']
    if (choice !== 'original' && (!files.length || files.some((f) => !f))) fallbackOrFail(i, 'failed')
    else {
      i.choice = choice; i.parts = files; i.nParts = Math.max(1, files.length)
      i.out = Number(r?.out) || i.size; i.total = Number(r?.pages) || i.total; i.done = i.total
      i.state = 'ready'
    }
    dropTemp([...i.tmp.image, ...i.tmp.lossless].filter((f) => f && !i.parts.includes(f)))
    i.tmp = { image: [], lossless: [] }
    finish(j.w)
  })
  ipcMain.on('cmp:fail', (e, id: unknown, code: unknown) => {
    const j = jobOf(e, id); if (!j) return
    const i = j.i
    void closeFile(i)
    dropTemp([...i.tmp.image, ...i.tmp.lossless]); i.tmp = { image: [], lossless: [] }
    if (!i.removed) {
      const c = String(code)
      if (c === 'password' || c === 'bad_pdf') { i.state = 'error'; i.err = c }
      else fallbackOrFail(i, c === 'unreadable' ? 'unreadable' : 'failed')
    }
    finish(j.w)
  })

  // ---------- panel → main
  const addPaths = async (tab: NotesTab, paths: unknown[]) => {
    let added = 0, skipped = 0
    for (const p of paths.slice(0, 30)) {
      if (typeof p !== 'string' || !/\.pdf$/i.test(p)) { skipped++; continue }
      if (items.filter((i) => !i.removed && i.tab === tab).length >= MAX_PER_TAB) { skipped++; continue }
      if (items.some((i) => !i.removed && i.tab === tab && i.path === p && i.state !== 'sent')) { skipped++; continue }
      try {
        const st = await fsp.stat(p)
        if (!st.isFile() || st.size < 8) { skipped++; continue }
        const fh = await fsp.open(p, 'r'); const head = Buffer.alloc(5); await fh.read(head, 0, 5, 0); await fh.close()
        if (head.toString('latin1') !== '%PDF-') { skipped++; continue }
        const i: Item = {
          id: randomUUID(), tab, name: basename(p), size: st.size, state: 'added', done: 0, total: 0, out: 0, nParts: 0, sentParts: 0,
          path: p, parts: [], tmp: { image: [], lossless: [] }, retried: false, lowRes: false, removed: false, fh: null
        }
        if (st.size > INPUT_MAX) { i.state = 'error'; i.err = 'too_big' }
        items.push(i); added++
      } catch { skipped++ }
    }
    push()
    return { added, skipped }
  }
  const tabOk = (t: unknown): t is NotesTab => t === 'notes' || t === 'gift'

  ipcMain.handle('notes:get', (e) => (d.allowed(e) ? list() : null))
  ipcMain.handle('notes:pick', async (e, tab: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return { added: 0, skipped: 0 }
    const owner = d.owner()
    const r = owner
      ? await dialog.showOpenDialog(owner, { title: tab === 'gift' ? 'Choose Giveaway PDFs' : 'Choose Class Notes PDFs', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    return r.canceled ? { added: 0, skipped: 0 } : addPaths(tab, r.filePaths)
  })
  ipcMain.handle('notes:add', (e, tab: unknown, paths: unknown) => (d.allowed(e) && tabOk(tab) && Array.isArray(paths) ? addPaths(tab, paths) : { added: 0, skipped: 0 }))
  ipcMain.handle('notes:remove', (e, id: unknown) => {
    if (!d.allowed(e)) return false
    const i = items.find((x) => x.id === id && !x.removed)
    if (!i || i.state === 'sending') return false
    i.removed = true
    const w = workers.find((x) => x.job === i)
    if (w && !w.win.isDestroyed()) w.win.webContents.send('cmp:cancel', i.id) // its fail('cancelled') frees the window
    dropTemp(i.parts); i.parts = []
    items.splice(items.indexOf(i), w ? 0 : 1) // keep it (hidden) until the window lets go of it
    push()
    return true
  })
  ipcMain.handle('notes:compress', (e, tab: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return 0
    let n = 0
    for (const i of items) if (!i.removed && i.tab === tab && (i.state === 'added' || (i.state === 'error' && i.err !== 'too_big' && i.err !== 'password' && i.err !== 'bad_pdf'))) { i.state = 'queued'; i.err = undefined; i.retried = false; i.lowRes = false; n++ }
    push(); schedule()
    return n
  })
  ipcMain.handle('notes:clearSent', (e, tab: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return false
    for (let k = items.length - 1; k >= 0; k--) if (items[k].tab === tab && (items[k].state === 'sent' || items[k].removed)) items.splice(k, 1)
    push()
    return true
  })
  ipcMain.handle('notes:send', async (e, tab: unknown, title: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return { ok: false, error: 'not_signed_in' }
    if (sending.has(tab)) return { ok: false, error: 'busy' }
    const queue = items.filter((i) => !i.removed && i.tab === tab && i.state === 'ready')
    if (!queue.length) return { ok: false, error: 'nothing_ready' }
    sending.add(tab); push()
    const info = d.info()
    const footer = notesFooter(info.username)
    const cleanTitle = String(title ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
    let error: string | undefined
    try {
      outer: for (const i of queue) {
        if (i.removed) continue
        const files = i.choice === 'original' || !i.parts.length ? [i.path] : i.parts
        i.state = 'sending'; i.nParts = files.length; push()
        for (let k = i.sentParts; k < files.length; k++) {
          let bytes: Buffer
          try { bytes = await fsp.readFile(files[k]) } catch { i.state = 'error'; i.err = 'unreadable'; error = 'unreadable'; break outer }
          if (bytes.length > 20 * 1024 * 1024) { i.state = 'error'; i.err = 'too_big'; error = 'too_big'; break outer }
          const caption = notesCaption({ tab, title: cleanTitle, fileName: i.name, group: info.group, date: info.date, part: k, parts: files.length, footer })
          let r = await d.send({ bytes, filename: partFileName(i.name, k, files.length), caption })
          for (let tries = 0; !r.ok && (r.error === 'too_soon' || r.error === 'telegram_busy') && tries < 4; tries++) {
            await new Promise((res) => setTimeout(res, Math.max(2, r.wait || 3) * 1000))
            r = await d.send({ bytes, filename: partFileName(i.name, k, files.length), caption })
          }
          if (!r.ok) { i.state = 'ready'; error = r.error || 'telegram_failed'; i.err = error; break outer }
          i.sentParts = k + 1; push()
          await new Promise((res) => setTimeout(res, 1600)) // Telegram keeps the order; the server allows one file per 1.5 s
        }
        i.state = 'sent'; i.err = undefined
        dropTemp(i.parts); i.parts = []
        push()
      }
    } finally {
      sending.delete(tab); push()
    }
    return error ? { ok: false, error } : { ok: true }
  })
}
