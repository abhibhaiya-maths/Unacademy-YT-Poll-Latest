// Runs in a hidden, separate window: if a huge PDF ever exhausts memory, only this window dies,
// never the poll panel. One page at a time, everything released after each page.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { PDFDocument } from 'pdf-lib'
import { choose, pageScale, PART_MAX, LOSSLESS_MAX, SMALL_ENOUGH, QUALITY } from '../../core/notesPlan'

type Job = { id: string; size: number; dpi?: number }
type Cmp = {
  onJob(cb: (j: Job) => void): void
  onCancel(cb: (id: string) => void): void
  readChunk(id: string, offset: number, length: number): Promise<Uint8Array | null>
  asset(kind: string, name: string): Promise<Uint8Array | null>
  progress(id: string, done: number, total: number): void
  part(id: string, set: 'image' | 'lossless', index: number, bytes: Uint8Array): Promise<boolean>
  done(id: string, r: { choice: 'original' | 'lossless' | 'image'; pages: number; parts: number; out: number }): void
  fail(id: string, code: string): void
}
const cmp = (window as any).cmp as Cmp
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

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
const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false })!
const toJpeg = (q: number) => new Promise<Uint8Array>((res, rej) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a)), rej) : rej(new Error('jpeg'))), 'image/jpeg', q))

async function renderPage(page: any, scale: number): Promise<Uint8Array> {
  const vp = page.getViewport({ scale })
  canvas.width = Math.max(1, Math.ceil(vp.width))
  canvas.height = Math.max(1, Math.ceil(vp.height))
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise
  return toJpeg(QUALITY.jpeg)
}

let busy = Promise.resolve()
cmp.onJob((job) => { busy = busy.then(() => run(job)).catch(() => {}) })

async function run(job: Job) {
  const { id } = job
  let doc: any = null
  try {
    // the file comes in 16 MB pieces straight into this window: the main app never holds it whole
    const data = new Uint8Array(job.size)
    for (let off = 0; off < job.size; off += CHUNK) {
      check(id)
      const c = await cmp.readChunk(id, off, Math.min(CHUNK, job.size - off))
      if (!c || !c.length) return cmp.fail(id, 'unreadable')
      data.set(c.length > job.size - off ? c.subarray(0, job.size - off) : c, off)
    }
    check(id)
    const original = data.length

    // 1) already small: send as it is
    if (original <= SMALL_ENOUGH) {
      const pages = await countPages(data.slice())
      return cmp.done(id, { choice: 'original', pages, parts: 1, out: original })
    }

    // 2) text-keeping clean-up (only for files that fit comfortably in memory)
    let lossless: number | null = null
    let losslessBytes: Uint8Array | null = null
    if (original <= LOSSLESS_MAX) {
      try {
        const d = await PDFDocument.load(data.slice(), { ignoreEncryption: false, updateMetadata: false, throwOnInvalidObject: false })
        losslessBytes = await d.save({ useObjectStreams: true, addDefaultPage: false })
        lossless = losslessBytes.length
      } catch { /* encrypted or unusual file: the image route still works */ }
    }
    check(id)

    // 3) every page as a sharp 150-DPI picture, in pieces of at most PART_MAX
    doc = await pdfjs.getDocument({
      data,
      BinaryDataFactory: IpcData as any,
      cMapUrl: 'app/', standardFontDataUrl: 'app/', wasmUrl: 'app/', useWorkerFetch: false,
      isEvalSupported: false, enableXfa: false, disableFontFace: false, stopAtErrors: false
    } as any).promise
    const total: number = doc.numPages
    const dpi = job.dpi ?? QUALITY.dpi
    let out = await PDFDocument.create()
    let partBytes = 0, partIdx = 0, imageTotal = 0, pagesInPart = 0
    const flush = async () => {
      if (!pagesInPart) return
      const bytes = await out.save({ useObjectStreams: true })
      imageTotal += bytes.length
      check(id)
      await cmp.part(id, 'image', partIdx++, bytes)
      out = await PDFDocument.create(); partBytes = 0; pagesInPart = 0
    }
    for (let i = 1; i <= total; i++) {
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
      cmp.progress(id, i, total)
      if (i % 25 === 0) await doc.cleanup() // drop cached fonts / images of finished pages
      await new Promise((r) => setTimeout(r, 0)) // let cancel messages in
    }
    await flush()
    canvas.width = canvas.height = 1

    const pick = choose({ original, lossless, image: imageTotal })
    if (pick === 'lossless' && losslessBytes) {
      await cmp.part(id, 'lossless', 0, losslessBytes)
      return cmp.done(id, { choice: 'lossless', pages: total, parts: 1, out: losslessBytes.length })
    }
    if (pick === 'original') return cmp.done(id, { choice: 'original', pages: total, parts: 1, out: original })
    cmp.done(id, { choice: 'image', pages: total, parts: partIdx, out: imageTotal })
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

async function countPages(data: Uint8Array): Promise<number> {
  try { return (await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false })).getPageCount() } catch { return 0 }
}
