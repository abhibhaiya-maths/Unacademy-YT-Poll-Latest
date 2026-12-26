import { useEffect, useRef, useState } from 'react'

const QUICK = [15, 30, 45, 60, 90]
const C = 2 * Math.PI * 52 // ring length (radius 52 in a 120 box)

/** green (lots of time) -> yellow (half) -> red (nearly out) */
function colour(f: number) {
  const hue = f >= 0.5 ? 48 + ((f - 0.5) / 0.5) * 97 : (f / 0.5) * 48
  const light = f < 0.10 ? 38 + 17 * (f / 0.10) : 55
  return `hsl(${hue.toFixed(0)} 88% ${light.toFixed(0)}%)`
}

/** Countdown ring shown instead of the live answer bars, so students cannot copy what others pick. */
export function TimerRing({ endsAt, totalMs }: { endsAt: number; totalMs: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(t)
  }, [])
  const rem = Math.max(0, endsAt - now)
  const f = Math.min(1, rem / Math.max(1, totalMs))
  const secs = Math.ceil(rem / 1000)
  const col = colour(f)
  return (
    <div className={'tring' + (secs <= 5 && secs > 0 ? ' hot' : '')} role="timer" aria-label={secs + ' seconds left'}>
      <svg viewBox="0 0 120 120">
        <circle className="trk" cx="60" cy="60" r="52" />
        <circle className="arc" cx="60" cy="60" r="52" transform="rotate(-90 60 60)" stroke={col} strokeDasharray={C} strokeDashoffset={C * (1 - f)} style={{ filter: `drop-shadow(0 0 6px ${col})` }} />
      </svg>
      <div className="tnum">{secs}</div>
    </div>
  )
}

/** Add time to the running poll: one row of chips (every tap adds, so +15s twice = +30s). */
export function AddTime() {
  const [bump, setBump] = useState(0)
  const tm = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (tm.current) clearTimeout(tm.current) }, [])
  const add = (n: number) => {
    window.api.pollAddTime(n)
    setBump((b) => b + n)
    if (tm.current) clearTimeout(tm.current)
    tm.current = setTimeout(() => setBump(0), 1800)
  }
  return (
    <div className="addt">
      <div className="addrow" role="group" aria-label="Add Time">
        {QUICK.map((n) => (
          <button key={n} className="chip" onClick={() => add(n)}>+{n}s</button>
        ))}
      </div>
      <div className="bump">{bump > 0 ? `+${bump}s Added` : ' '}</div>
    </div>
  )
}
