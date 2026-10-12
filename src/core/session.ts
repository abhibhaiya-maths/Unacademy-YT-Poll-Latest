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
}
