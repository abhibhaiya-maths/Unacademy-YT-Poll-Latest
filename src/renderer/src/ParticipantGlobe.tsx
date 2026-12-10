import { useEffect, useRef, useState } from 'react'
export type Participant = { id: number; name: string; avatar?: string }

export function Portrait({ name, avatar }: { name: string; avatar?: string }) {
  const [failed, setFailed] = useState(false)
  return <span className="pgportrait">{avatar && !failed ? <img src={avatar} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} /> : initials(name)}</span>
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase() || '?'
const firstName = (name: string) => (name.trim().split(/\s+/)[0] ?? '').slice(0, 14)

/** Fibonacci points: an even spread of "data points" on a unit sphere. */
const DOTS = (() => {
  const n = 220, out: [number, number, number][] = []
  const g = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = g * i
    out.push([Math.cos(a) * r, y, Math.sin(a) * r])
  }
  return out
})()

type Node = { p: Participant; img: HTMLImageElement | null; born: number }

/**
 * Holographic response projector (canvas, no libraries, no network apart from the public avatar photos).
 * A light beam rises from an emitter, a rotating point-cloud sphere shows the live count, HUD rings turn,
 * and the latest students orbit it in 3D. New students "beam in". Drag / swipe to spin it.
 * Shows names only, never answers.
 */
export default function ParticipantGlobe({ people, total }: { people: Participant[]; total: number }) {
  const box = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const nodes = useRef<Map<number, Node>>(new Map())
  const live = useRef({ total, order: [] as number[] })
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
      const S = size, cx = S / 2, cy = S * 0.46, R = S * 0.25
      const s = spin.current
      if (!s.drag) {
        s.vel *= 0.95
        s.angle += 0.0045 + s.vel
      }
      const rot = s.angle, tilt = 0.38, ct = Math.cos(tilt), st = Math.sin(tilt)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, S, S)
      g.globalCompositeOperation = 'lighter'
      const flicker = 0.92 + 0.08 * Math.sin(now * 0.031) * Math.sin(now * 0.017)

      // emitter + light cone
      const by = S * 0.9
      const cone = g.createLinearGradient(0, by, 0, cy - R)
      cone.addColorStop(0, `rgba(56,220,255,${0.34 * flicker})`)
      cone.addColorStop(1, 'rgba(56,220,255,0)')
      g.fillStyle = cone
      g.beginPath()
      g.moveTo(cx - S * 0.1, by)
      g.lineTo(cx - R * 1.12, cy)
      g.lineTo(cx + R * 1.12, cy)
      g.lineTo(cx + S * 0.1, by)
      g.closePath()
      g.fill()
      const eg = g.createRadialGradient(cx, by, 0, cx, by, S * 0.2)
      eg.addColorStop(0, 'rgba(165,243,252,0.95)')
      eg.addColorStop(0.35, 'rgba(34,211,238,0.45)')
      eg.addColorStop(1, 'rgba(34,211,238,0)')
      g.fillStyle = eg
      g.beginPath()
      g.ellipse(cx, by, S * 0.2, S * 0.045, 0, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = 'rgba(125,240,255,0.7)'
      g.lineWidth = 1
      for (let k = 0; k < 2; k++) {
        g.beginPath()
        g.ellipse(cx, by, S * (0.12 + k * 0.06), S * (0.024 + k * 0.012), 0, 0, Math.PI * 2)
        g.stroke()
      }

      // sphere glow
      const sg = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.25)
      sg.addColorStop(0, 'rgba(14,116,144,0.30)')
      sg.addColorStop(1, 'rgba(14,116,144,0)')
      g.fillStyle = sg
      g.beginPath()
      g.arc(cx, cy, R * 1.25, 0, Math.PI * 2)
      g.fill()

      // point-cloud sphere
      const cr = Math.cos(rot), sr = Math.sin(rot)
      for (const [x0, y0, z0] of DOTS) {
        const x = x0 * cr + z0 * sr, z1 = -x0 * sr + z0 * cr
        const y = y0 * ct - z1 * st, z = y0 * st + z1 * ct
        const a = z > 0 ? 0.35 + 0.65 * z : 0.12 + 0.12 * (1 + z)
        g.fillStyle = `rgba(103,232,249,${a * flicker})`
        const d = z > 0 ? 1.1 + z * 0.9 : 0.8
        g.fillRect(cx + x * R - d / 2, cy - y * R - d / 2, d, d)
      }
      // equator + meridian rings
      g.lineWidth = 1
      g.strokeStyle = 'rgba(103,232,249,0.35)'
      g.beginPath()
      g.ellipse(cx, cy, R, R * st, 0, 0, Math.PI * 2)
      g.stroke()
      g.beginPath()
      g.ellipse(cx, cy, R * Math.abs(Math.sin(rot)), R, 0, 0, Math.PI * 2)
      g.stroke()
      // scanning band
      const sy = cy - R + ((now * 0.05) % (2 * R))
      g.save()
      g.beginPath()
      g.arc(cx, cy, R, 0, Math.PI * 2)
      g.clip()
      const band = g.createLinearGradient(0, sy - 8, 0, sy + 8)
      band.addColorStop(0, 'rgba(165,243,252,0)')
      band.addColorStop(0.5, 'rgba(165,243,252,0.45)')
      band.addColorStop(1, 'rgba(165,243,252,0)')
      g.fillStyle = band
      g.fillRect(cx - R, sy - 8, 2 * R, 16)
      g.restore()

      // HUD rings: ticks + turning arcs
      const hr = R * 1.5
      g.strokeStyle = 'rgba(103,232,249,0.55)'
      g.lineWidth = 1
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2 - now * 0.00012
        const l = i % 5 === 0 ? 5 : 2.5
        g.beginPath()
        g.moveTo(cx + Math.cos(a) * hr, cy + Math.sin(a) * hr)
        g.lineTo(cx + Math.cos(a) * (hr - l), cy + Math.sin(a) * (hr - l))
        g.stroke()
      }
      g.lineWidth = 2
      for (let i = 0; i < 3; i++) {
        const a = now * 0.0007 + (i * Math.PI * 2) / 3
        g.strokeStyle = i === 0 ? 'rgba(250,204,21,0.8)' : 'rgba(103,232,249,0.7)'
        g.beginPath()
        g.arc(cx, cy, hr + 5, a, a + 0.6)
        g.stroke()
      }
      g.lineWidth = 1
      g.strokeStyle = 'rgba(168,85,247,0.5)'
      g.setLineDash([2, 4])
      g.beginPath()
      g.arc(cx, cy, R * 1.18, -now * 0.0009, -now * 0.0009 + Math.PI * 1.4)
      g.stroke()
      g.setLineDash([])

      // orbiting students (3D tilted ring: behind ones small + dim, front ones big + bright)
      const order = live.current.order
      const n = order.length
      const orx = R * 1.42, ory = R * 0.5
      const placed = order.map((id, i) => {
        const a = (i / Math.max(1, n)) * Math.PI * 2 + now * 0.00035 + rot * 0.3
        return { node: nodes.current.get(id)!, x: cx + Math.cos(a) * orx, y: cy + R * 0.12 + Math.sin(a) * ory, z: Math.sin(a) }
      }).filter((q) => q.node).sort((a, b) => a.z - b.z)
      const drawCount = () => {
        g.globalAlpha = 1
        g.globalCompositeOperation = 'source-over'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.shadowColor = '#22d3ee'
        g.shadowBlur = 12
        g.fillStyle = '#ecfeff'
        const t = live.current.total
        g.font = `800 ${Math.round(R * (t > 999 ? 0.52 : 0.66))}px "Segoe UI", system-ui, sans-serif`
        g.fillText(String(t), cx, cy - R * 0.06)
        g.shadowBlur = 0

      }
      g.globalCompositeOperation = 'source-over'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      let counted = false
      for (const q of placed) {
        if (!counted && q.z >= 0) { drawCount(); counted = true }
        const age = now - q.node.born
        const pop = Math.min(1, age / 450)
        const k = (0.72 + 0.28 * (q.z + 1) / 2) * (0.6 + 0.4 * pop)
        const r = Math.max(6, S * 0.055) * k
        const alpha = q.z < 0 ? 0.22 + 0.3 * (q.z + 1) : 0.75 + 0.25 * q.z
        // arrival beam from the emitter
        if (age < 900) {
          g.globalCompositeOperation = 'lighter'
          const f = 1 - age / 900
          const bg2 = g.createLinearGradient(cx, by, q.x, q.y)
          bg2.addColorStop(0, `rgba(165,243,252,${0.8 * f})`)
          bg2.addColorStop(1, `rgba(250,204,21,${0.9 * f})`)
          g.strokeStyle = bg2
          g.lineWidth = 2
          g.beginPath()
          g.moveTo(cx, by)
          g.lineTo(q.x, q.y)
          g.stroke()
          g.strokeStyle = `rgba(250,204,21,${f})`
          g.beginPath()
          g.arc(q.x, q.y, r + 3 + (1 - f) * 10, 0, Math.PI * 2)
          g.stroke()
          g.globalCompositeOperation = 'source-over'
        }
        g.globalAlpha = alpha
        g.save()
        g.beginPath()
        g.arc(q.x, q.y, r, 0, Math.PI * 2)
        g.closePath()
        g.fillStyle = '#0c4a6e'
        g.fill()
        g.clip()
        const im = q.node.img
        if (im && im.complete && im.naturalWidth) g.drawImage(im, q.x - r, q.y - r, r * 2, r * 2)
        else {
          g.fillStyle = '#e0f2fe'
          g.font = `800 ${Math.round(r * 0.85)}px "Segoe UI", system-ui, sans-serif`
          g.fillText(initials(q.node.p.name), q.x, q.y + 0.5)
        }
        g.restore()
        g.lineWidth = 1.5
        g.strokeStyle = age < 900 ? '#facc15' : 'rgba(125,240,255,0.95)'
        g.shadowColor = '#22d3ee'
        g.shadowBlur = 6
        g.beginPath()
        g.arc(q.x, q.y, r, 0, Math.PI * 2)
        g.stroke()
        g.shadowBlur = 0
        g.globalAlpha = 1
      }

      if (!counted) drawCount()
      g.globalAlpha = 1
      // hologram scanlines
      g.fillStyle = 'rgba(0,10,20,0.16)'
      for (let y = 0; y < S; y += 3) g.fillRect(0, y, S, 1)
    }
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      if (document.hidden || now - lastDraw < 33) return // ~30 fps is plenty and kind to old smart boards
      lastDraw = now
      draw(now)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      if (reduce.matches) draw(performance.now())
      else frame = requestAnimationFrame(loop)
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
      ro.disconnect()
      reduce.removeEventListener('change', start)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
    }
  }, [])

  return (
    <section className="pgwidget holo" aria-label={`${total} participants; latest names only`}>
      <div className="holostage" ref={box}>
        <canvas ref={cv} className="holocanvas" title="Drag To Spin" />
      </div>
      <span className="pgcaption holocap"><i /> {latest ? <>NEW · <b>{latest}</b></> : 'AWAITING RESPONSES'}</span>
    </section>
  )
}
