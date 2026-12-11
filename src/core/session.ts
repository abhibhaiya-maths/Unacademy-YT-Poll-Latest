export type PollResult = { key: string; name: string; option: string; secs: number }
export type OverallRow = { rank: number; key: string; name: string; correct: number; polls: number; secs: number }

/**
 * Class-wide scoring across many polls.
 * 1 point per correct answer. Tie-break: lower total time on correct answers, then name.
 * Re-recording the same poll number REPLACES it, so revealing twice never double-counts.
 */
export class Session {
  private polls = new Map<number, { correct: string; results: PollResult[] }>()

  record(pollNo: number, correct: string, results: PollResult[]) {
    this.polls.set(pollNo, { correct, results })
  }

  toJSON() {
    return [...this.polls.entries()].map(([no, p]) => ({ no, correct: p.correct, results: p.results }))
  }

  /** Restores saved polls; returns the highest poll number (0 if none). */
  load(data: unknown): number {
    let max = 0
    if (!Array.isArray(data)) return 0
    for (const p of data) {
      if (typeof p?.no === 'number' && typeof p?.correct === 'string' && Array.isArray(p?.results)) {
        this.polls.set(p.no, { correct: p.correct, results: p.results })
        max = Math.max(max, p.no)
      }
    }
    return max
  }

  reset() {
    this.polls.clear()
  }

  pollCount() {
    return this.polls.size
  }

  leaderboard(limit = 10): OverallRow[] {
    const m = new Map<string, OverallRow>()
    for (const p of this.polls.values()) {
      for (const r of p.results) {
        const row = m.get(r.key) ?? { rank: 0, key: r.key, name: r.name, correct: 0, polls: 0, secs: 0 }
        row.name = r.name
        row.polls++
        if (r.option === p.correct) {
          row.correct++
          row.secs += r.secs
        }
        m.set(r.key, row)
      }
    }
    return [...m.values()]
      .filter((r) => r.correct > 0)
      .sort((a, b) => b.correct - a.correct || a.secs - b.secs || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((r, i) => ({ ...r, rank: i + 1, secs: Math.round(r.secs * 10) / 10 }))
  }

  /** Polls in order of their number. */
  private ordered() {
    return [...this.polls.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p)
  }

  /**
   * Live streaks: correct answers in a row, counted back from the latest poll.
   * A wrong answer or a skipped poll ends the streak. Only streaks of at least `min` are returned.
   */
  streaks(min = 2): Record<string, number> {
    const polls = this.ordered()
    const out: Record<string, number> = {}
    if (!polls.length) return out
    const latest = polls[polls.length - 1]
    for (const r of latest.results) {
      if (r.option !== latest.correct) continue
      let n = 0
      for (let i = polls.length - 1; i >= 0; i--) {
        const hit = polls[i].results.find((x) => x.key === r.key)
        if (!hit || hit.option !== polls[i].correct) break
        n++
      }
      if (n >= min) out[r.key] = n
    }
    return out
  }

  /** Longest run of correct answers anyone had in this class (for the report card). */
  bestStreak(): { name: string; n: number } | null {
    const polls = this.ordered()
    const run = new Map<string, number>(), best = new Map<string, { name: string; n: number }>()
    for (const p of polls) {
      const right = new Set<string>()
      for (const r of p.results) if (r.option === p.correct) {
        right.add(r.key)
        const n = (run.get(r.key) ?? 0) + 1
        run.set(r.key, n)
        if (n > (best.get(r.key)?.n ?? 0)) best.set(r.key, { name: r.name, n })
      }
      for (const k of [...run.keys()]) if (!right.has(k)) run.delete(k)
    }
    let top: { name: string; n: number } | null = null
    for (const b of best.values()) if (!top || b.n > top.n) top = b
    return top && top.n >= 2 ? top : null
  }

  /** Numbers for the end-of-class report card. */
  summary() {
    const polls = this.ordered()
    const people = new Set<string>()
    let answers = 0, right = 0, fastest: { name: string; secs: number } | null = null
    for (const p of polls) for (const r of p.results) {
      people.add(r.key); answers++
      if (r.option === p.correct) {
        right++
        if (!fastest || r.secs < fastest.secs) fastest = { name: r.name, secs: Math.round(r.secs * 10) / 10 }
      }
    }
    return { polls: polls.length, students: people.size, answers, accuracy: answers ? Math.round((right * 100) / answers) : 0, fastest, streak: this.bestStreak() }
  }

  /** Top rows for the daily card: score, answered, average time of correct answers, longest run of correct answers. */
  cardRows(limit = 10) {
    const polls = this.ordered()
    const m = new Map<string, { key: string; name: string; correct: number; answered: number; secs: number; best: number; run: number }>()
    for (const p of polls) {
      const seen = new Set<string>()
      for (const r of p.results) {
        const row = m.get(r.key) ?? { key: r.key, name: r.name, correct: 0, answered: 0, secs: 0, best: 0, run: 0 }
        row.name = r.name
        row.answered++
        seen.add(r.key)
        if (r.option === p.correct) {
          row.correct++
          row.secs += r.secs
          row.run++
          row.best = Math.max(row.best, row.run)
        } else row.run = 0
        m.set(r.key, row)
      }
      for (const row of m.values()) if (!seen.has(row.key)) row.run = 0
    }
    return [...m.values()]
      .filter((r) => r.correct > 0)
      .sort((a, b) => b.correct - a.correct || a.secs - b.secs || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((r, i) => ({ rank: i + 1, key: r.key, name: r.name, correct: r.correct, answered: r.answered, acc: Math.round((r.correct * 100) / Math.max(1, r.answered)), avg: Math.round((r.secs / r.correct) * 10) / 10, best: r.best }))
  }

  /** Fastest correct answer of the whole class (who + seconds). */
  fastestCorrect(): { key: string; name: string; secs: number } | null {
    let best: { key: string; name: string; secs: number } | null = null
    for (const p of this.polls.values()) for (const r of p.results) if (r.option === p.correct && (!best || r.secs < best.secs)) best = { key: r.key, name: r.name, secs: Math.round(r.secs * 10) / 10 }
    return best
  }
}
