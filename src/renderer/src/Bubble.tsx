import { useEffect, useRef, useState } from 'react'
import logo from './logo.png'

const R = 48 // the round icon is 96px wide: a touch counts only inside this circle
const TAP_PX = 10 // moved less than this = a tap (fingers always wobble a little)

/** The small floating icon shown while the panel is collapsed. Grab it ANYWHERE on the circle: drag = move, quick tap = open the panel. */
export default function Bubble() {
  const [s, setS] = useState<any>(null)
  const [left, setLeft] = useState(0)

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

  const g = useRef<{ id: number; sx: number; sy: number; moved: boolean; raf: number; last: { x: number; y: number } } | null>(null)
  const inCircle = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) <= R
  }
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (g.current || !inCircle(e)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    g.current = { id: e.pointerId, sx: e.screenX, sy: e.screenY, moved: false, raf: 0, last: { x: e.screenX, y: e.screenY } }
    window.api.bubbleDragStart(e.screenX, e.screenY)
  }
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = g.current
    if (!d || d.id !== e.pointerId) return
    // newest finger position of this frame (touch screens deliver several samples per frame); sent at once, no extra delay
    const list = e.nativeEvent.getCoalescedEvents?.() ?? []
    const last = list.length ? list[list.length - 1] : e.nativeEvent
    d.last = { x: last.screenX, y: last.screenY }
    if (!d.moved && Math.hypot(d.last.x - d.sx, d.last.y - d.sy) > TAP_PX) d.moved = true
    if (d.moved) window.api.bubbleDragMove(d.last.x, d.last.y)
  }
  const up = (e: React.PointerEvent<HTMLDivElement>, cancel = false) => {
    const d = g.current
    if (!d || d.id !== e.pointerId) return
    g.current = null
    if (d.moved) window.api.bubbleDragMove(e.screenX, e.screenY)
    window.api.bubbleDragEnd()
    if (!d.moved && !cancel) window.api.expand()
  }

  const running = s?.phase === 'running'
  const st = s?.status?.state
  const dot = st === 'connected' ? 'ok' : st === 'connecting' || st === 'reconnecting' ? 'warn' : st === 'error' ? 'bad' : 'off'

  return (
    <div className="bubble" title="Tap To Open · Drag To Move" onPointerDown={down} onPointerMove={move} onPointerUp={(e) => up(e)} onPointerCancel={(e) => up(e, true)}>
      <div className="bdisc" />
      <img className="blogo" src={logo} alt="" draggable={false} />
      {running ? <span className="bbadge run">{left}s</span> : <span className={'bdot ' + dot} />}
    </div>
  )
}
