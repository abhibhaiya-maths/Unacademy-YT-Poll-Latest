// Class Notes / Giveaway PDFs → compress (only the files the teacher ticks) → send to their own Telegram.
// Speed + crash safety:
//  - files up to 1.5 MB are never compressed: they are ready at once
//  - compression never runs in the panel: it runs in hidden windows (own processes). They start when the
//    Notes tab opens and must say "hello" within 15 s; if not, the file is made ready as it is (no hang)
//  - a 3–120 MB file is done by two windows at once (first half / second half of its pages)
//  - the main process never holds a whole PDF: the compressor pulls 16 MB pieces, parts go to temp files
//  - a window that crashes or stops reporting for 60 s is closed; the file is retried once smaller,
//    then sent as it is if it fits
import { BrowserWindow, ipcMain, dialog, app, type IpcMainInvokeEvent, type IpcMainEvent, type WebContents } from 'electron'
import { join, basename } from 'node:path'
import { promises as fsp, rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { PART_MAX, INPUT_MAX, BIG_FILE, SMALL_ENOUGH, SPLIT_MIN, SPLIT_MAX, QUALITY, onePartSettings, groupParts, choose, partFileName, notesCaption, notesFooter, type NotesTab } from '../core/notesPlan.ts'

export type NoteItem = {
  id: string; tab: NotesTab; name: string; size: number
  state: 'added' | 'queued' | 'compressing' | 'ready' | 'sending' | 'sent' | 'error'
  done: number; total: number; out: number; nParts: number; sentParts: number
  choice?: 'original' | 'lossless' | 'image'; err?: string; stage?: string
}
type Item = NoteItem & {
  path: string; parts: string[]; removed: boolean; fh: fsp.FileHandle | null
  retried: boolean; lowRes: boolean; split: boolean; gen: number; halvesLeft: number
  /** sharper-than-needed output was redone smaller so it goes as ONE Telegram message */
  shrink: { dpi: number; jpeg: number } | null; shrinkTries: number
  res: { pages: number; imageOut: number; imageParts: [number, number]; lossless: number | null; imageSkipped: boolean }
  tmp: { image: [string[], string[]]; lossless: string[] }
  prog: [number, number]; tot: [number, number]
}
type Job = { item: Item; half: 0 | 1 | -1; gen: number }
type Worker = { win: BrowserWindow; job: Job | null; ready: Promise<boolean>; beat: number }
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
const STALL_MS = 60_000
const HELLO_MS = 15_000
const MAX_PER_TAB = 40

export function setupNotes(d: NotesDeps) {
  const items: Item[] = []
  const workers: Worker[] = []
  const sending = new Set<NotesTab>()
  const hello = new Map<WebContents, (ok: boolean) => void>()
  const tmpDir = join(app.getPath('temp'), 'ytpoll-notes')
  const clean = () => { try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* in use */ } }
  clean()
  mkdirSync(tmpDir, { recursive: true })
  app.on('will-quit', () => { for (const w of workers) if (!w.win.isDestroyed()) w.win.destroy(); clean() })

  // ---------- state to the panel (at most ~8 updates a second)
  const pub = (i: Item): NoteItem => ({ id: i.id, tab: i.tab, name: i.name, size: i.size, state: i.state, done: i.done, total: i.total, out: i.out, nParts: i.nParts, sentParts: i.sentParts, choice: i.choice, err: i.err, stage: i.stage })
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
  const dropTemp = (files: string[]) => { for (const f of files) if (f) fsp.rm(f, { force: true }).catch(() => {}) }
  const allTemp = (i: Item) => [...i.tmp.image[0], ...i.tmp.image[1], ...i.tmp.lossless]
  const resetRun = (i: Item) => {
    i.res = { pages: 0, imageOut: 0, imageParts: [0, 0], lossless: null, imageSkipped: false }
    i.tmp = { image: [[], []], lossless: [] }
    i.prog = [0, 0]; i.tot = [0, 0]; i.done = 0; i.total = 0
  }
  const closeFile = async (i: Item) => { const f = i.fh; i.fh = null; await f?.close().catch(() => {}) }

  // ---------- the hidden compressor windows
  const makeWorker = (): Worker => {
    const owner = d.owner()
    const hadFocus = !!owner && !owner.isDestroyed() && owner.isFocused()
    const win = new BrowserWindow({
      show: false, width: 320, height: 240, skipTaskbar: true, focusable: false,
      webPreferences: { preload: d.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false }
    })
    const wc = win.webContents
    const w: Worker = { win, job: null, beat: Date.now(), ready: Promise.resolve(false) }
    w.ready = new Promise<boolean>((res) => {
      const t = setTimeout(() => { hello.delete(wc); res(false) }, HELLO_MS)
      hello.set(wc, (ok) => { clearTimeout(t); hello.delete(wc); res(ok) })
    })
    wc.on('did-fail-load', () => hello.get(wc)?.(false))
    wc.on('render-process-gone', () => { hello.get(wc)?.(false); lost(w) })
    win.on('closed', () => { const k = workers.indexOf(w); if (k >= 0) workers.splice(k, 1) })
    d.load(win)
    workers.push(w)
    if (hadFocus) setTimeout(() => { if (owner && !owner.isDestroyed() && !owner.isFocused()) owner.focus() }, 0) // the teacher stays on the panel
    return w
  }
  const workerOf = (e: IpcMainEvent | IpcMainInvokeEvent) => workers.find((w) => !w.win.isDestroyed() && w.win.webContents === e.sender) ?? null
  /** the job of the window that sent this message; live = still wanted (not removed / not restarted) */
  const jobOf = (e: IpcMainEvent | IpcMainInvokeEvent, id: unknown) => {
    const w = workerOf(e)
    if (!w || !w.job || w.job.item.id !== id) return null
    const j = w.job, i = j.item
    return { w, j, i, hi: (j.half === 1 ? 1 : 0) as 0 | 1, live: j.gen === i.gen && !i.removed }
  }
  const forget = (i: Item) => { if (i.removed && !workers.some((w) => w.job?.item === i)) { const k = items.indexOf(i); if (k >= 0) items.splice(k, 1) } }
  const free = (w: Worker) => {
    const i = w.job?.item
    w.job = null
    if (i) forget(i)
    push(); schedule()
  }
  /** stop every window still working on this file (their late messages are ignored) */
  const abortJobs = (i: Item) => {
    i.gen++
    for (const w of workers) if (w.job?.item === i && !w.win.isDestroyed()) w.win.webContents.send('cmp:cancel', i.id)
  }
  const fallbackOrFail = (i: Item, code: string) => {
    i.stage = undefined
    if (i.size <= PART_MAX) { i.state = 'ready'; i.choice = 'original'; i.parts = []; i.nParts = 1; i.out = i.size; i.err = undefined }
    else { i.state = 'error'; i.err = code }
  }
  /** something went wrong for this file: retry once at lower resolution (alone), else send it as it is */
  const giveUp = (i: Item, code: string) => {
    abortJobs(i)
    void closeFile(i)
    dropTemp(allTemp(i)); resetRun(i)
    if (code === 'password' || code === 'bad_pdf') { i.state = 'error'; i.err = code; i.stage = undefined }
    else if (!i.retried && code !== 'engine') { i.retried = true; i.lowRes = true; i.state = 'queued'; i.stage = undefined }
    else fallbackOrFail(i, code)
  }
  const lost = (w: Worker) => {
    const j = w.job
    w.job = null
    const k = workers.indexOf(w); if (k >= 0) workers.splice(k, 1)
    if (!w.win.isDestroyed()) w.win.destroy()
    if (j && j.gen === j.item.gen && !j.item.removed) giveUp(j.item, 'crashed')
    if (j) forget(j.item)
    push(); schedule()
  }
  setInterval(() => {
    for (const w of [...workers]) if (w.job && Date.now() - w.beat > STALL_MS) lost(w)
  }, 5000).unref?.()
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const idleLater = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => { for (const w of [...workers]) if (!w.job && !w.win.isDestroyed()) w.win.destroy() }, 120_000) // give the memory back
  }
  const exclusive = (i: Item) => i.split || i.lowRes || i.size > BIG_FILE

  const schedule = () => {
    for (const i of items) {
      if (i.removed || i.state !== 'queued') continue
      const busy = workers.filter((w) => w.job)
      if (busy.some((w) => exclusive(w.job!.item))) break
      const split = !i.lowRes && i.size >= SPLIT_MIN && i.size <= SPLIT_MAX
      const need = split ? 2 : 1
      if ((split || i.lowRes || i.size > BIG_FILE) && busy.length) break
      if (busy.length + need > MAX_WORKERS) break
      start(i, split)
    }
    if (!workers.some((w) => w.job)) idleLater()
  }
  const start = (i: Item, split: boolean) => {
    i.gen++
    resetRun(i)
    i.split = split; i.halvesLeft = split ? 2 : 1
    i.state = 'compressing'; i.err = undefined; i.stage = 'starting'
    const halves: (0 | 1 | -1)[] = split ? [0, 1] : [-1]
    for (const half of halves) {
      const w = workers.find((x) => !x.job && !x.win.isDestroyed()) ?? makeWorker()
      const job: Job = { item: i, half, gen: i.gen }
      w.job = job; w.beat = Date.now()
      void w.ready.then((ok) => {
        if (w.job !== job) return
        if (!ok) { w.job = null; if (!w.win.isDestroyed()) w.win.destroy(); if (job.gen === i.gen) giveUp(i, 'engine'); push(); schedule(); return }
        w.beat = Date.now()
        w.win.webContents.send('cmp:job', { id: i.id, size: i.size, dpi: i.shrink ? (i.lowRes ? Math.min(110, i.shrink.dpi) : i.shrink.dpi) : i.lowRes ? 110 : undefined, jpeg: i.shrink?.jpeg, half: half === -1 ? undefined : half, lossless: half !== 1 })
      })
    }
    push()
  }
  const joinParts = async (i: Item, files: string[]) => {
    const gen = i.gen
    let out = files
    try {
      const sizes = await Promise.all(files.map((f) => fsp.stat(f).then((x) => x.size)))
      const groups = groupParts(sizes)
      if (groups.length < files.length) {
        out = []
        for (const [n, g] of groups.entries()) {
          if (g.length === 1) { out.push(files[g[0]]); continue }
          const doc = await PDFDocument.create()
          for (const k of g) {
            const src = await PDFDocument.load(await fsp.readFile(files[k]))
            for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p)
          }
          const bytes = await doc.save({ useObjectStreams: true })
          if (bytes.length > PART_MAX) { out.push(...g.map((k) => files[k])); continue }
          const f = join(tmpDir, `${i.id}-joined-${gen}-${n}.pdf`)
          await fsp.writeFile(f, bytes)
          out.push(f)
        }
      }
    } catch { out = files } // joining is a bonus: if anything goes wrong the pieces are sent as they are
    if (i.removed || i.gen !== gen) { dropTemp([...out, ...files]); return }
    const sizes = await Promise.all(out.map((f) => fsp.stat(f).then((x) => x.size).catch(() => 0)))
    i.parts = out; i.out = sizes.reduce((a, b) => a + b, 0) || i.res.imageOut
    i.nParts = Math.max(1, out.length)
    i.state = 'ready'; i.err = undefined; i.stage = undefined
    dropTemp(files.filter((f) => !out.includes(f)))
    dropTemp(allTemp(i).filter((f) => !out.includes(f)))
    i.tmp = { image: [[], []], lossless: [] }
    push()
  }
  const finalize = (i: Item) => {
    void closeFile(i)
    {
      // came out as more than one Telegram message: redo it a little less sharp so it fits in ONE (max 2 tries)
      const img0 = [...i.tmp.image[0], ...i.tmp.image[1]]
      const imgOk0 = !i.res.imageSkipped && img0.length > 0 && img0.every(Boolean)
      const textFits = i.size <= PART_MAX || (i.res.lossless != null && i.res.lossless <= PART_MAX)
      if (imgOk0 && !textFits && i.res.imageOut > PART_MAX * 0.97 && i.shrinkTries < 2) {
        const curDpi = i.shrink?.dpi ?? (i.lowRes ? 110 : QUALITY.dpi)
        const next = onePartSettings(i.res.imageOut, curDpi, i.shrink?.jpeg ?? QUALITY.jpeg)
        if (next && (next.dpi < curDpi || next.jpeg < (i.shrink?.jpeg ?? QUALITY.jpeg))) {
          i.shrinkTries++; i.shrink = next
          dropTemp(allTemp(i)); resetRun(i)
          i.state = 'queued'; i.stage = 'smaller'
          return
        }
      }
    }
    const img = [...i.tmp.image[0], ...i.tmp.image[1]]
    const imageOk = !i.res.imageSkipped && img.length > 0 && img.length === i.res.imageParts[0] + i.res.imageParts[1] && img.every(Boolean)
    const losslessOk = i.res.lossless != null && !!i.tmp.lossless[0]
    const pick = choose({ original: i.size, lossless: losslessOk ? i.res.lossless : null, image: imageOk ? i.res.imageOut : null })
    i.total = i.res.pages || i.total; i.done = i.total; i.stage = undefined
    if (pick === 'image' && imageOk) {
      i.choice = 'image'; i.parts = img; i.out = i.res.imageOut
      // pieces made by the two windows (first / second half) are joined when together they fit one message
      if (img.length > 1) { i.state = 'compressing'; i.stage = 'joining'; void joinParts(i, img); return }
    }
    else if (pick === 'lossless' && losslessOk) { i.choice = 'lossless'; i.parts = [i.tmp.lossless[0]]; i.out = i.res.lossless! }
    else if (i.size <= PART_MAX) { i.choice = 'original'; i.parts = []; i.out = i.size }
    else { dropTemp(allTemp(i)); resetRun(i); i.state = 'error'; i.err = 'failed'; return }
    i.nParts = Math.max(1, i.parts.length)
    i.state = 'ready'; i.err = undefined
    dropTemp(allTemp(i).filter((f) => !i.parts.includes(f)))
    i.tmp = { image: [[], []], lossless: [] }
  }

  // ---------- compressor → main
  ipcMain.on('cmp:hello', (e) => { hello.get(e.sender)?.(true) })
  ipcMain.handle('cmp:readChunk', async (e, id: unknown, offset: unknown, length: unknown) => {
    const j = jobOf(e, id)
    if (!j || !j.live || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || (length as number) < 1 || (length as number) > 32 * 1024 * 1024 || (offset as number) < 0) return null
    j.w.beat = Date.now()
    let fh: fsp.FileHandle | null = null
    try {
      fh = await fsp.open(j.i.path, 'r') // opened and closed per piece: nothing stays open if a job stops
      const buf = Buffer.alloc(Math.min(length as number, Math.max(0, j.i.size - (offset as number))))
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset as number)
      return bytesRead === buf.length ? buf : buf.subarray(0, bytesRead)
    } catch { return null } finally { await fh?.close().catch(() => {}) }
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
  ipcMain.on('cmp:stage', (e, id: unknown, stage: unknown) => {
    const j = jobOf(e, id); if (!j) return
    j.w.beat = Date.now()
    if (j.live && typeof stage === 'string' && j.i.prog[0] + j.i.prog[1] === 0) { j.i.stage = stage.slice(0, 20); push() }
  })
  ipcMain.on('cmp:progress', (e, id: unknown, done: unknown, total: unknown) => {
    const j = jobOf(e, id); if (!j) return
    j.w.beat = Date.now()
    if (!j.live) return
    j.i.prog[j.hi] = Number(done) || 0; j.i.tot[j.hi] = Number(total) || 0
    j.i.done = j.i.prog[0] + j.i.prog[1]; j.i.total = j.i.tot[0] + j.i.tot[1]
    j.i.stage = 'pages'
    push()
  })
  ipcMain.handle('cmp:part', async (e, id: unknown, set: unknown, index: unknown, bytes: unknown) => {
    const j = jobOf(e, id)
    if (!j || !j.live || (set !== 'image' && set !== 'lossless') || !Number.isSafeInteger(index) || (index as number) < 0 || (index as number) > 200 || !(bytes instanceof Uint8Array) || bytes.length > PART_MAX * 1.08) return false
    j.w.beat = Date.now()
    const f = join(tmpDir, `${j.i.id}-${set}-${j.hi}-${index}.pdf`)
    try { await fsp.writeFile(f, bytes) } catch { return false }
    if (set === 'image') j.i.tmp.image[j.hi][index as number] = f
    else j.i.tmp.lossless[index as number] = f
    return true
  })
  ipcMain.on('cmp:done', (e, id: unknown, r: any) => {
    const j = jobOf(e, id); if (!j) return
    const { i, hi } = j
    if (j.live) {
      i.res.pages = Math.max(i.res.pages, Number(r?.pages) || 0)
      if (r?.imageOut == null) i.res.imageSkipped = true
      else { i.res.imageOut += Number(r.imageOut) || 0; i.res.imageParts[hi] = Number(r.imageParts) || 0 }
      if (r?.lossless != null) i.res.lossless = Number(r.lossless) || null
      i.halvesLeft--
      if (i.res.imageSkipped && i.halvesLeft > 0) {
        // the clean-up alone was enough: the other window can stop
        const other = workers.find((w) => w !== j.w && w.job?.item === i && w.job.gen === i.gen)
        if (other) { other.job!.gen = -1; if (!other.win.isDestroyed()) other.win.webContents.send('cmp:cancel', i.id); i.halvesLeft-- }
      }
      if (i.halvesLeft <= 0) finalize(i)
    }
    free(j.w)
  })
  ipcMain.on('cmp:fail', (e, id: unknown, code: unknown) => {
    const j = jobOf(e, id); if (!j) return
    if (j.live && code !== 'cancelled') giveUp(j.i, String(code))
    free(j.w)
  })

  // ---------- panel → main
  const tabOk = (t: unknown): t is NotesTab => t === 'notes' || t === 'gift'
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
        const i = {
          id: randomUUID(), tab, name: basename(p), size: st.size, state: 'added', done: 0, total: 0, out: 0, nParts: 0, sentParts: 0,
          path: p, parts: [], removed: false, fh: null, retried: false, lowRes: false, split: false, gen: 0, halvesLeft: 0, shrink: null, shrinkTries: 0
        } as unknown as Item
        resetRun(i)
        if (st.size > INPUT_MAX) { i.state = 'error'; i.err = 'too_big' }
        items.push(i); added++
      } catch { skipped++ }
    }
    push()
    return { added, skipped }
  }

  ipcMain.handle('notes:get', (e) => (d.allowed(e) ? list() : null))
  /** the Notes tab was opened: start one compressor window now, so the first Compress begins at once */
  ipcMain.handle('notes:warm', (e) => {
    if (!d.allowed(e)) return false
    if (!workers.some((w) => !w.win.isDestroyed())) makeWorker()
    idleLater()
    return true
  })
  ipcMain.handle('notes:pick', async (e, tab: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return { added: 0, skipped: 0 }
    const owner = d.owner()
    const opts = { title: tab === 'gift' ? 'Choose Giveaway PDFs' : 'Choose Class Notes PDFs', properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[], filters: [{ name: 'PDF', extensions: ['pdf'] }] }
    const r = owner && !owner.isDestroyed() ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? { added: 0, skipped: 0 } : addPaths(tab, r.filePaths)
  })
  ipcMain.handle('notes:add', (e, tab: unknown, paths: unknown) => (d.allowed(e) && tabOk(tab) && Array.isArray(paths) ? addPaths(tab, paths) : { added: 0, skipped: 0 }))
  ipcMain.handle('notes:remove', (e, id: unknown) => {
    if (!d.allowed(e)) return false
    const i = items.find((x) => x.id === id && !x.removed)
    if (!i || i.state === 'sending') return false
    i.removed = true
    abortJobs(i)
    void closeFile(i)
    dropTemp([...i.parts, ...allTemp(i)]); i.parts = []
    forget(i)
    push(); schedule()
    return true
  })
  /** compress only the files the teacher ticked (tiny ones are ready at once, no window needed) */
  ipcMain.handle('notes:compress', (e, tab: unknown, ids: unknown) => {
    if (!d.allowed(e) || !tabOk(tab) || !Array.isArray(ids)) return 0
    const want = new Set(ids.filter((x) => typeof x === 'string'))
    let n = 0
    for (const i of items) {
      if (i.removed || i.tab !== tab || !want.has(i.id)) continue
      if (!(i.state === 'added' || (i.state === 'error' && i.err !== 'too_big' && i.err !== 'password' && i.err !== 'bad_pdf'))) continue
      i.err = undefined; i.retried = false; i.lowRes = false
      if (i.size <= SMALL_ENOUGH) { i.state = 'ready'; i.choice = 'original'; i.parts = []; i.nParts = 1; i.out = i.size }
      else i.state = 'queued'
      n++
    }
    push(); schedule()
    return n
  })
  ipcMain.handle('notes:clearSent', (e, tab: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return false
    for (let k = items.length - 1; k >= 0; k--) if (items[k].tab === tab && items[k].state === 'sent') items.splice(k, 1)
    push()
    return true
  })
  /** send: compressed files + any file not ticked for compression that already fits (≤ 19 MB) */
  ipcMain.handle('notes:send', async (e, tab: unknown, title: unknown) => {
    if (!d.allowed(e) || !tabOk(tab)) return { ok: false, error: 'not_signed_in' }
    if (sending.has(tab)) return { ok: false, error: 'busy' }
    const queue = items.filter((i) => !i.removed && i.tab === tab && (i.state === 'ready' || (i.state === 'added' && i.size <= PART_MAX)))
    if (!queue.length) return { ok: false, error: 'nothing_ready' }
    for (const i of queue) if (i.state === 'added') { i.state = 'ready'; i.choice = 'original'; i.parts = []; i.out = i.size; i.nParts = 1 }
    sending.add(tab); push()
    const info = d.info()
    const footer = notesFooter(info.username)
    const cleanTitle = String(title ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
    let error: string | undefined
    try {
      outer: for (const i of queue) {
        if (i.removed) continue
        const files = i.choice === 'original' || !i.parts.length ? [i.path] : i.parts
        i.state = 'sending'; i.nParts = files.length; i.err = undefined; push()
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
          if (k < files.length - 1 || queue.indexOf(i) < queue.length - 1) await new Promise((res) => setTimeout(res, 1600)) // the server allows one file per 1.5 s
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
