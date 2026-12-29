// Runs in a hidden, separate window: if a huge PDF ever exhausts memory, only this window dies,
// never the poll panel. One page at a time, everything released after each page.
// The PDF engines load only when the first job needs them, so this window is ready instantly
// and says "hello" to the main process; if an engine cannot load, the job fails at once (never hangs).
import { pageScale, PART_MAX, LOSSLESS_MAX, SMALL_ENOUGH, QUALITY } from '../../core/notesPlan'

type Job = { id: string; size: number; dpi?: number; jpeg?: number; half?: 0 | 1; lossless?: boolean }
type Cmp = {
  hello(): void
  onJob(cb: (j: Job) => void): void
  onCancel(cb: (id: string) => void): void
  readChunk(id: string, offset: number, length: number): Promise<Uint8Array | null>
  asset(kind: string, name: string): Promise<Uint8Array | null>
  stage(id: string, stage: string): void
  progress(id: string, done: number, total: number): void
  part(id: string, set: 'image' | 'lossless', index: number, bytes: Uint8Array): Promise<boolean>
  done(id: string, r: { pages: number; imageOut: number | null; imageParts: number; lossless: number | null }): void
  fail(id: string, code: string): void
}
const cmp = (window as any).cmp as Cmp

let engines: Promise<{ pdfjs: any; PDFDocument: any }> | null = null
const loadEngines = () => (engines ??= (async () => {
  const [pdfjs, lib, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdf-lib'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return { pdfjs, PDFDocument: lib.PDFDocument }
})())

/** cMaps, fonts and image decoders come from the app itself through the main process (no file:// fetch) */
class IpcData {
  constructor(_o: unknown) {}
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const b = await cmp.asset(kind, filename)
    if (!b) throw new Error('missing ' + filename)
    return b
  }
}

const CHUNK = 16 * 1024 * 1024
const cancelled = new Set<string>()
cmp.onCancel((id) => cancelled.add(id))
class Cancelled extends Error {}
const check = (id: string) => { if (cancelled.has(id)) throw new Cancelled() }

const canvas = document.createElement('canvas')
const ctx = canvas.getContext('2d', { alpha: false })!
const toJpeg = (q: number) => new Promise<Uint8Array>((res, rej) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a)), rej) : rej(new Error('jpeg'))), 'image/jpeg', q))

let jpegQ: number = QUALITY.jpeg
async function renderPage(page: any, scale: number): Promise<Uint8Array> {
  const vp = page.getViewport({ scale })
  canvas.width = Math.max(1, Math.ceil(vp.width))
  canvas.height = Math.max(1, Math.ceil(vp.height))
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise
  return toJpeg(jpegQ)
}

let busy = Promise.resolve()
cmp.onJob((job) => { busy = busy.then(() => run(job)).catch(() => {}) })
cmp.hello()
// warm the engines in the background so the first real job starts at once
setTimeout(() => { void loadEngines().catch(() => {}) }, 50)

async function run(job: Job) {
  const { id } = job
  let doc: any = null
  try {
    cmp.stage(id, 'reading')
    // the file comes in 16 MB pieces straight into this window: the main app never holds it whole
    const data = new Uint8Array(job.size)
    for (let off = 0; off < job.size; off += CHUNK) {
      check(id)
      const c = await cmp.readChunk(id, off, Math.min(CHUNK, job.size - off))
      if (!c || !c.length) return cmp.fail(id, 'unreadable')
      data.set(c.length > job.size - off ? c.subarray(0, job.size - off) : c, off)
    }
    let E: { pdfjs: any; PDFDocument: any }
    try { E = await loadEngines() } catch { return cmp.fail(id, 'engine') }
    check(id)
    const original = data.length

    // 1) the text-keeping clean-up (whole file or first half only; small files only)
    let lossless: number | null = null
    if (job.lossless && original <= LOSSLESS_MAX && original > SMALL_ENOUGH) {
      cmp.stage(id, 'cleaning')
      try {
        const d = await E.PDFDocument.load(data.slice(), { ignoreEncryption: false, updateMetadata: false, throwOnInvalidObject: false })
        const bytes: Uint8Array = await d.save({ useObjectStreams: true, addDefaultPage: false })
        if (bytes.length <= PART_MAX) {
          await cmp.part(id, 'lossless', 0, bytes)
          lossless = bytes.length
          // much smaller already, text stays real: no need to turn pages into pictures
          if (bytes.length <= original * 0.45) return cmp.done(id, { pages: d.getPageCount(), imageOut: null, imageParts: 0, lossless })
        }
      } catch { /* encrypted or unusual file: the picture route still works */ }
    }
    check(id)

    // 2) pages as sharp 150-DPI pictures, in pieces of at most PART_MAX
    cmp.stage(id, 'opening')
    doc = await E.pdfjs.getDocument({
      data,
      BinaryDataFactory: IpcData as any,
      cMapUrl: 'app/', standardFontDataUrl: 'app/', wasmUrl: 'app/', useWorkerFetch: false,
      isEvalSupported: false, enableXfa: false, stopAtErrors: false
    } as any).promise
    const total: number = doc.numPages
    // two windows can share one file: the first takes the first half of the pages, the second the rest
    const mid = Math.ceil(total / 2)
    const from = job.half === 1 ? mid + 1 : 1
    const to = job.half === 0 ? mid : total
    const dpi = job.dpi ?? QUALITY.dpi
    jpegQ = typeof job.jpeg === 'number' && job.jpeg >= 0.4 && job.jpeg <= 0.9 ? job.jpeg : QUALITY.jpeg
    let out = await E.PDFDocument.create()
    let partBytes = 0, partIdx = 0, imageTotal = 0, pagesInPart = 0
    const flush = async () => {
      if (!pagesInPart) return
      const bytes: Uint8Array = await out.save({ useObjectStreams: true })
      imageTotal += bytes.length
      check(id)
      await cmp.part(id, 'image', partIdx++, bytes)
      out = await E.PDFDocument.create(); partBytes = 0; pagesInPart = 0
    }
    cmp.progress(id, 0, Math.max(0, to - from + 1))
    for (let i = from; i <= to; i++) {
      check(id)
      const page = await doc.getPage(i)
      const base = page.getViewport({ scale: 1 })
      let jpg: Uint8Array
      try {
        jpg = await renderPage(page, pageScale(base.width, base.height, dpi))
      } catch {
        // one strange page never stops the file: try smaller, else keep the page white
        try { jpg = await renderPage(page, pageScale(base.width, base.height, 96)) } catch { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); jpg = await toJpeg(0.5) }
      }
      page.cleanup()
      if (pagesInPart && partBytes + jpg.length > PART_MAX * 0.96) await flush()
      const img = await out.embedJpg(jpg)
      const p = out.addPage([base.width, base.height])
      p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height })
      partBytes += jpg.length; pagesInPart++
      cmp.progress(id, i - from + 1, to - from + 1)
      if ((i - from + 1) % 25 === 0) await doc.cleanup() // drop cached fonts / images of finished pages
    }
    await flush()
    cmp.done(id, { pages: total, imageOut: imageTotal, imageParts: partIdx, lossless })
  } catch (e: any) {
    if (e instanceof Cancelled) return cmp.fail(id, 'cancelled')
    const n = String(e?.name ?? '')
    cmp.fail(id, n === 'PasswordException' ? 'password' : n === 'InvalidPDFException' ? 'bad_pdf' : 'failed')
  } finally {
    canvas.width = canvas.height = 1
    cancelled.delete(id)
    try { await doc?.destroy() } catch { /* already gone */ }
  }
}
