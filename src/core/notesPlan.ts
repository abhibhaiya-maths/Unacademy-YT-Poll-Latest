// Class Notes / Giveaway PDFs: the rules that decide sizes, names and captions (no Electron here, so it is tested).

/** Telegram bots may send 50 MB; every piece stays well under it so slow internet never times out. */
export const PART_MAX = 19 * 1024 * 1024
/** Bigger files than this are refused before reading (they would not fit the compressor's memory). */
export const INPUT_MAX = 700 * 1024 * 1024
/** Above this the text-keeping clean-up is skipped (slow on big files; they are scans / board pages anyway). */
export const LOSSLESS_MAX = 20 * 1024 * 1024
/** Files between these sizes are done by two windows at once (first half / second half of the pages). */
export const SPLIT_MIN = 3 * 1024 * 1024
export const SPLIT_MAX = 120 * 1024 * 1024
/** Files above this are compressed alone, never two at once. */
export const BIG_FILE = 80 * 1024 * 1024
/** A file this small is already fine for Telegram: sent as it is. */
export const SMALL_ENOUGH = 1.5 * 1024 * 1024

export type NotesTab = 'notes' | 'gift'

/** Lowest sharpness used to make a big file fit ONE Telegram message (still clear on a phone). */
export const ONE_PART_MIN_DPI = 85
/**
 * A file came out bigger than one Telegram message. Pick a lower sharpness that should make it fit in one
 * (picture size grows with dpi², a lower JPEG quality saves about a quarter more). null = cannot fit.
 */
export function onePartSettings(outBytes: number, dpi: number, jpeg: number = QUALITY.jpeg): { dpi: number; jpeg: number } | null {
  if (!(outBytes > PART_MAX)) return null
  const f = (0.85 * PART_MAX) / outBytes
  const d1 = Math.floor(dpi * Math.sqrt(f))
  if (d1 >= 100) return { dpi: d1, jpeg }
  const d2 = Math.floor(dpi * Math.sqrt(f / 0.75))
  if (d2 >= ONE_PART_MIN_DPI) return { dpi: Math.min(d2, dpi - 1), jpeg: Math.min(jpeg, 0.62) }
  return dpi > ONE_PART_MIN_DPI ? { dpi: ONE_PART_MIN_DPI, jpeg: Math.min(jpeg, 0.62) } : null
}
/** Join neighbouring pieces while together they still fit one message: [12, 5, 9] MB -> [[0, 1], [2]]. */
export function groupParts(sizes: number[], max: number = PART_MAX * 0.97): number[][] {
  const out: number[][] = []
  let cur: number[] = [], sum = 0
  sizes.forEach((sz, k) => {
    if (cur.length && sum + sz > max) { out.push(cur); cur = []; sum = 0 }
    cur.push(k); sum += sz
  })
  if (cur.length) out.push(cur)
  return out
}
export const QUALITY = { dpi: 150, jpeg: 0.74, maxPx: 2000 } as const

export type Choice = 'original' | 'lossless' | 'image'
/**
 * Pick what to send. Options that keep real text (original / lossless clean-up) win when they are
 * not much bigger than the image version, because their text stays searchable and razor sharp.
 */
export function choose(o: { original: number; lossless: number | null; image: number | null }): Choice {
  const textBest: { kind: Choice; size: number } | null = [
    { kind: 'original' as Choice, size: o.original },
    ...(o.lossless ? [{ kind: 'lossless' as Choice, size: o.lossless }] : [])
  ].filter((c) => c.size <= PART_MAX).sort((a, b) => a.size - b.size)[0] ?? null
  if (o.image == null) return textBest?.kind ?? 'original'
  if (textBest && textBest.size <= o.image * 1.25) return textBest.kind
  return 'image'
}

/** "Limits L4.pdf" → "Limits L4 (Part 2 of 3).pdf" */
export function partFileName(name: string, i: number, n: number): string {
  const base = String(name || 'notes').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'notes'
  return n > 1 ? `${base} (Part ${i + 1} of ${n}).pdf` : `${base}.pdf`
}

/**
 * Extra lines under every PDF a teacher sends (only for the accounts listed here; other teachers send
 * the plain caption). seo = the page where students can download every class's notes.
 */
export const NOTES_FOOTER: Record<string, { seo: string; site: string }> = {
  abhiytpoll: { seo: 'https://unacademy.com/content/abhinay-sir-maths/', site: 'https://padhleindia.com' }
}
export function notesFooter(username: string | null | undefined): string {
  const f = username ? NOTES_FOOTER[username] : undefined
  if (!f) return ''
  const lines: string[] = []
  if (f.seo) lines.push(`📥 Download these notes, plus notes, question banks and PDFs from every other class, on Abhi Bhaiya's page:\n${f.seo}`)
  if (f.site) lines.push(`🌐 ${f.site}`)
  return lines.join('\n\n')
}

export function notesCaption(o: { tab: NotesTab; title: string; fileName: string; group: string | null; date: string; part: number; parts: number; footer?: string }): string {
  const head = o.tab === 'gift' ? '🎁 Free Giveaway' : '📘 Class Notes'
  const title = (o.title || '').trim().slice(0, 120) || String(o.fileName || '').replace(/\.pdf$/i, '').slice(0, 120)
  const meta = [o.group, o.date].filter(Boolean).join(' · ')
  const part = o.parts > 1 ? `Part ${o.part + 1} of ${o.parts}` : ''
  const body = [title ? `${head} · ${title}` : head, meta, part].filter(Boolean).join('\n')
  // Telegram allows 1024 characters under a file: the footer always fits, the title is trimmed first
  return (o.footer ? body.slice(0, 1000 - o.footer.length - 2) + '\n\n' + o.footer : body).slice(0, 1000)
}

export function mb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB'
  const m = bytes / (1024 * 1024)
  return (m < 10 ? m.toFixed(1) : Math.round(m).toString()) + ' MB'
}

/** Render scale for one page: 150 DPI, but the long side never above maxPx (huge board pages). */
export function pageScale(widthPt: number, heightPt: number, dpi: number = QUALITY.dpi, maxPx: number = QUALITY.maxPx): number {
  const s = dpi / 72
  const long = Math.max(widthPt, heightPt) * s
  return long > maxPx ? s * (maxPx / long) : s
}

/** Size hint shown next to each file so the teacher can decide what to compress. */
export function sizeHint(bytes: number): 'small' | 'medium' | 'must' {
  return bytes <= SMALL_ENOUGH ? 'small' : bytes > PART_MAX ? 'must' : 'medium'
}

/** Only real PDF files (by name and by the first bytes). */
export const looksLikePdf = (name: string, head?: Uint8Array) =>
  /\.pdf$/i.test(name) && (!head || (head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d))
