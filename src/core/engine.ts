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
export type GroupRow = { rank: number; channelId: string; name: string; secs: number; ans?: string }
export type Participant = { id: number; name: string; avatar?: string }
type Attempt = { answer: string; secs: number }
export type Group = { key: string; label: string; right: boolean; count: number; rows: GroupRow[] }
export type Bar ={ key: string; label: string; count: number; pct: number; right: boolean }
export type SecondRow = { rank: number; channelId: string; name: string; secs: number; from: string; to: string }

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
  private people = new Map<string, Participant>()
  private recent: Participant[] = []
  private attempts = new Map<string, { entries: Attempt[]; changes: number; last: string }>()
  open = false
  startedAt = 0
  mode: Mode = 'single'

  start(now: number = Date.now(), mode: Mode = this.mode) {
    this.votes.clear()
    this.people.clear()
    this.recent = []
    this.attempts.clear()
    this.startedAt = now
    this.mode = mode
    this.open = true
  }
  stop() {
    this.open = false
  }
  clear() {
    this.votes.clear()
    this.people.clear()
    this.recent = []
    this.attempts.clear()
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
    const prior = this.attempts.get(key)
    if (prior) {
      if (prior.last !== answer) {
        prior.changes++
        prior.last = answer
        // Keep first answer and most recent 49 distinct changes; count all changes.
        if (prior.entries.length >= 50) prior.entries.splice(1, 1)
        prior.entries.push({ answer, secs: this.secs(m.at) })
      }
      return false // scoring still uses first valid answer
    }
    const name = clean(m.name, MAX_NAME) || 'Student'
    const avatar = typeof m.avatar === 'string' && /^https:\/\/(?:yt3\.ggpht\.com|yt3\.googleusercontent\.com)\//i.test(m.avatar) && m.avatar.length <= 2048 ? m.avatar : undefined
    const participant = { id: this.people.size + 1, name, ...(avatar ? { avatar } : {}) }
    this.people.set(key, participant)
    this.recent.push(participant)
    if (this.recent.length > 30) this.recent.shift()
    this.attempts.set(key, { entries: [{ answer, secs: this.secs(m.at) }], changes: 0, last: answer })
    this.votes.set(key, { channelId: key, name, answer, at: m.at })
    return true
  }

  /** Safe live projection: no answers, timestamps, correctness or channel IDs. */
  participants(limit = 18): Participant[] {
    // Iterate newest entries only without copying all votes into renderer messages.
    const n = Math.max(0, Math.min(30, Math.floor(limit)))
    return n ? this.recent.slice(-n).map(p => ({ ...p })) : []
  }

  /** Paginated respondent lookup for all students, not just ranked rows. */
  respondents(query: string, offset: number) {
    if (this.open) return { rows: [], more: false }
    const q = clean(query, 60).toLowerCase(), rows: { key: string; name: string; avatar?: string; changes: number }[] = []
    let seen = 0
    for (const [key,p] of this.people) {
      if (!p.name.toLowerCase().includes(q)) continue
      if (seen++ < offset) continue
      if (rows.length === 25) return { rows, more: true }
      rows.push({ key, name: p.name, avatar: p.avatar, changes: this.attempts.get(key)?.changes ?? 0 })
    }
    return { rows, more: false }
  }

  /** Main process must gate this until reveal. Current poll only. */
  history(key: string) {
    const p = this.people.get(key), h = this.attempts.get(key)
    if (this.open || !p || !h) return null
    return { name: p.name, avatar: p.avatar, changes: h.changes, omitted: Math.max(0, h.changes + 1 - h.entries.length), entries: h.entries.map(e => ({ ...e })) }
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
        rows: hit.slice(0, limit).map((v, i) => ({ rank: i + 1, channelId: v.channelId, name: v.name, secs: this.secs(v.at), ...(showAns ? { ans: labelFor(this.mode, v.answer) } : {}) }))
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

  /** Right on the 2nd try: changed exactly once (2 different answers), 1st wrong, 2nd correct. */
  private secondTryOf(key: string, correct: string): Attempt | null {
    const h = this.attempts.get(key)
    if (!h || h.changes !== 1 || h.entries.length !== 2) return null
    const [first, second] = h.entries
    return first.answer !== correct && second.answer === correct ? second : null
  }

  /**
   * "2nd Try" board for one question: students who changed their answer exactly once, from wrong to correct,
   * ranked by the time of the correct 2nd answer. Students who switch 3+ times are never in it.
   * Display only: scoring (main board, Overall, Hall of Fame) still uses the first answer.
   */
  secondTry(correct: string, limit = 50): { count: number; rows: SecondRow[] } {
    if (this.open) return { count: 0, rows: [] }
    const hits: { key: string; first: string; at: Attempt }[] = []
    for (const key of this.votes.keys()) {
      const at = this.secondTryOf(key, correct)
      if (at) hits.push({ key, first: this.attempts.get(key)!.entries[0].answer, at })
    }
    hits.sort((a, b) => a.at.secs - b.at.secs || (this.votes.get(a.key)!.name).localeCompare(this.votes.get(b.key)!.name))
    return {
      count: hits.length,
      rows: hits.slice(0, Math.max(0, limit)).map((h, i) => ({ rank: i + 1, channelId: h.key, name: this.votes.get(h.key)!.name, secs: h.at.secs, from: labelFor(this.mode, h.first), to: labelFor(this.mode, h.at.answer) }))
    }
  }

  toCsv(correct: string | null): string {
    const esc = csvCell
    const rows = [...this.votes.entries()].sort((a, b) => a[1].at - b[1].at)
    return (
      'name,answer,correct,seconds_taken,second_try\n' +
      rows
        .map(([key, v]) => {
          const second = correct ? this.secondTryOf(key, correct) : null
          return [esc(v.name), esc(labelFor(this.mode, v.answer)), correct ? (v.answer === correct ? 'yes' : 'no') : '', this.secs(v.at), second ? 'yes (' + second.secs + 's)' : ''].join(',')
        })
        .join('\n')
    )
  }
}
