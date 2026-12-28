import { type ReactNode, useState } from 'react'

type Award = { name: string; value: string } | null
type TopRow = { rank: number; name: string; correct: number; classes: number; badges: string[] }
type Board = { days: 15 | 30; from: number; classes: number; students: number; champion: Award; regular: Award; speed: Award; streak: Award; rising: Award; top: TopRow[] }
export type HofView = { activeGroup: string | null; lastGroup?: string | null; groups: { id: string; label: string }[]; legacyBoards: { 15: Board; 30: Board }; boards: { 15: Board; 30: Board }; syncing: boolean; offline: boolean; pending: number; syncedAt: number | null }

const BADGE: Record<string, string> = { champion: '👑', regular: '🔥', speed: '⚡', streak: '📅', rising: '🌱' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (t: number) => {
  const d = new Date(t)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

function updated(v: HofView, now: number) {
  if (v.syncing) return 'Updating…'
  if (v.offline) return v.pending > 0 ? `Offline · ${plural(v.pending, 'Class', 'Classes')} Will Upload Later` : 'Offline · Showing Saved Data'
  if (!v.syncedAt) return 'Saved On This Computer'
  const m = Math.floor((now - v.syncedAt) / 60_000)
  if (m < 1) return 'Updated Just Now'
  if (m < 60) return `Updated ${m} Min Ago`
  const h = Math.floor(m / 60)
  return h < 24 ? `Updated ${h}h Ago` : `Updated ${day(v.syncedAt)}`
}

function Card({ cls, icon, label, award, hint }: { cls: string; icon: string; label: string; award: Award; hint: string }) {
  return (
    <div className={'hof-aw ' + cls}>
      <div className="hof-awh"><span>{icon}</span>{label}</div>
      <div className={'hof-awn' + (award ? '' : ' q')}>{award ? award.name : '?'}</div>
      <div className="hof-aws">{award ? award.value : hint}</div>
    </div>
  )
}

/** Hall of Fame: shown after sign-in (before the class) and from the 🏆 button. Built from the last 15 / 30 days of classes. */
export default function HallOfFame({ v, teacher, inClass, canSwitch, onSwitch, onStart, tools }: { v: HofView | undefined; teacher: string; inClass: boolean; canSwitch: boolean; onSwitch: () => void; onStart: () => void; tools?: ReactNode }) {
  const [days, setDays] = useState<15 | 30>(30)
  const [busy, setBusy] = useState(false)
  const [legacy, setLegacy] = useState(false)
  const b = legacy ? v?.legacyBoards?.[days] : v?.boards?.[days]
  const group = v?.groups.find(g => g.id === v.activeGroup)?.label ?? 'Class' 
  const now = Date.now()
  const empty = !b || b.classes === 0 || b.top.length === 0
  const who = teacher.trim() ? `${teacher.trim()}'s Classes` : 'Your Classes'
  const refresh = async () => {
    if (busy) return
    setBusy(true)
    try {
      await window.api.hofRefresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="hof" aria-label="Hall Of Fame">
      <div className="hof-body">
      <div className="hof-hero">
        <span className="tr" aria-hidden>🏆</span>
        <div className="hh">
          <h1>Hall Of Fame</h1>
          <p title={who}>{legacy ? 'Old History (All Classes)' : group}{b && b.classes > 0 ? ` · ${plural(b.students, 'Student')}` : ''}</p>
        </div>
        <button className="chip hof-change" disabled={!canSwitch} onClick={onSwitch}>Change</button>
      </div>
      {(legacy || (v?.legacyBoards?.[30]?.classes ?? 0) > 0) && <div className="hof-history"><button className="hof-classlink" onClick={() => setLegacy(!legacy)}>{legacy ? `◀ Back To ${group}` : 'View Old History (Before Class-Wise)'}</button>{legacy && <small>These Older Classes Had No Class Label, So They Are Kept Separate.</small>}</div>}
      <div className="hof-tabs" role="tablist">
        {([15, 30] as const).map((d) => (
          <button key={d} role="tab" aria-selected={days === d} className={'hof-tab' + (days === d ? ' on' : '')} onClick={() => setDays(d)}>
            Last {d} Days
          </button>
        ))}
        <button className={'hof-ref' + (busy || v?.syncing ? ' spin' : '')} title="Refresh (Gets Classes From Every Computer)" onClick={refresh} disabled={busy}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
        </button>
      </div>
      <div className={'hof-upd' + (v?.offline ? ' off' : '')}>
        {v ? updated(v, now) : 'Loading…'}
        {b && b.classes > 0 ? ` · ${day(Math.max(b.from, now - days * 86_400_000))} – ${day(now)}` : ''}
      </div>

      <div className="hof-champ">
        <div className="hof-av" aria-hidden>{b?.champion ? (Array.from(b.champion.name.trim())[0] ?? '?').toUpperCase() : '?'}</div>
        <div className="hof-cb">
          <div className="hof-cl">CHAMPION · {days} DAYS</div>
          <div className="hof-cn"><span className="hof-cr" aria-hidden>👑</span><span className="hof-cnt">{b?.champion ? b.champion.name : 'Could Be You!'}</span></div>
          <div className="hof-cs">{b?.champion ? b.champion.value : 'Most Correct Answers Wins The Crown'}</div>
        </div>
      </div>

      <div className="hof-grid">
        <Card cls="reg" icon="🔥" label="Most Regular" award={b?.regular ?? null} hint="Never Miss A Class" />
        <Card cls="spd" icon="⚡" label="Speed King" award={b?.speed ?? null} hint="Answer The Fastest" />
        <Card cls="stk" icon="📅" label="Longest Streak" award={b?.streak ?? null} hint="Come Every Class" />
        <Card cls="ris" icon="🌱" label="Rising Star" award={b?.rising ?? null} hint="Climb The Ranks" />
      </div>

      <div className="hof-sec">
        Top Learners{!empty && <small>Correct · Classes</small>}
      </div>
      {empty ? (
        <div className="hof-empty">
          <div className="hof-e1" aria-hidden>💬</div>
          <div className="hof-e2">Answer Polls In Live Chat</div>
          <div className="hof-e3">Your Name Appears Here From The Next Class</div>
        </div>
      ) : (
        <ol className="hof-list" key={days}>
          {b!.top.map((r) => (
            <li key={r.rank} className={r.rank <= 3 ? 'm' + r.rank : ''}>
              <b>{r.rank}</b>
              <span className="hof-n" title={r.name}>{r.name}</span>
              <span className="hof-bd">{r.badges.map((x) => BADGE[x]).join('')}</span>
              <span className="hof-p">{r.correct} · {r.classes}</span>
            </li>
          ))}
        </ol>
      )}
      {tools}
      </div>
      <button className="hof-go" onClick={onStart}>{inClass ? '◀ Back To Class' : `▶ Start ${group}`}</button>
    </section>
  )
}
