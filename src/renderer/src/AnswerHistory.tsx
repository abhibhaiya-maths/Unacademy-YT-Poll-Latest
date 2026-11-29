import { useEffect, useState } from 'react'
import { Portrait } from './ParticipantGlobe'
export type History = NonNullable<Awaited<ReturnType<typeof window.api.pollHistory>>>
export default function AnswerHistory({ data, onClose }: {data:History;onClose:()=>void}) {
  return <div className="ahshade" onClick={onClose}><section className="ahdialog" role="dialog" aria-modal="true" aria-label="Answer history" onClick={e=>e.stopPropagation()}>
    <div className="ahhead"><Portrait name={data.name} avatar={data.avatar}/><div><strong>{data.name}</strong><small>Answer timeline · {data.changes} changes</small></div><button className="chip" onClick={onClose} aria-label="Close answer history">✕</button></div>
    <p className="ahnote">First valid answer counts. Later changes are shown for review only.</p>
    <ol className="ahlist">{data.entries.map((a,i)=><li key={i}><span>{i===0?'Counted answer':i===data.entries.length-1?'Latest answer':'Changed answer'}</span><b>{a.answer}</b><time>{a.secs.toFixed(1)}s</time></li>)}</ol>
    {!!data.omitted&&<small>{data.omitted} earlier changes omitted from this timeline.</small>}
    <button className="btn" onClick={onClose}>Back to Results</button>
  </section></div>
}

export function RespondentLookup({onChoose,onClose}:{onChoose:(key:string)=>void;onClose:()=>void}) {
  const [q,setQ]=useState(''), [offset,setOffset]=useState(0)
  const [result,setResult]=useState<Awaited<ReturnType<typeof window.api.pollRespondents>>>({rows:[],more:false})
  useEffect(()=>{let alive=true;setResult({rows:[],more:false});window.api.pollRespondents(q,offset).then(r=>{if(alive)setResult(r)});return()=>{alive=false}},[q,offset])
  return <div className="ahshade" onClick={onClose}><section className="ahdialog" role="dialog" aria-modal="true" aria-label="All answer histories" onClick={e=>e.stopPropagation()}>
    <div className="ahhead"><div><strong>All Respondents</strong><small>Tap a profile to review answers</small></div><button className="chip" onClick={onClose}>✕</button></div>
    <input className="ahinput" placeholder="Search student name" value={q} maxLength={60} onChange={e=>{setQ(e.target.value);setOffset(0)}}/>
    <div className="ahresults">{result.rows.map(r=><button className="ahstudent" key={r.key} onClick={()=>onChoose(r.key)}><Portrait name={r.name} avatar={r.avatar}/><span>{r.name}</span><span>›</span></button>)}</div>
    {!result.rows.length&&<small>No matching respondents</small>}
    <div className="row"><button className="btn" disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-25))}>Previous</button><button className="btn" disabled={!result.more} onClick={()=>setOffset(n=>n+25)}>Next</button></div>
  </section></div>
}
