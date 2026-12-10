/**
 * Telegram report card: pure helpers (no Electron, no network of their own) so they are unit-tested.
 * The teacher makes their OWN bot with @BotFather; the token stays on their computer only.
 */
export type TgChat = { id: string; title: string; type: string }
export type TgFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: any }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>

const API = 'https://api.telegram.org/bot'

export const validToken = (t: unknown): t is string => typeof t === 'string' && /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(t.trim())
export const validChatId = (id: unknown): id is string => typeof id === 'string' && (/^-?\d{1,20}$/.test(id) || /^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(id))

/** "https://t.me/mathsvalebhaiya", "t.me/x", "@x" or a numeric id -> what Telegram accepts as chat_id ('@x' / '-100…'). */
export function chatFromLink(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const t = input.trim()
  if (/^-?\d{1,20}$/.test(t)) return t
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})\/?(?:\?.*)?$/i.exec(t) ?? /^@([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(t)
  if (!m || /^(joinchat|addstickers|share|proxy|c)$/i.test(m[1])) return null // private invite links (t.me/+…) have no public name
  return '@' + m[1]
}

/** Groups / channels the bot has seen (someone wrote /start there, or the bot was added). Newest first, no duplicates. */
export function chatsFromUpdates(body: any): TgChat[] {
  const seen = new Map<string, TgChat>()
  const list = Array.isArray(body?.result) ? body.result : []
  for (let i = list.length - 1; i >= 0; i--) {
    const u = list[i]
    const chat = u?.message?.chat ?? u?.channel_post?.chat ?? u?.my_chat_member?.chat ?? u?.edited_message?.chat
    if (!chat || !['group', 'supergroup', 'channel'].includes(chat.type)) continue
    const id = String(chat.id)
    if (!validChatId(id) || seen.has(id)) continue
    seen.set(id, { id, title: String(chat.title ?? 'Group').replace(/[\u0000-\u001f]/g, '').slice(0, 60), type: chat.type })
  }
  return [...seen.values()]
}

/** Short caption under the photo. Plain text (no Markdown), so names can never break the formatting. */
export function caption(o: { brand: string; group: string; date: string; polls: number; students: number; champion?: string | null }): string {
  const lines = [`🏆 ${o.brand} · ${o.group}`, `📅 ${o.date} · ${o.polls} ${o.polls === 1 ? 'Poll' : 'Polls'} · ${o.students} ${o.students === 1 ? 'Student' : 'Students'}`]
  if (o.champion) lines.push(`👑 Today's Champion: ${o.champion}`)
  lines.push('Keep answering in the live chat. See you in the next class! 🚀')
  return lines.join('\n').slice(0, 1000)
}

/** Friendly message for a Telegram error answer. */
export function tgError(status: number, body: any): string {
  const d = String(body?.description ?? '')
  if (status === 401 || /unauthorized/i.test(d)) return 'Bot Token Is Wrong. Copy It Again From @BotFather.'
  if (/chat not found/i.test(d)) return 'Group Not Found. Add The Bot To The Group Again.'
  if (/not enough rights|have no rights|administrator/i.test(d)) return 'The Bot Cannot Post There. Make It An Admin Of The Group / Channel.'
  if (/kicked|blocked/i.test(d)) return 'The Bot Was Removed From The Group. Add It Again.'
  if (status === 429) return 'Telegram Says: Too Many Messages. Try Again In A Minute.'
  return d ? 'Telegram: ' + d.slice(0, 120) : 'Could Not Reach Telegram. Check The Internet.'
}

export async function getMe(token: string, f: TgFetch): Promise<{ ok: true; username: string } | { ok: false; error: string }> {
  try {
    const r = await f(API + token + '/getMe')
    const b = await r.json().catch(() => null)
    if (r.ok && b?.ok) return { ok: true, username: String(b.result?.username ?? 'bot') }
    return { ok: false, error: tgError(r.status, b) }
  } catch {
    return { ok: false, error: 'Could Not Reach Telegram. Check The Internet.' }
  }
}

export async function findChats(token: string, f: TgFetch): Promise<{ ok: true; chats: TgChat[] } | { ok: false; error: string }> {
  try {
    const r = await f(API + token + '/getUpdates?allowed_updates=' + encodeURIComponent('["message","channel_post","my_chat_member"]'))
    const b = await r.json().catch(() => null)
    if (r.ok && b?.ok) return { ok: true, chats: chatsFromUpdates(b) }
    return { ok: false, error: tgError(r.status, b) }
  } catch {
    return { ok: false, error: 'Could Not Reach Telegram. Check The Internet.' }
  }
}

/** Sends the PNG card with its caption. `form` is built by the caller (FormData exists in Electron / Node 18+). */
export async function sendPhoto(token: string, form: any, f: TgFetch): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await f(API + token + '/sendPhoto', { method: 'POST', body: form })
    const b = await r.json().catch(() => null)
    if (r.ok && b?.ok) return { ok: true }
    return { ok: false, error: tgError(r.status, b) }
  } catch {
    return { ok: false, error: 'Could Not Reach Telegram. Check The Internet.' }
  }
}

/** "data:image/png;base64,..." from the page -> bytes. Anything else (or too big) is refused. */
export function pngBytes(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 12_000_000) return null
  const b = Buffer.from(dataUrl.slice(22), 'base64')
  return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? new Uint8Array(b) : null
}
