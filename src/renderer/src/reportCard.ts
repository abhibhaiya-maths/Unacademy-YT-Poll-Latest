/**
 * End-of-class report card, drawn on a canvas (1080 × 1350, the 4:5 size Telegram shows large).
 * Everything is drawn here, so no web fonts, images or network are needed.
 */
const W = 1080
const H = 1350
const FONT = '"Segoe UI", "Inter", system-ui, -apple-system, sans-serif'
const MEDAL = [
  { a: '#fde68a', b: '#f59e0b', ring: '#fbbf24', glow: '#fbbf2466', tint: '#3a2a07' },
  { a: '#f1f5f9', b: '#94a3b8', ring: '#cbd5e1', glow: '#cbd5e144', tint: '#1f2937' },
  { a: '#fdba74', b: '#c2410c', ring: '#fb923c', glow: '#fb923c44', tint: '#3a1a08' }
]

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}
const font = (g: CanvasRenderingContext2D, size: number, weight = 700) => (g.font = `${weight} ${size}px ${FONT}`)
function fit(g: CanvasRenderingContext2D, t: string, max: number) {
  if (g.measureText(t).width <= max) return t
  let s = t
  while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1)
  return s.trimEnd() + '…'
}
/** Up to two lines, the second one shortened with … if needed. */
function wrap2(g: CanvasRenderingContext2D, t: string, max: number): string[] {
  if (g.measureText(t).width <= max) return [t]
  const words = t.split(/\s+/)
  let first = ''
  for (const w of words) {
    const next = first ? first + ' ' + w : w
    if (g.measureText(next).width > max) break
    first = next
  }
  if (!first) return [fit(g, t, max)]
  return [first, fit(g, t.slice(first.length).trim(), max)]
}
function img(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const i = new Image()
    i.onload = () => ok(i)
    i.onerror = () => ok(null)
    i.src = src
  })
}
const secs = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toString()) + 's'

export async function drawReportCard(d: ReportData, defaultLogo: string): Promise<string> {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.textBaseline = 'alphabetic'

  // ---- background: deep navy with soft colour glows and a faint dot grid ----
  const bg = g.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#060a18')
  bg.addColorStop(0.55, '#0b1230')
  bg.addColorStop(1, '#170d34')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  const glow = (x: number, y: number, r: number, col: string) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, r)
    rg.addColorStop(0, col)
    rg.addColorStop(1, 'transparent')
    g.fillStyle = rg
    g.fillRect(0, 0, W, H)
  }
  glow(120, 80, 520, '#22d3ee22')
  glow(980, 1250, 620, '#8b5cf62a')
  glow(540, 520, 420, '#fbbf2418')
  g.fillStyle = '#ffffff0a'
  for (let y = 30; y < H; y += 36) for (let x = 30; x < W; x += 36) g.fillRect(x, y, 2, 2)
  // thin frame
  g.strokeStyle = '#ffffff1a'
  g.lineWidth = 2
  rr(g, 18, 18, W - 36, H - 36, 36)
  g.stroke()

  // ---- header: logo + institute name, date pill ----
  const logo = (d.logo && (await img(d.logo))) || (await img(defaultLogo))
  if (logo) {
    g.save()
    rr(g, 60, 52, 88, 88, 22)
    g.clip()
    g.drawImage(logo, 60, 52, 88, 88)
    g.restore()
  }
  g.textAlign = 'left'
  g.fillStyle = '#ffffff'
  font(g, 40, 800)
  g.fillText(fit(g, d.brand, 560), 168, 94)
  g.fillStyle = '#67e8f9'
  font(g, 21, 700)
  g.fillText('LIVE CLASS REPORT' + (d.teacher ? '  ·  ' + d.teacher.toUpperCase() : ''), 168, 128)
  font(g, 24, 700)
  const dw = g.measureText(d.date).width + 44
  rr(g, W - 60 - dw, 70, dw, 52, 26)
  g.fillStyle = '#ffffff12'
  g.fill()
  g.strokeStyle = '#ffffff30'
  g.stroke()
  g.fillStyle = '#e2e8f0'
  g.textAlign = 'center'
  g.fillText(d.date, W - 60 - dw / 2, 105)

  // ---- title ----
  const tg = g.createLinearGradient(0, 180, 0, 260)
  tg.addColorStop(0, '#fff7c2')
  tg.addColorStop(0.5, '#fbbf24')
  tg.addColorStop(1, '#f59e0b')
  g.fillStyle = tg
  g.shadowColor = '#f59e0b88'
  g.shadowBlur = 30
  font(g, 74, 900)
  g.fillText('CLASS CHAMPIONS', W / 2, 250)
  g.shadowBlur = 0
  g.fillStyle = '#a5b4fc'
  font(g, 28, 600)
  g.fillText(`${d.group}  ·  ${d.polls} ${d.polls === 1 ? 'Poll' : 'Polls'}  ·  ${d.students} ${d.students === 1 ? 'Student' : 'Students'}`, W / 2, 300)

  // ---- podium: 2nd · 1st · 3rd ----
  const top = d.board.slice(0, 3)
  const slots = [
    { i: 1, x: 55, y: 436, w: 300, h: 266 },
    { i: 0, x: 375, y: 376, w: 330, h: 326 },
    { i: 2, x: 725, y: 436, w: 300, h: 266 }
  ]
  for (const s of slots) {
    const r = top[s.i]
    if (!r) continue
    const m = MEDAL[s.i]
    // card
    g.save()
    g.shadowColor = m.glow
    g.shadowBlur = 40
    rr(g, s.x, s.y, s.w, s.h, 30)
    const cg = g.createLinearGradient(0, s.y, 0, s.y + s.h)
    cg.addColorStop(0, m.tint)
    cg.addColorStop(1, '#0b1230')
    g.fillStyle = cg
    g.fill()
    g.restore()
    g.lineWidth = s.i === 0 ? 4 : 3
    g.strokeStyle = m.ring
    rr(g, s.x, s.y, s.w, s.h, 30)
    g.stroke()
    // medal
    const cx = s.x + s.w / 2
    const cy = s.y + (s.i === 0 ? 78 : 66)
    const R = s.i === 0 ? 50 : 42
    const mg = g.createLinearGradient(cx, cy - R, cx, cy + R)
    mg.addColorStop(0, m.a)
    mg.addColorStop(1, m.b)
    g.beginPath()
    g.arc(cx, cy, R, 0, Math.PI * 2)
    g.fillStyle = mg
    g.fill()
    g.lineWidth = 5
    g.strokeStyle = '#ffffff55'
    g.stroke()
    g.fillStyle = '#1f1300'
    font(g, s.i === 0 ? 50 : 42, 900)
    g.fillText(String(s.i + 1), cx, cy + (s.i === 0 ? 18 : 15))
    if (s.i === 0) {
      font(g, 46, 400)
      g.fillText('👑', cx, s.y + 6)
    }
    // name (2 lines max)
    // score position first, so the name sits centred in the space between the medal and the score
    const sy = s.y + s.h - (s.i === 0 ? 58 : 52)
    g.fillStyle = '#ffffff'
    let fs = s.i === 0 ? 38 : 32
    font(g, fs, 800)
    let lines = wrap2(g, r.name, s.w - 40)
    if (lines.length > 1) { fs = s.i === 0 ? 32 : 28; font(g, fs, 800); lines = wrap2(g, r.name, s.w - 36) }
    const lh = fs * 1.12
    const mid = (cy + R + 10 + sy - fs * 0.9) / 2
    lines.forEach((l, k) => g.fillText(l, cx, mid - ((lines.length - 1) * lh) / 2 + k * lh + fs * 0.35))
    g.fillStyle = m.ring
    font(g, s.i === 0 ? 30 : 26, 800)
    g.fillText(`${r.correct}/${r.polls} Correct`, cx, sy)
    g.fillStyle = '#94a3b8'
    font(g, 22, 600)
    g.fillText(`⏱ ${secs(r.secs)}`, cx, sy + 32)
  }
  if (!top.length) {
    g.fillStyle = '#94a3b8'
    font(g, 32, 600)
    g.fillText('No correct answers in this class yet', W / 2, 540)
  }

  // ---- ranks 4-10 ----
  const rest = d.board.slice(3, 10)
  let y = 726
  for (const r of rest) {
    rr(g, 60, y, W - 120, 48, 15)
    g.fillStyle = '#ffffff0d'
    g.fill()
    g.strokeStyle = '#ffffff14'
    g.lineWidth = 2
    g.stroke()
    g.textAlign = 'center'
    g.fillStyle = '#67e8f9'
    font(g, 26, 900)
    g.fillText(String(r.rank), 104, y + 33)
    g.textAlign = 'left'
    g.fillStyle = '#f1f5f9'
    font(g, 27, 700)
    g.fillText(fit(g, r.name, 600), 146, y + 33)
    g.textAlign = 'right'
    g.fillStyle = '#cbd5e1'
    font(g, 24, 700)
    g.fillText(`${r.correct}/${r.polls}  ·  ${secs(r.secs)}`, W - 84, y + 33)
    y += 56
  }

  // ---- highlights ----
  g.textAlign = 'center'
  const tiles = [
    { icon: '🎯', label: 'CLASS ACCURACY', value: d.answers ? d.accuracy + '%' : '—', sub: `${d.answers} answers` },
    { icon: '⚡', label: 'FASTEST ANSWER', value: d.fastest ? secs(d.fastest.secs) : '—', sub: d.fastest?.name ?? '' },
    { icon: '🔥', label: 'BEST STREAK', value: d.streak ? `${d.streak.n} in a row` : '—', sub: d.streak?.name ?? '' },
    { icon: '👥', label: 'STUDENTS', value: String(d.students), sub: `${d.polls} ${d.polls === 1 ? 'poll' : 'polls'}` }
  ]
  const ty = Math.min(Math.max(y + 14, 1100), 1136)
  const tw = (W - 120 - 3 * 16) / 4
  tiles.forEach((t, k) => {
    const x = 60 + k * (tw + 16)
    rr(g, x, ty, tw, 128, 22)
    const tgr = g.createLinearGradient(0, ty, 0, ty + 128)
    tgr.addColorStop(0, '#1e293b')
    tgr.addColorStop(1, '#0f172a')
    g.fillStyle = tgr
    g.fill()
    g.strokeStyle = '#334155'
    g.lineWidth = 2
    g.stroke()
    const cx = x + tw / 2
    font(g, 30, 400)
    g.fillText(t.icon, cx, ty + 38)
    g.fillStyle = '#94a3b8'
    font(g, 15, 800)
    g.fillText(t.label, cx, ty + 62)
    g.fillStyle = '#ffffff'
    font(g, 30, 900)
    g.fillText(fit(g, t.value, tw - 20), cx, ty + 96)
    g.fillStyle = '#a5b4fc'
    font(g, 18, 600)
    g.fillText(fit(g, t.sub, tw - 20), cx, ty + 118)
  })

  // ---- footer ----
  g.fillStyle = '#7dd3fc'
  font(g, 23, 700)
  g.fillText('Answer in the live chat · Climb the leaderboard · See you next class 🚀', W / 2, H - 40)
  return c.toDataURL('image/png')
}
