// Unacademy YT Poll · Edge Function "telegram-send"
// A signed-in teacher's app sends ONE report-card picture (kind=card) or ONE PDF (kind=doc: class notes /
// giveaway); this function posts it with the central bot to THAT teacher's own channel / group (saved by the
// owner in the admin panel). The app never knows the bot token and never chooses the destination.
// Nothing is stored: the file passes straight through to Telegram.
//
// Limits: active account only
//   card: PNG only, max 5 MB · 1 card per 45 s and 30 per day per teacher
//   doc:  PDF only, max 20 MB per file (the app compresses and splits bigger ones) · 80 files / 800 MB per day
// Secrets: TELEGRAM_BOT_TOKEN (added once in Supabase > Edge Functions > Secrets). Never in the app / repo / chat.

type Env = { url: string; serviceKey: string; fallbackApiKey: string; botToken: string }
type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>
export type Res = { status: number; body: any }
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
export const MAX_BYTES = 5 * 1024 * 1024
export const GAP_MS = 45_000
export const PER_DAY = 30
export const DOC_MAX = 20 * 1024 * 1024
export const DOC_GAP_MS = 1_500
export const DOC_PER_DAY = 80
export const DOC_BYTES_PER_DAY = 800 * 1024 * 1024

async function j(res: { json(): Promise<any> }) {
  try {
    return await res.json()
  } catch {
    return null
  }
}
export const isPng = (b: Uint8Array | null) => !!b && b.length > 24 && b.length <= MAX_BYTES && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
export const isPdf = (b: Uint8Array | null) => !!b && b.length > 64 && b.length <= DOC_MAX && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d
export const cleanName = (n: any) => {
  const base = String(n ?? '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '').trim().slice(0, 90) || 'notes'
  return /\.pdf$/i.test(base) ? base : base + '.pdf'
}
export const cleanCaption = (c: any) => String(c ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').slice(0, 400)

export async function handle(
  input: { method: string; authorization: string; apikey: string; photo: Uint8Array | null; caption: string; kind?: 'card' | 'doc'; doc?: Uint8Array | null; filename?: string },
  env: Env,
  f: FetchLike,
  makeForm: (chat: string, caption: string, photo: Uint8Array, doc?: { bytes: Uint8Array; name: string }) => any,
  now: () => number = Date.now
): Promise<Res> {
  if (input.method !== 'POST') return { status: 405, body: { error: 'method' } }
  if (!env.botToken) return { status: 503, body: { error: 'bot_not_configured' } }
  const token = /^Bearer\s+(\S+)$/i.exec(input.authorization || '')?.[1]
  if (!token) return { status: 401, body: { error: 'not_signed_in' } }
  const apikey = input.apikey || env.fallbackApiKey

  // 1) who is calling? (the login service checks the teacher's own token)
  const me = await f(env.url + '/auth/v1/user', { headers: { apikey, Authorization: 'Bearer ' + token } }).catch(() => null)
  const meB = me && me.ok ? await j(me) : null
  const uid = String(meB?.id ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(uid)) return { status: 401, body: { error: 'not_signed_in' } }

  // 2) their account + their own Telegram target (service key: read only what is needed)
  const svc = { apikey: env.serviceKey, Authorization: 'Bearer ' + env.serviceKey, 'Content-Type': 'application/json' }
  const pr = await f(`${env.url}/rest/v1/profiles?id=eq.${uid}&select=status,expires_at,tg_chat,tg_ok`, { headers: svc }).catch(() => null)
  const rows = pr && pr.ok ? await j(pr) : null
  const p = Array.isArray(rows) ? rows[0] : null
  if (!p) return { status: 403, body: { error: 'no_account' } }
  const active = p.status === 'active' && (!p.expires_at || Date.parse(p.expires_at) > now())
  if (!active) return { status: 403, body: { error: 'not_active' } }
  if (!p.tg_chat) return { status: 409, body: { error: 'no_channel' } }

  const isDoc = input.kind === 'doc'
  const since = new Date(now() - 86_400_000).toISOString()
  if (isDoc) {
    // 3) PDF check + limits (count only PDF sends)
    if (!isPdf(input.doc ?? null)) return { status: 400, body: { error: 'bad_pdf' } }
    const sr = await f(`${env.url}/rest/v1/tg_sends?user_id=eq.${uid}&kind=eq.doc&sent_at=gte.${encodeURIComponent(since)}&select=sent_at,bytes&order=sent_at.desc&limit=${DOC_PER_DAY}`, { headers: svc }).catch(() => null)
    const sent = sr && sr.ok ? ((await j(sr)) ?? []) : []
    if (Array.isArray(sent) && sent[0] && now() - Date.parse(sent[0].sent_at) < DOC_GAP_MS) return { status: 429, body: { error: 'too_soon', wait: 2 } }
    if (Array.isArray(sent) && sent.length >= DOC_PER_DAY) return { status: 429, body: { error: 'doc_daily_limit' } }
    const used = Array.isArray(sent) ? sent.reduce((t: number, r: any) => t + (Number(r?.bytes) || 0), 0) : 0
    if (used + input.doc!.length > DOC_BYTES_PER_DAY) return { status: 429, body: { error: 'doc_daily_limit' } }
  } else {
    // 3) picture check
    if (!isPng(input.photo)) return { status: 400, body: { error: 'bad_picture' } }
    // 4) limits (cards only)
    const q = (k: string) => f(`${env.url}/rest/v1/tg_sends?user_id=eq.${uid}${k}&sent_at=gte.${encodeURIComponent(since)}&select=sent_at&order=sent_at.desc&limit=${PER_DAY}`, { headers: svc }).catch(() => null)
    let sr = await q('&kind=eq.card')
    if (sr && !sr.ok) sr = await q('') // database not yet updated with 008: count every send, as before
    const sent = sr && sr.ok ? ((await j(sr)) ?? []) : []
    if (Array.isArray(sent) && sent[0] && now() - Date.parse(sent[0].sent_at) < GAP_MS) {
      return { status: 429, body: { error: 'too_soon', wait: Math.ceil((GAP_MS - (now() - Date.parse(sent[0].sent_at))) / 1000) } }
    }
    if (Array.isArray(sent) && sent.length >= PER_DAY) return { status: 429, body: { error: 'daily_limit' } }
  }

  // 5) send with the central bot
  const method = isDoc ? '/sendDocument' : '/sendPhoto'
  const body = isDoc
    ? makeForm(String(p.tg_chat), cleanCaption(input.caption), new Uint8Array(0), { bytes: input.doc!, name: cleanName(input.filename) })
    : makeForm(String(p.tg_chat), cleanCaption(input.caption), input.photo!)
  const tg = await f('https://api.telegram.org/bot' + env.botToken + method, { method: 'POST', body }).catch(() => null)
  const tgB = tg ? await j(tg) : null
  if (!tgB?.ok) {
    const d = String(tgB?.description ?? '')
    const error = /chat not found/i.test(d) ? 'chat_not_found' : /rights|administrator|not enough|kicked|not a member|forbidden/i.test(d) ? 'bot_cannot_post' : /too many/i.test(d) ? 'telegram_busy' : 'telegram_failed'
    if (error === 'bot_cannot_post' || error === 'chat_not_found') {
      await f(`${env.url}/rest/v1/profiles?id=eq.${uid}`, { method: 'PATCH', headers: { ...svc, Prefer: 'return=minimal' }, body: JSON.stringify({ tg_ok: false }) }).catch(() => null)
    }
    return { status: 502, body: { error } }
  }
  await f(`${env.url}/rest/v1/tg_sends`, { method: 'POST', headers: { ...svc, Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, chat: String(p.tg_chat), kind: isDoc ? 'doc' : 'card', bytes: isDoc ? input.doc!.length : 0 }) }).catch(() => null)
  if (!p.tg_ok) await f(`${env.url}/rest/v1/profiles?id=eq.${uid}`, { method: 'PATCH', headers: { ...svc, Prefer: 'return=minimal' }, body: JSON.stringify({ tg_ok: true }) }).catch(() => null)
  return { status: 200, body: { ok: true } }
}

// Supabase runs this file with Deno; in tests (Node) this block is skipped.
const D = (globalThis as any).Deno
if (D?.serve) {
  D.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
    let photo: Uint8Array | null = null
    let doc: Uint8Array | null = null
    let caption = ''
    let filename = ''
    const kind = req.headers.get('x-pv-kind') === 'doc' ? 'doc' : 'card'
    try {
      const len = Number(req.headers.get('content-length') ?? '0')
      if (len > (kind === 'doc' ? DOC_MAX : MAX_BYTES) + 100_000) throw new Error('too big')
      const form = await req.formData()
      const file = form.get(kind === 'doc' ? 'document' : 'photo')
      if (file && typeof file !== 'string') {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (kind === 'doc') doc = bytes
        else photo = bytes
      }
      caption = String(form.get('caption') ?? '')
      filename = String(form.get('filename') ?? '')
    } catch {
      /* bad body -> bad_picture / bad_pdf */
    }
    const env: Env = {
      url: D.env.get('SUPABASE_URL') ?? '',
      serviceKey: D.env.get('SUPABASE_' + 'SERVICE_' + 'ROLE_KEY') /* name of the variable Supabase fills in; no value here */ ?? '',
      fallbackApiKey: D.env.get('SUPABASE_ANON_KEY') ?? '',
      botToken: D.env.get('TELEGRAM_BOT_TOKEN') ?? ''
    }
    const r = await handle(
      { method: req.method, authorization: req.headers.get('authorization') ?? '', apikey: req.headers.get('apikey') ?? '', photo, caption, kind, doc, filename },
      env,
      (u, i) => fetch(u, i) as any,
      (chat, cap, png, d) => {
        const fd = new FormData()
        fd.append('chat_id', chat)
        if (cap) fd.append('caption', cap)
        if (d) fd.append('document', new Blob([d.bytes as unknown as BlobPart], { type: 'application/pdf' }), d.name)
        else fd.append('photo', new Blob([png as unknown as BlobPart], { type: 'image/png' }), 'daily-leaderboard.png')
        return fd
      }
    )
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { ...CORS, 'Content-Type': 'application/json' } })
  })
}
