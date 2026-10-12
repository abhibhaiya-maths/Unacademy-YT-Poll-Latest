import { useEffect, useState } from 'react'
import logo from './logo.png'

/** The small floating icon shown while the panel is collapsed. Tap the logo = open panel, drag the disc around it = move. */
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

  const running = s?.phase === 'running'
  const st = s?.status?.state
  const dot = st === 'connected' ? 'ok' : st === 'connecting' || st === 'reconnecting' ? 'warn' : st === 'error' ? 'bad' : 'off'

  return (
    <div className="bubble">
      {/* the glowing disc is the drag handle (the OS moves the window natively = smooth, works with touch) */}
      <div className="bdisc" />
      {/* the logo in the middle is the button: tap = open the panel */}
      <button className="bopen" title="Open Unacademy YT Poll" onClick={() => window.api.expand()}>
        <img src={logo} alt="" draggable={false} />
      </button>
      {running ? <span className="bbadge run">{left}s</span> : <span className={'bdot ' + dot} />}
    </div>
  )
}
