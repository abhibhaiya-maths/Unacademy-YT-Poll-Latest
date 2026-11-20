import type { ChatMessage, Mode, Option } from './types.ts'
import { OPTIONS } from './types.ts'
import { parseFor, parseAnswer, labelFor } from './answers.ts'

export { parseAnswer }

const MAX_NAME = 60
const MAX_TEXT = 200
/** Strip control + bidi/invisible characters, collapse spaces, cap length. */
export function clean(s: string, max: number): string {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}
/** CSV cell safe against spreadsheet formula injection (=, +, -, @, tab, CR at the start). */
export function csvCell(s: string): string {
  let v = String(s ?? '')
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
}
export type Vote = { channelId: string; name: string; answer: string; at: number }
export type Row = { rank: number; channelId: string; name: string; at: number; secs: number }
export type GroupRow = { rank: number; name: string; secs: number; ans?: string }
export type Group = { key: string; label: string; right: boolean; count: number; rows: GroupRow[] }
export type Bar ={ key: string; label: string; count: number; pct: number; right: boolean }

/** Integer percentages that always sum to 100 (largest-remainder). All zeros if total is 0. */
function shares(counts: number[], total: number): number[] {
  const out = counts.map(() => 0)
  if (!total) return out
  const raw = counts.map((c, i) => ({ i, f: (c * 100) / total }))
  raw.forEach((r) => (out[r.i] = Math.floor(r.f)))
  let left = 100 - out.reduce((a, b) => a + b, 0)
  raw.sort((a, b) => b.f - Math.floor(b.f) - (a.f - Math.floor(a.f)))
  for (let i = 0; left > 0 && i < raw.length; i++) if (counts[raw[i].i] > 0) (out[raw[i].i]++, left--)
  return out
}

export class PollEngine {
  private votes = new Map<string, Vote>()
  open = false
  startedAt = 0
  mode: Mode = 'single'

  start(now: number = Date.now(), mode: Mode = this.mode) {
    this.votes.clear()
    this.startedAt = now
    this.mode = mode
    this.open = true
  }
  stop() {
    this.open = false
  }
  clear() {
    this.votes.clear()
    this.open = false
  }
  /** Switch poll type right away (not only at Start Poll) so the screen never shows the previous type's data. */
  setMode(mode: Mode) {
    this.mode = mode
    this.clear()
  }

  /** First valid answer per student wins. Returns true if counted. */
  ingest(m: ChatMessage): boolean {
    if (!this.open || m.backlog) return false
    const answer = parseFor(this.mode, clean(m.text, MAX_TEXT))
    if (!answer) return false
    const key = m.channelId || 'name:' + m.name
    if (this.votes.has(key)) return false
    this.votes.set(key, { channelId: key, name: clean(m.name, MAX_NAME) || 'Student', answer, at: m.at })
    return true
  }

  total() {
    return this.votes.size
  }

  /** A-D tallies (single: one per student; multi: a student counts toward every option they picked). */
  counts(): Record<Option, number> {
    const c: Record<Option, number> = { A: 0, B: 0, C: 0, D: 0 }
    for (const v of this.votes.values()) for (const o of v.answer.split(',')) if (o in c) c[o as Option]++
    return c
  }

  percents(): Record<Option, number> {
    const c = this.counts()
    const t = this.total()
    const p: Record<Option, number> = { A: 0, B: 0, C: 0, D: 0 }
    if (this.mode === 'multi') {
      // each option = share of students who picked it (can add up to more than 100)
      OPTIONS.forEach((o) => (p[o] = t ? Math.round((c[o] * 100) / t) : 0))
      return p
    }
    const s = shares(OPTIONS.map((o) => c[o]), t)
    OPTIONS.forEach((o, i) => (p[o] = s[i]))
    return p
  }

  /** Bars to draw for the current poll type. `correct` marks the right ones once revealed. */
  bars(correct: string | null): Bar[] {
    const t = this.total()
    if (this.mode === 'single' || this.mode === 'multi') {
      const c = this.counts()
      const p = this.percents()
      const right = (o: string) => !!correct && (this.mode === 'multi' ? correct.split(',').includes(o) : correct === o)
      return OPTIONS.map((o) => ({ key: o, label: o, count: c[o], pct: p[o], right: right(o) }))
    }
    const tally = new Map<string, number>()
    for (const v of this.votes.values()) tally.set(v.answer, (tally.get(v.answer) ?? 0) + 1)
    if (this.mode === 'tf') {
      const keys = ['TRUE', 'FALSE']
      const counts = keys.map((k) => tally.get(k) ?? 0)
      const s = shares(counts, t)
      return keys.map((k, i) => ({ key: k, label: labelFor('tf', k), count: counts[i], pct: s[i], right: correct === k }))
    }
    // integer: most common answers first
    const rows = [...tally.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
    let top = rows.slice(0, 6)
    if (correct && !top.some(([k]) => k === correct)) top = [...top.slice(0, 5), [correct, tally.get(correct) ?? 0] as [string, number]]
    return top.map(([k, n]) => ({ key: k, label: k, count: n, pct: t ? Math.round((n * 100) / t) : 0, right: correct === k }))
  }

  /** Students whose answer is exactly the correct one, fastest first. */
  leaderboard(correct: string, limit = 10): Row[] {
    return [...this.votes.values()]
      .filter((v) => v.answer === correct)
      .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((v, i) => ({ rank: i + 1, channelId: v.channelId, name: v.name, at: v.at, secs: this.secs(v.at) }))
  }

  /**
   * Students split by what they answered, fastest first (up to `limit` per group), so the teacher can see
   * who picked each wrong option too.
   * single: one group per option A-D · tf: True / False · multi + int: Correct / Wrong (each row carries its answer).
   */
  groups(correct: string, limit = 50): Group[] {
    const all = [...this.votes.values()].sort((a, b) => a.at - b.at || a.name.localeCompare(b.name))
    const make = (key: string, label: string, right: boolean, pick: (v: Vote) => boolean, showAns: boolean): Group => {
      const hit = all.filter(pick)
      return {
        key,
        label,
        right,
        count: hit.length,
        rows: hit.slice(0, limit).map((v, i) => ({ rank: i + 1, name: v.name, secs: this.secs(v.at), ...(showAns ? { ans: labelFor(this.mode, v.answer) } : {}) }))
      }
    }
    if (this.mode === 'single') return OPTIONS.map((o) => make(o, o, o === correct, (v) => v.answer === o, false))
    if (this.mode === 'tf') return ['TRUE', 'FALSE'].map((k) => make(k, labelFor('tf', k), k === correct, (v) => v.answer === k, false))
    return [
      make('RIGHT', 'Correct', true, (v) => v.answer === correct, false),
      make('WRONG', 'Wrong', false, (v) => v.answer !== correct, true)
    ]
  }

  /** Seconds taken to answer, measured from poll start (never negative). */
  secs(at: number): number {
    return Math.max(0, Math.round(((at - this.startedAt) / 1000) * 10) / 10)
  }

  /** Every counted answer with its time taken (for class-wide scoring). */
  results(): { key: string; name: string; option: string; secs: number }[] {
    return [...this.votes.values()].map((v) => ({ key: v.channelId, name: v.name, option: v.answer, secs: this.secs(v.at) }))
  }

  correctCount(correct: string) {
    let n = 0
    for (const v of this.votes.values()) if (v.answer === correct) n++
    return n
  }

  toCsv(correct: string | null): string {
    const esc = csvCell
    const rows = [...this.votes.values()].sort((a, b) => a.at - b.at)
    return (
      'name,answer,correct,seconds_taken\n' +
      rows
        .map((v) => [esc(v.name), esc(labelFor(this.mode, v.answer)), correct ? (v.answer === correct ? 'yes' : 'no') : '', this.secs(v.at)].join(','))
        .join('\n')
    )
  }
}
