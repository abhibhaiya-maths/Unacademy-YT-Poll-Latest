import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
export type Participant = { id: number; name: string; avatar?: string }
export function Portrait({ name, avatar }: {name:string;avatar?:string}) {
  const [failed,setFailed] = useState(false)
  const initials = name.trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0] ?? '').join('').toUpperCase() || '?'
  return <span className="pgportrait">{avatar && !failed ? <img src={avatar} alt="" referrerPolicy="no-referrer" draggable={false} onError={()=>setFailed(true)} /> : initials}</span>
}

// Orthographic projection of a rotating, tilted wireframe sphere. No WebGL,
// remote textures or extra libraries; response nodes remain independently readable.
function wirePaths(turn: number) {
  const front:string[] = [], back:string[] = []
  const tilt = .32, ct = Math.cos(tilt), st = Math.sin(tilt)
  const point = (lat:number, lon:number) => {
    const x = Math.cos(lat)*Math.sin(lon+turn), y = Math.sin(lat), z = Math.cos(lat)*Math.cos(lon+turn)
    return {x:90+68*x, y:90-68*(y*ct-z*st), z:y*st+z*ct}
  }
  const trace = (sample:(i:number)=>ReturnType<typeof point>, count:number) => {
    let p=sample(0)
    for(let i=1;i<=count;i++) {
      const q=sample(i)
      const segment=`M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`
      ;((p.z+q.z)>=0?front:back).push(segment); p=q
    }
  }
  for(let i=0;i<8;i++) trace(j=>point(-Math.PI/2+j*Math.PI/32,i*Math.PI/4),32)
  for(let i=-2;i<=2;i++) trace(j=>point(i*Math.PI/6,j*2*Math.PI/48),48)
  return {front:front.join(''),back:back.join('')}
}
const INITIAL = wirePaths(0)
export default function ParticipantGlobe({ people, total }: {people:Participant[];total:number}) {
  const widget = useRef<HTMLElement>(null)
  const [capacity, setCapacity] = useState(6)
  useEffect(() => {
    const el = widget.current
    if (!el) return
    const measure = () => setCapacity(el.clientWidth >= 175 ? 12 : 6)
    const observer = new ResizeObserver(measure)
    observer.observe(el); measure()
    return () => observer.disconnect()
  }, [])
  const recent = people.slice(-capacity)
  const front = useRef<SVGPathElement>(null), back = useRef<SVGPathElement>(null)
  useEffect(()=>{
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame=0, last=0, start=0
    const draw=(now:number)=>{
      if(!start) start=now
      if(!document.hidden && now-last>=50) {
        const paths=wirePaths((now-start)*.00032)
        front.current?.setAttribute('d',paths.front); back.current?.setAttribute('d',paths.back); last=now
      }
      frame=requestAnimationFrame(draw)
    }
    const update=()=>{cancelAnimationFrame(frame); if(!motion.matches && !document.hidden) frame=requestAnimationFrame(draw)}
    update(); motion.addEventListener('change',update); document.addEventListener('visibilitychange',update)
    return()=>{cancelAnimationFrame(frame);motion.removeEventListener('change',update);document.removeEventListener('visibilitychange',update)}
  },[])
  return <section ref={widget} className="pgwidget" aria-label={`${total} participants; latest names only`}>
    <div className="pgstage">
      <div className="pgsphere">
        <svg className="pggrid" viewBox="0 0 180 180" aria-hidden="true">
          <circle className="pgsurface" cx="90" cy="90" r="68"/>
          <path ref={back} className="pgback" d={INITIAL.back}/><path ref={front} className="pgfront" d={INITIAL.front}/>
          <circle className="pgboundary" cx="90" cy="90" r="68"/>
          <circle className="pgticks" cx="90" cy="90" r="77"/>
          <circle className="pgsweep" cx="90" cy="90" r="80"/>
          <g className="pgorbit"><ellipse cx="90" cy="90" rx="86" ry="29" transform="rotate(-28 90 90)"/><circle cx="15" cy="110" r="2.4"/></g>
          <g className="pgorbit pgorbit2"><ellipse cx="90" cy="90" rx="85" ry="35" transform="rotate(38 90 90)"/><circle cx="158" cy="132" r="2"/></g>
          <path className="pgcross" d="M90 4v9M90 167v9M4 90h9M167 90h9"/>
        </svg>
        <div className="pgscan" aria-hidden="true"/>
        {recent.map((p,i)=> {
          const slot=(p.id-1)%capacity
          const angle=slot*2.399963229728653-Math.PI/2
          const radius=slot===0?0:Math.sqrt(slot/(capacity-1))*31
          return <div key={p.id} className="pgperson" style={{'--px':`${50+Math.cos(angle)*radius}%`,'--py':`${50+Math.sin(angle)*radius}%`,'--delay':`${(i%5)*-.53}s`} as CSSProperties} title={p.name}>
            <div className="pgnode"><Portrait name={p.name} avatar={p.avatar}/><span className="pgname">{p.name.trim().split(/\s+/)[0]}</span></div>
          </div>
        })}
        {!recent.length && <span className="pgempty">AWAITING<br/>RESPONSES</span>}
      </div>
    </div>
    <span className="pgcaption"><i/> RESPONSES{total>recent.length?` +${total-recent.length}`:''}</span>
  </section>
}
