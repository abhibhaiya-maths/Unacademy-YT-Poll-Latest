import { useEffect, useState } from 'react'
import logo from './logo.png'

/**
 * The small floating icon shown while the panel is collapsed.
 * Drag: the whole round icon is a native window-drag handle (smooth, handled by the operating system).
 * Open: tap the logo in the middle (on Windows a quick tap anywhere on the icon also opens it).
 */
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
    <div className="bubble" title="Drag To Move · Tap To Open">
      <div className="bdisc" />
      <img className="blogo" src={s?.brand?.logo ?? logo} alt="" draggable={false} />
      <button className="bopen" aria-label="Open" onClick={() => window.api.expand()} />
      {running ? <span className="bbadge run">{left}s</span> : <span className={'bdot ' + dot} />}
    </div>
  )
}
