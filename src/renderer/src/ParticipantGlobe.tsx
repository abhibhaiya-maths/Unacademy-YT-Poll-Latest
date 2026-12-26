import { useEffect, useRef, useState } from 'react'
export type Participant = { id: number; name: string; avatar?: string }

export function Portrait({ name, avatar }: { name: string; avatar?: string }) {
  const [failed, setFailed] = useState(false)
  return <span className="pgportrait">{avatar && !failed ? <img src={avatar} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} /> : initials(name)}</span>
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase() || '?'
const firstName = (name: string) => (name.trim().split(/\s+/)[0] ?? '').slice(0, 14)

/** Fibonacci points on a unit sphere; "land" points are brighter so the globe reads like a data planet. */
const DOTS = (() => {
  const n = 760, out: [number, number, number, number][] = []
  const g = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = g * i
    const x = Math.cos(a) * r, z = Math.sin(a) * r
    const lat = Math.asin(y), lon = Math.atan2(z, x)
    const v = Math.sin(lon * 2 + 0.5) * Math.cos(lat * 3) + 0.6 * Math.sin(lon * 5 + lat * 4) + 0.4 * Math.cos(lon * 3 - lat * 6)
    out.push([x, y, z, v > 0.35 ? 1 : 0])
  }
  return out
})()
/** faint maths symbols floating with the globe */
const SYMBOLS = ['Δ', '∞', 'θ', 'dy/dx', 'Σ', 'π', '∫', '√x', '⊥', 'λ'].map((t, i) => {
  const y = 0.75 - (i / 9) * 1.5, r = Math.sqrt(1 - y * y), a = i * 2.39996
  return { t, x: Math.cos(a) * r, y, z: Math.sin(a) * r }
})
/** the dial labels around the globe (clockwise from top-left); one lights up at a time */
const STEPS = ['Read', 'Think', 'Solve', 'Check', 'Answer', 'Learn']
/** three tilted orbits, like satellites around a planet */
const ORBITS = [
  { rx: 1.58, ry: 0.32, rot: -0.04, col: [244, 114, 182], speed: 0.00022 },
  { rx: 1.42, ry: 0.55, rot: -0.30, col: [147, 165, 255], speed: -0.00017 },
  { rx: 1.3, ry: 0.85, rot: 0.6, col: [110, 231, 183], speed: 0.00013 },
]
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`

type Node = { p: Participant; img: HTMLImageElement | null; born: number }

/**
 * Holographic response projector (canvas, no libraries, no network apart from the public avatar photos).
 * A light beam rises from an emitter, a rotating point-cloud sphere shows the live count, HUD rings turn,
 * and the latest students orbit it in 3D. New students "beam in". Drag / swipe to spin it.
 * Shows names only, never answers.
 */
/** green (lots of time) -> amber (half) -> red (nearly out), solid camera-friendly colours */
const ringColour = (f: number) => (f > 0.5 ? '#1DB873' : f > 0.2 ? '#FFC93C' : '#F2557E')

export default function ParticipantGlobe({ people, total, timer }: { people: Participant[]; total: number; timer?: { endsAt: number; totalMs: number } }) {
  const box = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const nodes = useRef<Map<number, Node>>(new Map())
  const live = useRef({ total, order: [] as number[], timer })
  live.current.timer = timer
  const spin = useRef({ angle: 0, vel: 0, drag: null as null | { x: number; a: number; t: number; last: number } })
  const [latest, setLatest] = useState('')

  // keep the newest 10 students as orbit nodes (photo loaded once each)
  useEffect(() => {
    const keep = people.slice(-10)
    const map = nodes.current
    const ids = new Set(keep.map((p) => p.id))
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id)
    for (const p of keep) {
      if (map.has(p.id)) continue
      let img: HTMLImageElement | null = null
      if (p.avatar) {
        img = new Image()
        img.referrerPolicy = 'no-referrer'
        img.src = p.avatar
      }
      map.set(p.id, { p, img, born: performance.now() })
    }
    live.current.order = keep.map((p) => p.id)
    const last = keep[keep.length - 1]
    setLatest(last ? firstName(last.name) : '')
  }, [people])
  useEffect(() => { live.current.total = total }, [total])

  useEffect(() => {
    const canvas = cv.current, el = box.current
    if (!canvas || !el) return
    const g = canvas.getContext('2d')!
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    let size = 0, dpr = 1, frame = 0, lastDraw = 0
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      size = Math.max(60, Math.floor(el.clientWidth))
      canvas.width = canvas.height = Math.round(size * dpr)
      canvas.style.width = canvas.style.height = size + 'px'
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const draw = (now: number) => {
      const S = size, cx = S / 2, cy = S / 2, R = S * 0.215
      const s = spin.current
      if (!s.drag) {
        s.vel *= 0.95
        s.angle += 0.004 + s.vel
      }
      const rot = s.angle, tilt = 0.32, ct = Math.cos(tilt), st = Math.sin(tilt)
      const cr = Math.cos(rot), sr = Math.sin(rot)
      const proj = (x0: number, y0: number, z0: number) => {
        const x = x0 * cr + z0 * sr, z1 = -x0 * sr + z0 * cr
        return { x, y: y0 * ct - z1 * st, z: y0 * st + z1 * ct }
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, S, S)
      g.globalCompositeOperation = 'source-over'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      const ui = '"Segoe UI", system-ui, sans-serif'

      // ---- outer HUD: segmented arcs + labels in the gaps, a fine dial of ticks inside
      const active = Math.floor(now / 2600) % STEPS.length
      const stepBoxes: { x: number; y: number; w: number; h: number }[] = []
      const ar = S * 0.405
      g.lineCap = 'round'
      const tm = live.current.timer
      let secsLeft = -1
      if (tm) {
        // countdown ring around the globe (replaces the Read / Think / Solve dial)
        const rem = Math.max(0, tm.endsAt - Date.now())
        const f = Math.min(1, rem / Math.max(1, tm.totalMs))
        secsLeft = Math.ceil(rem / 1000)
        const rr = S * 0.455, lw = Math.max(6, S * 0.05)
        g.lineWidth = lw
        g.strokeStyle = '#1C2E5C'
        g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2); g.stroke()
        if (f > 0) {
          g.strokeStyle = ringColour(f)
          g.beginPath(); g.arc(cx, cy, rr, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); g.stroke()
        }
        stepBoxes.push({ x: 0, y: 0, w: S, h: S * 0.07 }, { x: 0, y: S * 0.93, w: S, h: S * 0.07 })
      }
      for (let i = 0; i < (tm ? 0 : 6); i++) {
        const c = (-120 + i * 60) * Math.PI / 180, half = 25 * Math.PI / 180
        const on = i === active
        g.lineWidth = on ? 3 : 2.4
        g.strokeStyle = on ? 'rgba(103,232,249,0.85)' : 'rgba(71,104,140,0.55)'
        if (on) { g.shadowColor = '#22d3ee'; g.shadowBlur = 10 }
        g.beginPath(); g.arc(cx, cy, ar, c - half, c + half); g.stroke()
        g.shadowBlur = 0
        const fs = Math.max(9, Math.round(S * 0.044))
        g.font = `${on ? 800 : 600} ${fs}px ${ui}`
        const lr = S * 0.462
        const w = g.measureText(STEPS[i]).width
        const lx = Math.min(Math.max(cx + Math.cos(c) * lr, w / 2 + 3), S - w / 2 - 3)
        g.fillStyle = on ? '#a5f3fc' : 'rgba(148,170,200,0.75)'
        if (on) { g.shadowColor = '#22d3ee'; g.shadowBlur = 8 }
        g.fillText(STEPS[i], lx, cy + Math.sin(c) * lr)
        stepBoxes.push({ x: lx - w / 2 - 2, y: cy + Math.sin(c) * lr - fs / 2 - 1, w: w + 4, h: fs + 2 })
        g.shadowBlur = 0
      }
      const dr = S * 0.355, spinDial = now * 0.00003
      g.lineWidth = 1
      g.strokeStyle = 'rgba(71,104,140,0.45)'
      g.beginPath(); g.arc(cx, cy, dr, 0, Math.PI * 2); g.stroke()
      g.beginPath()
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * Math.PI * 2 + spinDial
        const l = i % 10 === 0 ? S * 0.03 : S * 0.012
        g.moveTo(cx + Math.cos(a) * dr, cy + Math.sin(a) * dr)
        g.lineTo(cx + Math.cos(a) * (dr - l), cy + Math.sin(a) * (dr - l))
      }
      g.stroke()
      g.strokeStyle = 'rgba(103,232,249,0.7)'
      g.lineWidth = 1.5
      g.beginPath()
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + spinDial
        g.moveTo(cx + Math.cos(a) * dr, cy + Math.sin(a) * dr)
        g.lineTo(cx + Math.cos(a) * (dr - S * 0.03), cy + Math.sin(a) * (dr - S * 0.03))
      }
      g.stroke()
      // a soft light pool under the globe
      const pool = g.createRadialGradient(cx, S * 0.99, 0, cx, S * 0.99, S * 0.22)
      pool.addColorStop(0, 'rgba(34,211,238,0.16)'); pool.addColorStop(1, 'rgba(34,211,238,0)')
      g.fillStyle = pool; g.fillRect(0, S * 0.75, S, S * 0.25)

      // ---- orbits + students (back half is drawn before the globe, front half after it)
      const order = live.current.order
      const pts: { node: Node; o: typeof ORBITS[number]; x: number; y: number; z: number }[] = []
      ORBITS.forEach((o, k) => {
        const mine = order.filter((_, i) => i % 3 === k)
        mine.forEach((id, j) => {
          const node = nodes.current.get(id)
          if (!node) return
          const t = j / mine.length * Math.PI * 2 + now * o.speed + rot * 0.25 + k
          const lx = Math.cos(t) * o.rx * R, ly = Math.sin(t) * o.ry * R
          pts.push({ node, o, x: cx + lx * Math.cos(o.rot) - ly * Math.sin(o.rot), y: cy + lx * Math.sin(o.rot) + ly * Math.cos(o.rot), z: Math.sin(t) })
        })
      })
      const orbitHalf = (front: boolean) => {
        for (const o of ORBITS) {
          g.lineWidth = 1.2
          g.strokeStyle = rgba(o.col, front ? 0.55 : 0.2)
          g.beginPath()
          g.ellipse(cx, cy, o.rx * R, o.ry * R, o.rot, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2)
          g.stroke()
        }
      }
      const dot = (q: typeof pts[number]) => {
        const age = now - q.node.born
        const back = q.z < 0
        const r = Math.max(2.5, S * 0.017) * (0.75 + 0.35 * (q.z + 1) / 2) * (age < 1800 ? 1.25 : 1)
        const col = age < 1800 ? [250, 204, 21] : q.o.col
        g.globalAlpha = back ? 0.35 + 0.25 * (q.z + 1) : 1
        const glow = g.createRadialGradient(q.x, q.y, 0, q.x, q.y, r * 3.2)
        glow.addColorStop(0, rgba(col, 0.55)); glow.addColorStop(1, rgba(col, 0))
        g.fillStyle = glow
        g.beginPath(); g.arc(q.x, q.y, r * 3.2, 0, Math.PI * 2); g.fill()
        g.fillStyle = rgba(col, 1)
        g.beginPath(); g.arc(q.x, q.y, r, 0, Math.PI * 2); g.fill()
        g.fillStyle = 'rgba(255,255,255,0.85)'
        g.beginPath(); g.arc(q.x - r * 0.3, q.y - r * 0.3, r * 0.35, 0, Math.PI * 2); g.fill()
        if (age < 1200) { // beam-in ring
          const f = age / 1200
          g.strokeStyle = `rgba(250,204,21,${1 - f})`; g.lineWidth = 1.5
          g.beginPath(); g.arc(q.x, q.y, r + 2 + f * S * 0.06, 0, Math.PI * 2); g.stroke()
        }
        g.globalAlpha = 1
      }
      orbitHalf(false)
      for (const q of pts) if (q.z < 0) dot(q)

      // ---- the globe: faint body, dotted continents, maths symbols floating with it
      const body = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R)
      body.addColorStop(0, 'rgba(30,64,90,0.55)'); body.addColorStop(1, 'rgba(8,22,38,0.65)')
      g.fillStyle = body
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill()
      g.font = `italic 500 ${Math.max(8, Math.round(S * 0.05))}px "Cambria Math", "Times New Roman", serif`
      for (const m of SYMBOLS) {
        const p = proj(m.x * 1.02, m.y * 1.02, m.z * 1.02)
        g.fillStyle = `rgba(148,175,205,${p.z > 0 ? 0.18 + 0.3 * p.z : 0.08})`
        g.fillText(m.t, cx + p.x * R * 1.08, cy - p.y * R * 1.08)
      }
      g.globalCompositeOperation = 'lighter'
      for (const [x0, y0, z0, land] of DOTS) {
        const p = proj(x0, y0, z0)
        const front = p.z > 0
        const a = land ? (front ? 0.45 + 0.55 * p.z : 0.14) : (front ? 0.12 + 0.18 * p.z : 0.05)
        const d = land ? (front ? 0.9 + p.z * 0.9 : 0.7) : 0.7
        g.fillStyle = `rgba(103,232,249,${a})`
        g.fillRect(cx + p.x * R - d / 2, cy - p.y * R - d / 2, d, d)
      }
      g.globalCompositeOperation = 'source-over'
      g.lineWidth = 1.2
      g.strokeStyle = 'rgba(103,232,249,0.45)'
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke()
      // sweeping scan across the globe
      g.save()
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip()
      const sy = cy - R + ((now * 0.04) % (2.6 * R)) - 0.3 * R
      const band = g.createLinearGradient(0, sy - 10, 0, sy + 10)
      band.addColorStop(0, 'rgba(165,243,252,0)'); band.addColorStop(0.5, 'rgba(165,243,252,0.22)'); band.addColorStop(1, 'rgba(165,243,252,0)')
      g.fillStyle = band; g.fillRect(cx - R, sy - 10, 2 * R, 20)
      g.restore()

      // live count in the middle of the globe
      if (secsLeft >= 0) {
        // seconds left, on a dark disc so it stays sharp on camera
        g.fillStyle = 'rgba(11,20,48,0.78)'
        g.beginPath(); g.arc(cx, cy, R * 0.78, 0, Math.PI * 2); g.fill()
        const hot = secsLeft <= 5 && secsLeft > 0
        const pulse = hot && !reduce.matches ? 1 + 0.08 * Math.sin(now / 95) : 1
        const txt = String(secsLeft)
        g.font = `900 ${Math.round(R * (txt.length > 2 ? 0.62 : 0.8) * pulse)}px ${ui}`
        g.fillStyle = 'rgba(0,0,0,0.5)'
        g.fillText(txt, cx + 1, cy - R * 0.1 + 2)
        g.fillStyle = hot ? '#FF94AA' : '#ffffff'
        g.fillText(txt, cx, cy - R * 0.1)
        g.font = `800 ${Math.max(7, Math.round(R * 0.15))}px ${ui}`
        g.fillStyle = '#9FB0D6'
        g.fillText('SECONDS', cx, cy + R * 0.42)
      } else {
        const t = live.current.total
        g.font = `800 ${Math.round(R * (t > 999 ? 0.5 : 0.62))}px ${ui}`
        g.fillStyle = 'rgba(2,10,20,0.55)'
        g.fillText(String(t), cx + 1, cy - R * 0.07 + 1.5)
        g.shadowColor = '#22d3ee'; g.shadowBlur = 14
        g.fillStyle = '#ecfeff'
        g.fillText(String(t), cx, cy - R * 0.07)
        g.shadowBlur = 0
        g.font = `700 ${Math.max(7, Math.round(R * 0.13))}px ${ui}`
        g.fillStyle = 'rgba(165,243,252,0.8)'
        g.fillText(t === 1 ? 'STUDENT' : 'STUDENTS', cx, cy + R * 0.33)
      }

      orbitHalf(true)
      for (const q of pts) if (q.z >= 0) dot(q)

      // ---- name labels beside the dots (newest first, never overlapping), in the orbit's colour
      const fs = Math.max(9, Math.round(S * 0.045))
      // the live count in the middle stays clear of names
      const cw = R * 1.15, ch = R * 0.95
      const boxes: { x: number; y: number; w: number; h: number }[] = [{ x: cx - cw / 2, y: cy - R * 0.5, w: cw, h: ch }, ...stepBoxes]
      const cand = pts.filter((q) => q.z > -0.2).sort((a, b) => b.node.born - a.node.born).slice(0, 8)
      let shownTags = 0
      for (const q of cand) {
        const age = now - q.node.born
        const fresh = age < 1800
        const name = fresh ? q.node.p.name.trim().slice(0, 18) : firstName(q.node.p.name)
        g.font = `${fresh ? 800 : 700} ${fs}px ${ui}`
        const w = g.measureText(name).width, h = fs + 2
        const gap = S * 0.03
        // try: outward beside the dot, then above it, then below it, then inward
        const out = q.x < cx ? q.x - gap - w : q.x + gap
        const inn = q.x < cx ? q.x + gap : q.x - gap - w
        const mid = q.x - w / 2
        const yy = q.y - h / 2 - S * 0.012
        const tries = [[out, yy], [mid, q.y - h - S * 0.03], [mid, q.y + S * 0.03], [inn, yy]]
        const outside = (x: number, y: number) => !!tm && [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].some(([px, py]) => Math.hypot(px - cx, py - cy) > S * 0.41)
        const hit = (x: number, y: number) => outside(x, y) || x < 2 || x + w > S - 2 || y < 2 || y + h > S - 2 || boxes.some((b) => x < b.x + b.w + 4 && x + w + 4 > b.x && y < b.y + b.h + 2 && y + h + 2 > b.y)
        const spot = tries.find(([tx, ty]) => !hit(tx, ty))
        if (shownTags >= 5 || !spot) continue
        const [x, y] = spot
        const align: CanvasTextAlign = 'left'
        boxes.push({ x, y, w, h })
        shownTags++
        g.textAlign = align
        g.globalAlpha = fresh ? 1 : q.z < 0 ? 0.55 : 0.95
        g.fillStyle = 'rgba(2,10,24,0.7)'
        g.fillText(name, x + 1, y + h / 2 + 1)
        g.fillStyle = fresh ? '#fde68a' : rgba(q.o.col, 1)
        g.shadowColor = fresh ? '#facc15' : rgba(q.o.col, 0.8); g.shadowBlur = 6
        g.fillText(name, x, y + h / 2)
        g.shadowBlur = 0
        g.globalAlpha = 1
      }
      g.textAlign = 'center'

      // rare hologram flicker: a thin band slips sideways for a moment
      if (now % 4100 < 60) {
        const bandY = Math.round((Math.sin(now) * 0.5 + 0.5) * (S - 10))
        const hgt = 3 + Math.round(S * 0.02)
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.drawImage(canvas, 0, bandY * dpr, canvas.width, hgt * dpr, (now % 2 ? 3 : -3) * dpr, bandY * dpr, canvas.width, hgt * dpr)
        g.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
    }
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      if (document.hidden || now - lastDraw < 33) return // ~30 fps is plenty and kind to old smart boards
      lastDraw = now
      draw(now)
    }
    let tick: ReturnType<typeof setInterval> | null = null
    const start = () => {
      cancelAnimationFrame(frame)
      if (tick) { clearInterval(tick); tick = null }
      if (reduce.matches) {
        draw(performance.now())
        if (live.current.timer) tick = setInterval(() => { if (!document.hidden) draw(performance.now()) }, 250)
      } else frame = requestAnimationFrame(loop)
    }
    start()
    reduce.addEventListener('change', start)
    // drag / swipe to spin
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      spin.current.drag = { x: e.clientX, a: spin.current.angle, t: performance.now(), last: e.clientX }
    }
    const move = (e: PointerEvent) => {
      const d = spin.current.drag
      if (!d) return
      spin.current.angle = d.a + (e.clientX - d.x) * 0.02
      spin.current.vel = (e.clientX - d.last) * 0.006
      d.last = e.clientX
      if (reduce.matches) draw(performance.now())
    }
    const up = () => { spin.current.drag = null }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    return () => {
      cancelAnimationFrame(frame)
      if (tick) clearInterval(tick)
      ro.disconnect()
      reduce.removeEventListener('change', start)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
    }
  }, [])

  return (
    <section className={'pgwidget holo' + (timer ? ' timed' : '')} aria-label={`${total} participants; latest names only`}>
      <div className="holostage" ref={box}>
        <canvas ref={cv} className="holocanvas" title="Drag To Spin" />
      </div>
      {!timer && <span className="pgcaption holocap"><i /> {latest ? <>NEW · <b>{latest}</b></> : 'AWAITING RESPONSES'}</span>}
    </section>
  )
}
