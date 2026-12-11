/**
 * Daily Leaderboard card, drawn on a canvas (1080 wide; height follows the content).
 * Podium for 1–3, list for 4–10 (score bar, average time, trend), up to three highlight tiles.
 * No web fonts, images or network needed (the teacher's brand logo is used when there is one).
 */
const W = 1080
const FONT = '"Segoe UI", Inter, system-ui, sans-serif'
const GOLD = ['#fff3b0', '#fbbf24', '#d97706'], SILV = ['#f8fafc', '#cbd5e1', '#64748b'], BRON = ['#fed7aa', '#fb923c', '#9a3412']
type G = CanvasRenderingContext2D

function rr(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath()
}
const F = (g: G, s: number, w = 700) => (g.font = `${w} ${s}px ${FONT}`)
function fit(g: G, t: string, max: number) {
  if (g.measureText(t).width <= max) return t
  let s = t
  while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1)
  return s.trimEnd() + '…'
}
const ini = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase() || '?'
function lin(g: G, x0: number, y0: number, x1: number, y1: number, stops: string[]) {
  const l = g.createLinearGradient(x0, y0, x1, y1)
  stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c))
  return l
}
function glow(g: G, x: number, y: number, r: number, c: string) {
  const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, c); q.addColorStop(1, '#0000'); g.fillStyle = q; g.fillRect(x - r, y - r, 2 * r, 2 * r)
}
function avatar(g: G, x: number, y: number, r: number, name: string, ring: string[], hue: number) {
  g.save(); g.shadowColor = ring[1]; g.shadowBlur = r > 30 ? 28 : 0
  g.beginPath(); g.arc(x, y, r + (r > 30 ? 6 : 2), 0, 7); g.fillStyle = lin(g, x, y - r, x, y + r, ring); g.fill(); g.restore()
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = lin(g, x - r, y - r, x + r, y + r, [`hsl(${hue} 70% 34%)`, `hsl(${hue + 40} 70% 22%)`]); g.fill()
  g.fillStyle = '#fff'; F(g, r * 0.78, 800); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ini(name), x, y + 2); g.textBaseline = 'alphabetic'
}
function chip(g: G, x: number, y: number, text: string, bg: string, fg: string, size = 20, align: 'left' | 'right' = 'left') {
  F(g, size, 800)
  const w = g.measureText(text).width + size * 1.1, h = size * 1.55
  const x0 = align === 'right' ? x - w : x
  rr(g, x0, y - h * 0.72, w, h, h / 2); g.fillStyle = bg; g.fill()
  g.fillStyle = fg; g.textAlign = 'center'; g.fillText(text, x0 + w / 2, y + size * 0.08)
  return w
}
function img(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src })
}
const hueOf = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h }

export async function drawReportCard(d: CardData): Promise<string> {
  const rest = d.rows.slice(3, 10)
  const tiles = [
    d.fastest && { i: '⚡', l: 'FASTEST FINGER', v: d.fastest.name, s: `${d.fastest.secs}s correct answer` },
    d.streak && { i: '🔥', l: 'LONGEST STREAK', v: d.streak.name, s: `${d.streak.n} correct in a row` },
    d.improved && { i: '🚀', l: 'MOST IMPROVED', v: d.improved.name, s: `▲${d.improved.up} places since last class` }
  ].filter(Boolean) as { i: string; l: string; v: string; s: string }[]
  const showTrend = d.rows.some((r) => r.trend !== null)
  const listTop = 896
  const H = listTop + (rest.length ? 38 + rest.length * 66 : 0) + (tiles.length ? 20 + 132 : 0) + 64

  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = lin(g, 0, 0, W, H, ['#050816', '#0a1029', '#140b2e']); g.fillRect(0, 0, W, H)
  glow(g, 160, 120, 560, '#22d3ee1f'); glow(g, 940, H - 120, 640, '#a855f726'); glow(g, 540, 500, 460, '#fbbf241c')
  g.strokeStyle = '#ffffff08'; g.lineWidth = 1
  for (let x = 0; x <= W; x += 54) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke() }
  for (let y = 0; y <= H; y += 54) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke() }
  rr(g, 16, 16, W - 32, H - 32, 40); g.strokeStyle = '#ffffff22'; g.lineWidth = 2; g.stroke()

  // ---- header: teacher (logo or initials), Telegram link, date + class ----
  const logo = d.logo ? await img(d.logo) : null
  g.save(); rr(g, 56, 52, 92, 92, 24); g.clip()
  if (logo) g.drawImage(logo, 56, 52, 92, 92)
  else { g.fillStyle = lin(g, 56, 52, 148, 144, ['#f97316', '#db2777']); g.fillRect(56, 52, 92, 92); g.fillStyle = '#fff'; F(g, 40, 900); g.textAlign = 'center'; g.fillText(ini(d.teacher), 102, 113) }
  g.restore()
  g.textAlign = 'left'; g.fillStyle = '#fff'; F(g, 40, 800); g.fillText(fit(g, d.teacher, 520), 170, d.link ? 96 : 112)
  if (d.link) {
    rr(g, 170, 110, 28, 28, 14); g.fillStyle = '#229ed9'; g.fill()
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(177, 124); g.lineTo(192, 117); g.lineTo(188, 132); g.lineTo(184, 127); g.closePath(); g.fill()
    g.fillStyle = '#7dd3fc'; F(g, 22, 700); g.fillText(fit(g, d.link, 380), 208, 132)
  }
  chip(g, W - 56, 92, d.date, '#ffffff14', '#e2e8f0', 22, 'right')
  chip(g, W - 56, 132, d.group, '#22d3ee26', '#67e8f9', 20, 'right')

  // ---- title + stats ----
  g.textAlign = 'center'; g.shadowColor = '#f59e0b99'; g.shadowBlur = 34
  g.fillStyle = lin(g, 0, 190, 0, 262, GOLD); F(g, 78, 900); g.fillText("TODAY'S CHAMPIONS", W / 2, 258); g.shadowBlur = 0
  F(g, 22, 700)
  const stats = [`🧠 ${d.polls} ${d.polls === 1 ? 'Poll' : 'Polls'}`, `👥 ${d.students} ${d.students === 1 ? 'Student' : 'Students'}`, `🎯 ${d.accuracy}% Accuracy`]
  let sx = W / 2 - stats.reduce((a, s) => a + g.measureText(s).width + 46, -14) / 2
  for (const s of stats) {
    const w = g.measureText(s).width + 32
    rr(g, sx, 284, w, 40, 20); g.fillStyle = '#ffffff10'; g.fill(); g.strokeStyle = '#ffffff22'; g.lineWidth = 1; g.stroke()
    g.fillStyle = '#cbd5e1'; g.textAlign = 'center'; g.fillText(s, sx + w / 2, 311); sx += w + 14
  }

  // ---- podium 2 · 1 · 3 ----
  const P = [{ i: 1, cx: 220, top: 684, ring: SILV, hue: 210 }, { i: 0, cx: 540, top: 634, ring: GOLD, hue: 35 }, { i: 2, cx: 860, top: 714, ring: BRON, hue: 15 }]
  const base = 862
  if (!d.rows.length) { g.fillStyle = '#94a3b8'; F(g, 32, 600); g.textAlign = 'center'; g.fillText('No Correct Answers In This Class Yet', W / 2, 600) }
  for (const p of P) {
    const r = d.rows[p.i]
    if (!r) continue
    const bw = p.i === 0 ? 300 : 270
    rr(g, p.cx - bw / 2, p.top, bw, base - p.top, 22)
    g.fillStyle = lin(g, 0, p.top, 0, base, [p.ring[1] + '55', '#0b1230ee']); g.fill()
    g.strokeStyle = p.ring[1]; g.lineWidth = 3; g.stroke()
    const ns = [96, 76, 62][p.i]
    g.fillStyle = lin(g, 0, p.top + 10, 0, p.top + ns, [p.ring[0], p.ring[2]]); F(g, ns, 900); g.textAlign = 'center'
    g.fillText(String(p.i + 1), p.cx, p.top + ns * 0.82 + 12)
    g.fillStyle = '#e2e8f0'; F(g, 22, 800); g.fillText(`${r.correct}/${d.polls} Correct`, p.cx, base - 52)
    g.fillStyle = '#94a3b8'; F(g, 19, 700); g.fillText(`${r.acc}% · ⏱ ${r.avg.toFixed(1)}s`, p.cx, base - 22)
    const streak = r.best >= 3
    const ar = p.i === 0 ? 62 : 50, ay = p.top - ar - (streak ? 116 : 84)
    avatar(g, p.cx, ay, ar, r.name, p.ring, p.hue)
    if (p.i === 0) { F(g, 58, 400); g.fillText('👑', p.cx + 4, ay - ar - 6) }
    g.fillStyle = '#fff'; F(g, p.i === 0 ? 34 : 28, 800); g.fillText(fit(g, r.name, bw + 20), p.cx, p.top - (streak ? 64 : 30))
    if (streak) { F(g, 16, 800); const t = `🔥 ${r.best} In A Row`; const w = g.measureText(t).width + 18; chip(g, p.cx - w / 2, p.top - 28, t, '#ea580c40', '#fdba74', 16) }
  }

  // ---- 4–10 ----
  let y = listTop
  if (rest.length) {
    g.textAlign = 'left'; g.fillStyle = '#94a3b8'; F(g, 17, 800)
    g.fillText('#', 74, y + 22); g.fillText('STUDENT', 160, y + 22); g.fillText('SCORE', 640, y + 22)
    g.textAlign = 'right'; g.fillText('AVG TIME', showTrend ? 920 : 1018, y + 22); if (showTrend) g.fillText('TREND', 1018, y + 22)
    y += 38
    rest.forEach((r, k) => {
      rr(g, 56, y, W - 112, 58, 16); g.fillStyle = k % 2 ? '#ffffff08' : '#ffffff0e'; g.fill(); g.strokeStyle = '#ffffff12'; g.lineWidth = 1; g.stroke()
      g.textAlign = 'center'; g.fillStyle = '#67e8f9'; F(g, 26, 900); g.fillText(String(r.rank), 88, y + 39)
      avatar(g, 140, y + 29, 18, r.name, ['#334155', '#475569', '#1e293b'], hueOf(r.name))
      g.textAlign = 'left'; g.fillStyle = '#f1f5f9'; F(g, 25, 700)
      const nm = fit(g, r.name, r.badges.length ? 280 : 440); g.fillText(nm, 172, y + 38)
      let bx = 172 + g.measureText(nm).width + 12
      for (const b of r.badges) { if (bx > 600) break; bx += chip(g, bx, y + 36, b, b.startsWith('🔥') ? '#ea580c33' : b.startsWith('⚡') ? '#eab30833' : '#22c55e33', '#fde68a', 15) + 6 }
      const sx2 = 640, sw = showTrend ? 170 : 220, f = r.correct / Math.max(1, d.polls)
      rr(g, sx2, y + 22, sw, 14, 7); g.fillStyle = '#1e293b'; g.fill()
      rr(g, sx2, y + 22, Math.max(14, sw * f), 14, 7); g.fillStyle = lin(g, sx2, 0, sx2 + sw, 0, ['#22d3ee', '#a855f7']); g.fill()
      g.textAlign = 'left'; g.fillStyle = '#e2e8f0'; F(g, 20, 800); g.fillText(`${r.correct}/${d.polls}`, sx2 + sw + 10, y + 37)
      g.textAlign = 'right'; g.fillStyle = '#cbd5e1'; F(g, 21, 700); g.fillText(r.avg.toFixed(1) + 's', showTrend ? 920 : 1018, y + 38)
      if (showTrend && r.trend !== null) {
        const t = r.trend
        const tt = t === 'new' ? 'NEW' : t > 0 ? `▲${t}` : t < 0 ? `▼${-t}` : '–'
        chip(g, 1018, y + 37, tt, t === 'new' ? '#3b82f633' : t > 0 ? '#22c55e2e' : t < 0 ? '#ef44442e' : '#ffffff10', t === 'new' ? '#93c5fd' : t > 0 ? '#86efac' : t < 0 ? '#fca5a5' : '#94a3b8', 17, 'right')
      }
      y += 66
    })
  }

  // ---- highlights ----
  if (tiles.length) {
    y += 20
    const tw = (W - 112 - (tiles.length - 1) * 16) / tiles.length
    tiles.forEach((t, k) => {
      const x = 56 + k * (tw + 16)
      rr(g, x, y, tw, 132, 22); g.fillStyle = lin(g, 0, y, 0, y + 132, ['#1e293b', '#0f172a']); g.fill(); g.strokeStyle = '#33415599'; g.lineWidth = 2; g.stroke()
      g.textAlign = 'left'; F(g, 34, 400); g.fillText(t.i, x + 20, y + 52)
      g.fillStyle = '#94a3b8'; F(g, 15, 800); g.fillText(t.l, x + 68, y + 42)
      g.fillStyle = '#fff'; F(g, 26, 800); g.fillText(fit(g, t.v, tw - 40), x + 20, y + 92)
      g.fillStyle = '#a5b4fc'; F(g, 17, 600); g.fillText(fit(g, t.s, tw - 40), x + 20, y + 118)
    })
  }
  return c.toDataURL('image/png')
}
