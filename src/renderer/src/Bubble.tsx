import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import logo from './logo.png'

/** Windows moves the icon itself (native drag, perfectly smooth for pen / touch / mouse); the main process
 * turns a press that did not move into "open". Elsewhere: whole-surface pointer drag; a stationary tap expands. */
const NATIVE = /Windows/i.test(navigator.userAgent)
export default function Bubble() {
  const [s, setS] = useState<any>(null)
  const [left, setLeft] = useState(0)
  const pointer = useRef<number|null>(null)
  const frame = useRef(0)
  const pos = useRef({x:0,y:0})
  useEffect(()=>()=>{ if(frame.current) cancelAnimationFrame(frame.current); if(pointer.current!==null) window.api.bubbleUp(pos.current.x,pos.current.y,true) },[])
  const down=(e:PointerEvent<HTMLDivElement>)=>{
    if(pointer.current!==null || e.button!==0) return
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current=e.pointerId; pos.current={x:e.screenX,y:e.screenY}; window.api.bubbleDown(e.screenX,e.screenY)
  }
  const move=(e:PointerEvent<HTMLDivElement>)=>{
    if(pointer.current!==e.pointerId) return
    pos.current={x:e.screenX,y:e.screenY}
    if(!frame.current) frame.current=requestAnimationFrame(()=>{frame.current=0; window.api.bubbleMove(pos.current.x,pos.current.y)})
  }
  const end=(e:PointerEvent<HTMLDivElement>,cancel=false)=>{
    if(pointer.current!==e.pointerId) return
    pointer.current=null; if(frame.current) cancelAnimationFrame(frame.current); frame.current=0
    window.api.bubbleUp(e.screenX,e.screenY,cancel)
    if(e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  useEffect(() => {
    window.api.state().then(setS)
    return window.api.onState(setS)
  }, [])
  useEffect(() => {
    if (s?.phase !== 'running') return setLeft(0)
    const tick = () => setLeft(Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000)))
    tick()
    const t = setInterval(tick, 250)
    return () => clearInterval(t)
  }, [s?.phase, s?.endsAt])

  const running = s?.phase === 'running'
  const st = s?.status?.state
  const dot = st === 'connected' ? 'ok' : st === 'connecting' || st === 'reconnecting' ? 'warn' : st === 'error' ? 'bad' : 'off'

  if (NATIVE) return (
    <div className="bubble native" title="Drag To Move · Tap To Open" aria-label="Polling app: drag to move, tap to open">
      <div className="bdisc" />
      <img className="blogo" src={s?.brand?.logo ?? logo} alt="" draggable={false} />
      {running ? <span className="bbadge run">{left}s</span> : <span className={'bdot ' + dot} />}
      <button className="bxp" aria-label="Open the polling app" title="Open" onClick={() => window.api.expand()}>⤢</button>
    </div>
  )
  return (
    <div className="bubble" title="Drag To Move · Tap To Open" role="button" tabIndex={0} aria-label="Open or drag polling app" onPointerDown={down} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();window.api.expand()}}}>
      <div className="bdisc" />
      <img className="blogo" src={s?.brand?.logo ?? logo} alt="" draggable={false} />
      {running ? <span className="bbadge run">{left}s</span> : <span className={'bdot ' + dot} />}
    </div>
  )
}
