/**
 * Hall of Fame: who keeps coming to a teacher's classes, who answers best, who is fastest.
 * Pure logic only (no Electron, no network) so every rule here is unit-tested.
 *
 * One CLASS = one live link on one day. For each class we keep a compact summary per student
 * (channel id -> name, correct answers, answers given, time on correct answers, wrote in chat).
 * Rankings are built from the classes held in a rolling window (last 15 or last 30 days).
 */

/** Per student in one class: [name, correct, answered, tenths of a second spent on correct answers, wrote in chat 0/1] */
export type StudentAgg = [string, number, number, number, number]
export type ClassAgg = { polls: number; st: Record<string, StudentAgg> }
export type ClassRecord = { key: string; heldAt: number; polls: number; st: Record<string, StudentAgg> }
export type PollLike = { correct: string; results: { key: string; name: string; option: string; secs: number }[] }

export const WINDOWS = [15, 30] as const
export type WindowDays = (typeof WINDOWS)[number]
export const KEEP_DAYS = 60 // raw class summaries older than this are deleted (server + this computer)
export const SPEED_MIN_CORRECT = 10 // Speed King needs at least this many correct answers (no lucky one-off wins)
export const REGULAR_MIN_CLASSES = 2 // Most Regular / Streak need at least 2 classes in the window
export const RISING_MIN_CLASSES = 4 // Rising Star compares the older half of the window with the newer half
export const RISING_MIN_JUMP = 3 // ...and needs a climb of at least 3 places
export const TOP_N = 10
const MAX_STUDENTS = 5000 // safety cap for one class summary
const DAY = 86_400_000

const name = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || 'Unknown'
const okId = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 64

/** A class = one live video on one (local) day. */
export function classKey(videoId: string, at: number, tzOffsetMin = new Date(at).getTimezoneOffset()): string {
  const d = new Date(at - tzOffsetMin * 60_000).toISOString().slice(0, 10)
  return `${videoId}_${d}`
}

export const emptyAgg = (): ClassAgg => ({ polls: 0, st: {} })

/** Summary of the polls (and chat) of the current run of the app. */
export function aggFromPolls(polls: PollLike[], chatters: Map<string, string> | Record<string, string>): ClassAgg {
  const out = emptyAgg()
  for (const p of polls) {
    if (!p || !Array.isArray(p.results)) continue
    out.polls++
    for (const r of p.results) {
      if (!okId(r?.key)) continue
      const row = out.st[r.key] ?? (out.st[r.key] = [name(r.name), 0, 0, 0, 0])
      row[0] = name(r.name)
      row[2]++
      if (r.option === p.correct) {
        row[1]++
        row[3] += Math.max(0, Math.round((Number(r.secs) || 0) * 10))
      }
    }
  }
  const chat = chatters instanceof Map ? [...chatters.entries()] : Object.entries(chatters ?? {})
  for (const [id, n] of chat) {
    if (!okId(id)) continue
    const row = out.st[id] ?? (out.st[id] = [name(n), 0, 0, 0, 0])
    row[4] = 1
  }
  return out
}

/** Adds two summaries (an earlier run of the app for the same class + the current run). */
export function mergeAgg(a: ClassAgg, b: ClassAgg): ClassAgg {
  const out: ClassAgg = { polls: (a?.polls ?? 0) + (b?.polls ?? 0), st: {} }
  for (const src of [a?.st ?? {}, b?.st ?? {}]) {
    for (const [id, r] of Object.entries(src)) {
      if (!okId(id) || !Array.isArray(r)) continue
      const o = out.st[id]
      if (!o) out.st[id] = [name(r[0]), num(r[1]), num(r[2]), num(r[3]), r[4] ? 1 : 0]
      else {
        o[0] = name(r[0]) // newest name wins (students can rename their channel)
        o[1] += num(r[1])
        o[2] += num(r[2])
        o[3] += num(r[3])
        o[4] = o[4] || r[4] ? 1 : 0
      }
    }
  }
  return out
}
const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0)

/** Cleans a class record that came from disk or the server (never trust stored data). */
export function cleanRecord(x: any): ClassRecord | null {
  if (!x || typeof x.key !== 'string' || !/^[\w-]{3,40}_\d{4}-\d{2}-\d{2}$/.test(x.key)) return null
  const heldAt = typeof x.heldAt === 'number' ? x.heldAt : Date.parse(x.heldAt ?? x.held_at)
  if (!Number.isFinite(heldAt)) return null
  const st: Record<string, StudentAgg> = {}
  let n = 0
  for (const [id, r] of Object.entries(x.st ?? x.students ?? {})) {
    if (!okId(id) || !Array.isArray(r) || ++n > MAX_STUDENTS) continue
    st[id] = [name(r[0]), num(r[1]), num(r[2]), num(r[3]), r[4] ? 1 : 0]
  }
  return { key: x.key, heldAt, polls: num(x.polls), st }
}

/** Server copy + this computer's unsent copies: the newer / bigger copy of a class wins. */
export function mergeRecords(...lists: ClassRecord[][]): ClassRecord[] {
  const m = new Map<string, ClassRecord>()
  for (const list of lists)
    for (const r of list) {
      const o = m.get(r.key)
      if (!o || r.polls > o.polls || (r.polls === o.polls && Object.keys(r.st).length >= Object.keys(o.st).length)) m.set(r.key, r)
    }
  return [...m.values()].sort((a, b) => a.heldAt - b.heldAt)
}

export type Award = { name: string; value: string } | null
export type TopRow = { rank: number; name: string; correct: number; classes: number; badges: string[] }
export type Board = {
  days: WindowDays
  from: number // start of the window (ms)
  classes: number
  students: number
  champion: Award
  regular: Award
  speed: Award
  streak: Award
  rising: Award
  top: TopRow[]
}

type Tot = { id: string; name: string; correct: number; answered: number; tenths: number; attended: number; lastSeen: number }

function totals(classes: ClassRecord[]): Map<string, Tot> {
  const m = new Map<string, Tot>()
  for (const c of classes) {
    for (const [id, r] of Object.entries(c.st)) {
      const attended = r[2] > 0 || r[4] === 1
      if (!attended) continue
      const t = m.get(id) ?? { id, name: r[0], correct: 0, answered: 0, tenths: 0, attended: 0, lastSeen: 0 }
      if (c.heldAt >= t.lastSeen) {
        t.name = r[0]
        t.lastSeen = c.heldAt
      }
      t.correct += r[1]
      t.answered += r[2]
      t.tenths += r[3]
      t.attended++
      m.set(id, t)
    }
  }
  return m
}
const byScore = (a: Tot, b: Tot) => b.correct - a.correct || a.tenths - b.tenths || b.attended - a.attended || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)

/** Builds the Hall of Fame for the last `days` days (rolling: every day the oldest day drops off). */
export function buildBoard(all: ClassRecord[], days: WindowDays, now: number): Board {
  const from = now - days * DAY
  // a link with no poll (e.g. testing on someone else's stream) is not a class
  const classes = all.filter((c) => c.heldAt >= from && c.heldAt <= now + DAY && c.polls > 0).sort((a, b) => a.heldAt - b.heldAt)
  const tot = totals(classes)
  const list = [...tot.values()]
  const ranked = list.filter((t) => t.correct > 0).sort(byScore)
  const C = classes.length

  const champ = ranked[0]
  const champion: Award = champ ? { name: champ.name, value: `${champ.correct} Correct Answer${champ.correct === 1 ? '' : 's'} · ${champ.attended} Class${champ.attended === 1 ? '' : 'es'}` } : null

  let regular: Award = null
  let regId = ''
  if (C >= REGULAR_MIN_CLASSES) {
    const r = [...list].sort((a, b) => b.attended - a.attended || byScore(a, b))[0]
    if (r && r.attended >= REGULAR_MIN_CLASSES) {
      regular = { name: r.name, value: `${r.attended} / ${C} Classes` }
      regId = r.id
    }
  }

  let speed: Award = null
  let speedId = ''
  const fast = list.filter((t) => t.correct >= SPEED_MIN_CORRECT).sort((a, b) => a.tenths / a.correct - b.tenths / b.correct || byScore(a, b))[0]
  if (fast) {
    speed = { name: fast.name, value: `${(fast.tenths / fast.correct / 10).toFixed(1)}s Average` }
    speedId = fast.id
  }

  // current streak = classes in a row up to the latest class, without a miss
  let streak: Award = null
  let streakId = ''
  if (C >= REGULAR_MIN_CLASSES) {
    let best: { t: Tot; n: number } | null = null
    for (const t of list) {
      let n = 0
      for (let i = classes.length - 1; i >= 0; i--) {
        const r = classes[i].st[t.id]
        if (r && (r[2] > 0 || r[4] === 1)) n++
        else break
      }
      if (n >= REGULAR_MIN_CLASSES && (!best || n > best.n || (n === best.n && byScore(t, best.t) < 0))) best = { t, n }
    }
    if (best) {
      streak = { name: best.t.name, value: `${best.n} Classes In A Row` }
      streakId = best.t.id
    }
  }

  // rising star: rank in the older half vs the newer half of the window
  let rising: Award = null
  let risingId = ''
  if (C >= RISING_MIN_CLASSES) {
    const half = Math.floor(C / 2)
    const rankOf = (cs: ClassRecord[]) => {
      const r = [...totals(cs).values()].filter((t) => t.correct > 0).sort(byScore)
      return new Map(r.map((t, i) => [t.id, i + 1]))
    }
    const older = rankOf(classes.slice(0, half))
    const newer = rankOf(classes.slice(half))
    let best: { id: string; from: number; to: number } | null = null
    for (const [id, to] of newer) {
      const f = older.get(id)
      if (!f || f - to < RISING_MIN_JUMP) continue
      if (!best || f - to > best.from - best.to || (f - to === best.from - best.to && to < best.to)) best = { id, from: f, to }
    }
    if (best) {
      rising = { name: tot.get(best.id)!.name, value: `Rank ${best.from} → ${best.to}` }
      risingId = best.id
    }
  }

  const top: TopRow[] = ranked.slice(0, TOP_N).map((t, i) => {
    const badges: string[] = []
    if (i === 0) badges.push('champion')
    if (t.id === regId) badges.push('regular')
    if (t.id === speedId) badges.push('speed')
    if (t.id === streakId) badges.push('streak')
    if (t.id === risingId) badges.push('rising')
    return { rank: i + 1, name: t.name, correct: t.correct, classes: t.attended, badges }
  })

  return { days, from, classes: C, students: list.length, champion, regular, speed, streak, rising, top }
}

/** Drops class summaries older than KEEP_DAYS. */
export const prune = (all: ClassRecord[], now: number) => all.filter((c) => c.heldAt >= now - KEEP_DAYS * DAY)
