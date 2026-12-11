/**
 * Data for the Daily Leaderboard card (pure: no Electron, no network, unit-tested).
 * Top 3 go on the podium, 4–10 in the list. Trend (▲/▼/NEW) and "Most Improved" compare with the
 * previous class of the same class/batch; when there is no earlier class they are simply left out.
 */
export type CardRowIn = { rank: number; key: string; name: string; correct: number; answered: number; acc: number; avg: number; best: number }
export type CardRow = { rank: number; name: string; correct: number; acc: number; avg: number; best: number; trend: number | 'new' | null; badges: string[] }
export type CardData = {
  teacher: string; link: string; logo: string | null; group: string; date: string
  polls: number; students: number; accuracy: number
  rows: CardRow[]
  fastest: { name: string; secs: number } | null
  streak: { name: string; n: number } | null
  improved: { name: string; up: number } | null
}

export function buildCard(o: {
  teacher: string; link: string; logo: string | null; group: string; date: string
  polls: number; students: number; accuracy: number
  all: CardRowIn[]; prev: Map<string, number> | null; fastest: { key?: string; name: string; secs: number } | null
}): CardData {
  const trend = (r: CardRowIn): number | 'new' | null => (o.prev ? (o.prev.has(r.key) ? o.prev.get(r.key)! - r.rank : 'new') : null)
  let improved: { key: string; name: string; up: number } | null = null
  if (o.prev) for (const r of o.all) {
    const t = trend(r)
    if (typeof t === 'number' && t > 0 && (!improved || t > improved.up)) improved = { key: r.key, name: r.name, up: t }
  }
  let streak: { key: string; name: string; n: number } | null = null
  for (const r of o.all) if (r.best >= 2 && (!streak || r.best > streak.n)) streak = { key: r.key, name: r.name, n: r.best }
  const rows = o.all.slice(0, 10).map((r) => {
    const badges: string[] = []
    if (o.fastest && (o.fastest.key ? o.fastest.key === r.key : o.fastest.name === r.name)) badges.push(`⚡ ${o.fastest.secs}s`)
    if (r.best >= 3) badges.push(`🔥 ${r.best}`)
    if (improved && improved.key === r.key) badges.push(`🚀 ▲${improved.up}`)
    return { rank: r.rank, name: r.name, correct: r.correct, acc: r.acc, avg: r.avg, best: r.best, trend: trend(r), badges }
  })
  return {
    teacher: o.teacher, link: o.link, logo: o.logo, group: o.group, date: o.date,
    polls: o.polls, students: o.students, accuracy: o.accuracy, rows,
    fastest: o.fastest ? { name: o.fastest.name, secs: o.fastest.secs } : null,
    streak: streak ? { name: streak.name, n: streak.n } : null,
    improved: improved ? { name: improved.name, up: improved.up } : null
  }
}

/** Plain-text caption under the picture (no Markdown, so names can never break it). */
export function caption(o: { teacher: string; group: string; date: string; polls: number; students: number; champion?: string | null }): string {
  const lines = [`🏆 ${o.teacher} · ${o.group} · Daily Leaderboard`, `📅 ${o.date} · ${o.polls} ${o.polls === 1 ? 'Poll' : 'Polls'} · ${o.students} ${o.students === 1 ? 'Student' : 'Students'}`]
  if (o.champion) lines.push(`👑 Today's Champion: ${o.champion}`)
  return lines.join('\n').slice(0, 400)
}

/** "data:image/png;base64,..." from the page -> bytes. Anything else (or too big) is refused. */
export function pngBytes(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 7_000_000) return null
  const b = Buffer.from(dataUrl.slice(22), 'base64')
  return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? new Uint8Array(b) : null
}

/** Friendly words for the server's answer codes. */
export const SEND_ERRORS: Record<string, string> = {
  no_channel: 'No Telegram Channel Is Set For You Yet. Ask Your Admin To Add It.',
  bot_cannot_post: 'The Bot Cannot Post There. Make It An Admin Of Your Channel / Group.',
  chat_not_found: 'Telegram Channel Not Found. Ask Your Admin To Check The Link.',
  too_soon: 'Just Sent. Please Wait A Little Before Sending Again.',
  daily_limit: 'Daily Limit Reached (30 Cards). Try Again Tomorrow.',
  not_active: 'Your Account Is Not Active.',
  bot_not_configured: 'Telegram Is Not Set Up On The Server Yet. Ask Your Admin.',
  telegram_busy: 'Telegram Is Busy. Try Again In A Minute.',
  bad_picture: 'Could Not Make The Card. Please Try Again.',
  not_signed_in: 'Please Sign In Again.',
  offline: 'No Internet. Check The Connection And Try Again.'
}
