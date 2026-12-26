import { fadeRef } from './scrollFade'
import { useEffect, useState } from 'react'
import { Portrait } from './ParticipantGlobe'
export type History = NonNullable<Awaited<ReturnType<typeof window.api.pollHistory>>>

const ord = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th')

/** One student's answers in this poll, in order. Only the first one counts; many changes = guessing. */
export default function AnswerHistory({ data, onClose }: { data: History; onClose: () => void }) {
  const first = data.entries[0]?.answer ?? '—'
  const tries = new Set(data.entries.map((e) => e.answer)).size
  const guess = data.changes >= 2
  return (
    <div className="ahshade" onClick={onClose}>
      <section className="ahdialog" role="dialog" aria-modal="true" aria-label="Answer History" onClick={(e) => e.stopPropagation()}>
        <div className="ahhead">
          <Portrait name={data.name} avatar={data.avatar} />
          <div>
            <strong>{data.name}</strong>
            <small>{data.changes === 0 ? 'Answered Once' : `Changed ${data.changes} ${data.changes === 1 ? 'Time' : 'Times'}`}</small>
          </div>
          <button className="ahx" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className={'ahverdict ' + (guess ? 'guess' : data.changes ? 'changed' : 'once')}>
          <span className="ahv-ico" aria-hidden>{guess ? '🎲' : data.changes ? '↺' : '✓'}</span>
          <span>
            <b>{guess ? 'Guessing Alert' : data.changes ? 'Changed Answer' : 'One Clean Answer'}</b>
            {guess ? `Tried ${tries} Different Answers. Only The First One (${first}) Counted.` : data.changes ? `Only The First Answer (${first}) Counted.` : `Counted Answer: ${first}`}
          </span>
        </div>
        <ol className="ahlist">
          {data.entries.map((a, i) => (
            <li key={i} className={i === 0 ? 'first' : ''}>
              <span className="ahstep">{ord(i + 1 + (i > 0 ? data.omitted : 0))}</span>
              <b className="ahans">{a.answer}</b>
              <time>{a.secs.toFixed(1)}s</time>
              <span className="ahtag">{i === 0 ? 'Counted' : 'Ignored'}</span>
            </li>
          ))}
        </ol>
        {!!data.omitted && <small className="ahomit">{data.omitted} More Changes In Between Are Not Shown.</small>}
        <button className="btn ahback" onClick={onClose}>◀ Back To Results</button>
      </section>
    </div>
  )
}

export function RespondentLookup({ onChoose, onClose }: { onChoose: (key: string) => void; onClose: () => void }) {
  const [q, setQ] = useState(''), [offset, setOffset] = useState(0)
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.api.pollRespondents>>>({ rows: [], more: false })
  useEffect(() => {
    let alive = true
    window.api.pollRespondents(q, offset).then((r) => { if (alive) setResult(r ?? { rows: [], more: false }) })
    return () => { alive = false }
  }, [q, offset])
  return (
    <div className="ahshade" onClick={onClose}>
      <section className="ahdialog tall" role="dialog" aria-modal="true" aria-label="All Students" onClick={(e) => e.stopPropagation()}>
        <div className="ahhead">
          <div><strong>Find A Student</strong><small>Tap A Name To See Every Answer They Typed</small></div>
          <button className="ahx" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <input className="ahinput" placeholder="🔍 Search Student Name" value={q} maxLength={60} onChange={(e) => { setQ(e.target.value); setOffset(0) }} />
        <div className="ahlegend" aria-label="Badges"><span><em className="ahflag">↺ 1</em> Changed Once</span><span><em className="ahflag guess">🎲 3</em> Changed 2+ Times · Guessing</span></div>
        <div className="ahbody" ref={fadeRef}>
          <div className="ahresults">
            {result.rows.map((r) => (
              <button className="ahstudent" key={r.key} onClick={() => onChoose(r.key)}>
                <Portrait name={r.name} avatar={r.avatar} />
                <span>{r.name}</span>
                {(r.changes ?? 0) >= 2 ? <em className="ahflag guess">🎲 {r.changes}</em> : (r.changes ?? 0) === 1 ? <em className="ahflag">↺ 1</em> : null}
                <span className="ahgo">›</span>
              </button>
            ))}
          </div>
          {!result.rows.length && <small className="ahomit">{q.trim() ? `No Student Named “${q.trim()}” Answered This Poll` : 'No Answers Yet'}</small>}
        </div>
        {(offset > 0 || result.more) && (
          <div className="ahpager">
            <button className="btn" disabled={offset === 0} onClick={() => setOffset((n) => Math.max(0, n - 25))}>◀ Previous</button>
            <button className="btn" disabled={!result.more} onClick={() => setOffset((n) => n + 25)}>Next ▶</button>
          </div>
        )}
      </section>
    </div>
  )
}
