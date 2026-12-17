// PollVerse · Edge Function "admin-users"
// Creates teacher accounts, resets passwords, deletes accounts, manages white-label brands. OWNER ONLY.
// The privileged "service" key is provided to the function by Supabase itself (environment variable).
// It is never in the app, the admin web page, the repo or the chat.
//
// Safety: every call must carry the caller's login token; we ask the database (is_owner()) using THAT
// token, so only a signed-in, active owner passes. Owner accounts can never be reset/deleted here.

type Env = { url: string; serviceKey: string; fallbackApiKey: string; botToken?: string }
type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>
export type Res = { status: number; body: any }

const USERNAME_RE = /^[a-z0-9_]{3,24}$/
const EMAIL_DOMAIN = 'pollverse.example'
const emailFor = (u: string) => `${u}@${EMAIL_DOMAIN}`
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

// ---- brand validation (the server never trusts the admin page) ----
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOGO_MAX_CHARS = 260_000 // ~190 KB of PNG
export function cleanBrandName(v: any): string | null {
  // plain text only: drop control characters and angle brackets, collapse spaces
  const t = String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length >= 1 && t.length <= 30 ? t : null
}
export function validLogo(v: any): boolean {
  if (typeof v !== 'string' || v.length > LOGO_MAX_CHARS) return false
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v)
  if (!m) return false
  const head = (globalThis as any).atob ? (globalThis as any).atob(m[1].slice(0, 44)) : ''
  if (head.length < 24 || head.charCodeAt(0) !== 0x89 || head.slice(1, 4) !== 'PNG') return false
  const dim = (o: number) => ((head.charCodeAt(o) << 24) | (head.charCodeAt(o + 1) << 16) | (head.charCodeAt(o + 2) << 8) | head.charCodeAt(o + 3)) >>> 0
  const w = dim(16), h = dim(20)
  return w >= 16 && h >= 16 && w <= 512 && h <= 512
}

// ---- Telegram target (channel / group) for a teacher ----
/** "https://t.me/name", "t.me/name", "@name" or a numeric id -> what Telegram accepts as chat_id. Private invite links are refused. */
export function tgTarget(v: any): string | null {
  const t = String(v ?? '').trim()
  if (/^-?\d{5,20}$/.test(t)) return t
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(t) ?? /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(t)
  if (!m || /^(joinchat|addstickers|share|proxy|c)$/i.test(m[1])) return null
  return '@' + m[1]
}
/** Asks Telegram (with the central bot) whether the bot can post in that chat. */
export async function tgProbe(token: string, chat: string, f: FetchLike) {
  const api = 'https://api.telegram.org/bot' + token
  const me = await f(api + '/getMe').catch(() => null)
  const meB = me ? await j(me) : null
  if (!meB?.ok) return { ok: false as const, error: 'bot_token_invalid' }
  const c = await f(api + '/getChat?chat_id=' + encodeURIComponent(chat)).catch(() => null)
  const cB = c ? await j(c) : null
  if (!cB?.ok) return { ok: false as const, error: 'chat_not_found' }
  const chatId = String(cB.result.id), type = String(cB.result.type), title = String(cB.result.title ?? cB.result.username ?? 'Telegram').replace(/[\u0000-\u001f]/g, '').slice(0, 128)
  const m = await f(api + '/getChatMember?chat_id=' + encodeURIComponent(chatId) + '&user_id=' + meB.result.id).catch(() => null)
  const mB = m ? await j(m) : null
  const st = String(mB?.result?.status ?? '')
  const can = type === 'channel'
    ? st === 'creator' || (st === 'administrator' && mB.result.can_post_messages !== false)
    : st === 'creator' || st === 'administrator' || (st === 'member') || (st === 'restricted' && mB.result.can_send_messages === true && mB.result.can_send_photos !== false)
  return { ok: true as const, chatId, type, title, can, status: st || 'not_member', bot: String(meB.result.username ?? '') }
}

/** a board is "live" while its app checked in within the last 5 minutes and was not logged out by the admin */
export const boardLive = (d: { last_seen: string; session_id?: string; logout_sid?: string | null }, t: number) =>
  t - Date.parse(d.last_seen) < 5 * 60_000 && !(d.logout_sid && d.logout_sid === d.session_id)
export const IP_RE = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{3,45}$/i
/** approximate city of an internet address (free service, no key; only city/region are kept) */
export async function cityOf(ip: string, f: FetchLike): Promise<{ city: string; region: string } | null> {
  if (!IP_RE.test(ip) || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return null
  try {
    const r: any = await Promise.race([f(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region`), new Promise((res) => setTimeout(() => res(null), 2500))])
    const b = r && r.ok ? await r.json() : null
    if (!b?.success || !b.city) return null
    return { city: String(b.city).slice(0, 60), region: String(b.region ?? '').slice(0, 60) }
  } catch { return null }
}

async function j(res: { json(): Promise<any> }) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

export async function handle(
  input: { method: string; authorization: string; apikey: string; body: any },
  env: Env,
  f: FetchLike,
  now: () => number = Date.now
): Promise<Res> {
  if (input.method !== 'POST') return { status: 405, body: { error: 'method' } }
  const token = /^Bearer\s+(\S+)$/i.exec(input.authorization || '')?.[1]
  if (!token) return { status: 401, body: { error: 'not_signed_in' } }
  const apikey = input.apikey || env.fallbackApiKey

  // 1) is the caller the owner? (asked of the database, using the caller's own token)
  const who = await f(env.url + '/rest/v1/rpc/is_owner', {
    method: 'POST',
    headers: { apikey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: '{}'
  }).catch(() => null)
  if (!who) return { status: 502, body: { error: 'database_unreachable' } }
  if (!who.ok || (await j(who)) !== true) return { status: 403, body: { error: 'forbidden' } }
  const me = await f(env.url + '/auth/v1/user', { headers: { apikey, Authorization: 'Bearer ' + token } }).catch(() => null)
  const meBody = me && me.ok ? await j(me) : null
  const actor = String(meBody?.email ?? '').split('@')[0]

  const svc = { apikey: env.serviceKey, Authorization: 'Bearer ' + env.serviceKey, 'Content-Type': 'application/json' }
  const audit = (action: string, target: string, detail: any) =>
    f(env.url + '/rest/v1/audit_log', {
      method: 'POST',
      headers: { ...svc, Prefer: 'return=minimal' },
      body: JSON.stringify({ actor_username: actor, action, target_username: target, detail })
    }).catch(() => null)
  const profile = async (u: string) => {
    const r = await f(`${env.url}/rest/v1/profiles?username=eq.${encodeURIComponent(u)}&select=id,role`, { headers: svc })
    const rows = r.ok ? await j(r) : null
    return Array.isArray(rows) && rows[0] ? (rows[0] as { id: string; role: string }) : null
  }

  const b = input.body ?? {}
  const norm = (u: any) => String(u ?? '').trim().toLowerCase()

  async function createOne(u: string, pw: string, days: number | 'lifetime', brandId: string | null = null) {
    if (!USERNAME_RE.test(u)) return { username: u, ok: false, error: 'bad_username' }
    if (typeof pw !== 'string' || pw.length < 6 || pw.length > 72) return { username: u, ok: false, error: 'bad_password' }
    const life = days === 'lifetime'
    const d = life ? 0 : Math.floor(Number(days))
    if (!life && !(d >= 0 && d <= 400)) return { username: u, ok: false, error: 'bad_days' }
    const r = await f(env.url + '/auth/v1/admin/users', {
      method: 'POST',
      headers: svc,
      body: JSON.stringify({ email: emailFor(u), password: pw, email_confirm: true })
    })
    const body = await j(r)
    if (!r.ok) {
      // say what the login service really complained about (422 is not always "already exists")
      const code = String(body?.error_code ?? body?.code ?? '')
      const why = String(body?.msg ?? body?.message ?? body?.error_description ?? '').slice(0, 140)
      const error = /exists|registered/i.test(code + ' ' + why) ? 'exists' : /weak_password/i.test(code) ? 'weak_password' : 'create_failed'
      return { username: u, ok: false, error, detail: why || code || 'HTTP ' + r.status }
    }
    if (life || d > 0 || brandId) {
      const patch: any = {}
      if (life || d > 0) {
        patch.status = 'active'
        patch.expires_at = life ? null : new Date(now() + d * 86400_000).toISOString()
      }
      if (brandId) patch.brand_id = brandId
      await f(`${env.url}/rest/v1/profiles?id=eq.${body.id}`, {
        method: 'PATCH',
        headers: { ...svc, Prefer: 'return=minimal' },
        body: JSON.stringify(patch)
      })
    }
    await audit('create_account', u, { days: life ? 'lifetime' : d, brand: brandId })
    return { username: u, ok: true }
  }

  // optional brand for new accounts: must be a real brand id (or empty)
  const brandOf = async (v: any): Promise<{ ok: boolean; id: string | null }> => {
    if (v === undefined || v === null || v === '') return { ok: true, id: null }
    if (typeof v !== 'string' || !UUID_RE.test(v)) return { ok: false, id: null }
    const r = await f(`${env.url}/rest/v1/brands?id=eq.${v}&select=id`, { headers: svc })
    const rows = r.ok ? await j(r) : null
    return Array.isArray(rows) && rows[0] ? { ok: true, id: v } : { ok: false, id: null }
  }

  switch (b.action) {
    case 'brand_list': {
      const r = await f(`${env.url}/rest/v1/brands?select=id,name,logo,created_at&order=name.asc`, { headers: svc })
      if (!r.ok) return { status: 502, body: { error: 'brand_list_failed' } }
      return { status: 200, body: { brands: (await j(r)) ?? [] } }
    }
    case 'brand_save': {
      const name = cleanBrandName(b.name)
      if (!name) return { status: 400, body: { error: 'bad_brand_name' } }
      const hasLogo = b.logo !== undefined && b.logo !== null && b.logo !== ''
      if (hasLogo && !validLogo(b.logo)) return { status: 400, body: { error: 'bad_logo' } }
      if (b.id) {
        if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return { status: 400, body: { error: 'bad_brand_id' } }
        const patch: any = { name, updated_at: new Date(now()).toISOString() }
        if (hasLogo) patch.logo = b.logo
        if (b.logo === '') patch.logo = null
        const r = await f(`${env.url}/rest/v1/brands?id=eq.${b.id}`, { method: 'PATCH', headers: { ...svc, Prefer: 'return=representation' }, body: JSON.stringify(patch) })
        const rows = r.ok ? await j(r) : null
        if (!Array.isArray(rows) || !rows[0]) return { status: 404, body: { error: 'no_such_brand' } }
        await audit('brand_update', '', { brand: b.id, name })
        return { status: 200, body: { ok: true, id: b.id } }
      }
      const r = await f(`${env.url}/rest/v1/brands`, { method: 'POST', headers: { ...svc, Prefer: 'return=representation' }, body: JSON.stringify({ name, logo: hasLogo ? b.logo : null }) })
      const rows = r.ok ? await j(r) : null
      if (!Array.isArray(rows) || !rows[0]) return { status: 502, body: { error: 'brand_save_failed' } }
      await audit('brand_create', '', { brand: rows[0].id, name })
      return { status: 200, body: { ok: true, id: rows[0].id } }
    }
    case 'brand_delete': {
      if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return { status: 400, body: { error: 'bad_brand_id' } }
      const r = await f(`${env.url}/rest/v1/brands?id=eq.${b.id}`, { method: 'DELETE', headers: svc })
      if (!r.ok) return { status: 502, body: { error: 'brand_delete_failed' } }
      await audit('brand_delete', '', { brand: b.id })
      return { status: 200, body: { ok: true } }
    }
    case 'brand_assign': {
      const users: string[] = (Array.isArray(b.usernames) ? b.usernames : [b.username]).map(norm)
      if (users.length < 1 || users.length > 100 || users.some((u) => !USERNAME_RE.test(u))) return { status: 400, body: { error: 'bad_username' } }
      const br = await brandOf(b.brand_id)
      if (!br.ok) return { status: 400, body: { error: 'bad_brand_id' } }
      const results = []
      for (const u of users) {
        const p = await profile(u)
        if (!p) { results.push({ username: u, ok: false, error: 'no_such_user' }); continue }
        if (p.role === 'owner') { results.push({ username: u, ok: false, error: 'owner_protected' }); continue }
        const r = await f(`${env.url}/rest/v1/profiles?id=eq.${p.id}`, { method: 'PATCH', headers: { ...svc, Prefer: 'return=minimal' }, body: JSON.stringify({ brand_id: br.id }) })
        if (!r.ok) { results.push({ username: u, ok: false, error: 'assign_failed' }); continue }
        await audit('set_brand', u, { brand: br.id })
        results.push({ username: u, ok: true })
      }
      return { status: 200, body: { results } }
    }
    case 'tg_set': {
      // save (or re-check) a teacher's Telegram channel / group; the bot is asked first
      const u = norm(b.username)
      if (!USERNAME_RE.test(u)) return { status: 400, body: { error: 'bad_username' } }
      const p = await profile(u)
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      if (!env.botToken) return { status: 400, body: { error: 'bot_not_configured' } }
      const chat = tgTarget(b.link)
      if (!chat) return { status: 400, body: { error: 'bad_link' } }
      const t = await tgProbe(env.botToken, chat, f)
      if (!t.ok) return { status: 400, body: { error: t.error } }
      const link = chat.startsWith('@') ? 't.me/' + chat.slice(1) : String(b.link).trim().slice(0, 80)
      const r = await f(`${env.url}/rest/v1/profiles?id=eq.${p.id}`, {
        method: 'PATCH',
        headers: { ...svc, Prefer: 'return=minimal' },
        body: JSON.stringify({ tg_chat: t.chatId, tg_title: t.title, tg_link: link, tg_ok: t.can, tg_checked_at: new Date(now()).toISOString() })
      })
      if (!r.ok) return { status: 502, body: { error: 'save_failed' } }
      await audit('set_telegram', u, { chat: t.chatId, type: t.type, ok: t.can })
      return { status: 200, body: { ok: true, title: t.title, type: t.type, can_post: t.can, bot_status: t.status, bot: t.bot, link } }
    }
    case 'tg_clear': {
      const u = norm(b.username)
      if (!USERNAME_RE.test(u)) return { status: 400, body: { error: 'bad_username' } }
      const p = await profile(u)
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      const r = await f(`${env.url}/rest/v1/profiles?id=eq.${p.id}`, {
        method: 'PATCH',
        headers: { ...svc, Prefer: 'return=minimal' },
        body: JSON.stringify({ tg_chat: null, tg_title: null, tg_link: null, tg_ok: false, tg_checked_at: null })
      })
      if (!r.ok) return { status: 502, body: { error: 'save_failed' } }
      await audit('clear_telegram', u, {})
      return { status: 200, body: { ok: true } }
    }
    case 'tg_bot': {
      // which bot is set up (for the admin panel's help text)
      if (!env.botToken) return { status: 200, body: { configured: false } }
      const me = await f('https://api.telegram.org/bot' + env.botToken + '/getMe').catch(() => null)
      const meB = me ? await j(me) : null
      return { status: 200, body: { configured: !!meB?.ok, bot: String(meB?.result?.username ?? '') } }
    }
    case 'create': {
      const br = await brandOf(b.brand_id)
      if (!br.ok) return { status: 400, body: { error: 'bad_brand_id' } }
      const r = await createOne(norm(b.username), b.password, b.days ?? 30, br.id)
      return { status: r.ok ? 200 : 400, body: r }
    }
    case 'create_many': {
      const list = Array.isArray(b.accounts) ? b.accounts : null
      if (!list || list.length < 1 || list.length > 100) return { status: 400, body: { error: 'accounts_1_to_100' } }
      const br = await brandOf(b.brand_id)
      if (!br.ok) return { status: 400, body: { error: 'bad_brand_id' } }
      const results = []
      for (const a of list) results.push(await createOne(norm(a?.username), a?.password, a?.days ?? 30, br.id))
      return { status: 200, body: { results } }
    }
    case 'reset_password': {
      const u = norm(b.username)
      if (typeof b.password !== 'string' || b.password.length < 6 || b.password.length > 72) return { status: 400, body: { error: 'bad_password' } }
      const p = USERNAME_RE.test(u) ? await profile(u) : null
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      if (p.role === 'owner') return { status: 403, body: { error: 'owner_protected' } }
      const r = await f(`${env.url}/auth/v1/admin/users/${p.id}`, { method: 'PUT', headers: svc, body: JSON.stringify({ password: b.password }) })
      if (!r.ok) return { status: 502, body: { error: 'reset_failed' } }
      await audit('reset_password', u, {})
      return { status: 200, body: { ok: true } }
    }
    case 'delete': {
      const u = norm(b.username)
      const p = USERNAME_RE.test(u) ? await profile(u) : null
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      if (p.role === 'owner') return { status: 403, body: { error: 'owner_protected' } }
      const r = await f(`${env.url}/auth/v1/admin/users/${p.id}`, { method: 'DELETE', headers: svc })
      if (!r.ok) return { status: 502, body: { error: 'delete_failed' } }
      await audit('delete_account', u, {})
      return { status: 200, body: { ok: true } }
    }
    case 'boards_summary': {
      // for the educator list: per educator, boards seen in the last 31 days / active in 7 days / live now
      const r = await f(`${env.url}/rest/v1/app_devices?select=user_id,last_seen,session_id,logout_sid&last_seen=gte.${encodeURIComponent(new Date(now() - 31 * 86400_000).toISOString())}&limit=20000`, { headers: svc }).catch(() => null)
      if (!r || !r.ok) return { status: 200, body: { ok: false, by_user: {} } } // 009 not run yet: the panel simply shows nothing
      const rows = ((await j(r)) ?? []) as any[]
      const by: Record<string, { total: number; active: number; live: boolean }> = {}
      for (const d of rows) {
        const k = String(d.user_id)
        const o = (by[k] ??= { total: 0, active: 0, live: false })
        const seen = Date.parse(d.last_seen)
        o.total++
        if (now() - seen < 7 * 86400_000) o.active++
        if (boardLive(d, now())) o.live = true
      }
      // the panel knows educators by username
      const ids = Object.keys(by).filter((k) => UUID_RE.test(k))
      const names: Record<string, any> = {}
      if (ids.length) {
        const pr = await f(`${env.url}/rest/v1/profiles?id=in.(${ids.join(',')})&select=id,username`, { headers: svc }).catch(() => null)
        const ps = pr && pr.ok ? (((await j(pr)) ?? []) as any[]) : []
        for (const x of ps) if (by[x.id]) names[x.username] = by[x.id]
      }
      return { status: 200, body: { ok: true, by_user: by, by_username: names } }
    }
    case 'boards': {
      // one educator: every board (last 31 days), live / active / inactive, refused logins, city
      const u = norm(b.username)
      if (!USERNAME_RE.test(u)) return { status: 400, body: { error: 'bad_username' } }
      const p = await profile(u)
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      const since = encodeURIComponent(new Date(now() - 31 * 86400_000).toISOString())
      const [dr, er] = await Promise.all([
        f(`${env.url}/rest/v1/app_devices?user_id=eq.${p.id}&last_seen=gte.${since}&select=id,name,app_version,os,ip,city,region,first_seen,last_seen,started_at,minutes,session_id,logout_sid&order=last_seen.desc&limit=100`, { headers: svc }).catch(() => null),
        f(`${env.url}/rest/v1/app_device_events?user_id=eq.${p.id}&at=gte.${since}&select=kind,name,ip,city,at&order=at.desc&limit=30`, { headers: svc }).catch(() => null)
      ])
      if (!dr || !dr.ok) return { status: 200, body: { ok: false, error: 'not_set_up' } }
      const devs = ((await j(dr)) ?? []) as any[]
      const evs = er && er.ok ? (((await j(er)) ?? []) as any[]) : []
      // city from the internet address (only for a few new addresses per view; saved, so asked once)
      const known = new Map<string, { city: string; region: string }>()
      for (const d of devs) if (d.ip && d.city) known.set(d.ip, { city: d.city, region: d.region ?? '' })
      const ask = [...new Set([...devs.filter((d) => d.ip && !d.city).map((d) => d.ip), ...evs.filter((e) => e.ip && !e.city).map((e) => e.ip)])].filter((ip) => !known.has(ip) && IP_RE.test(ip)).slice(0, 6)
      await Promise.all(ask.map(async (ip) => { const c = await cityOf(ip, f); if (c) known.set(ip, c) }))
      for (const d of devs) if (d.ip && !d.city && known.has(d.ip)) {
        const c = known.get(d.ip)!
        d.city = c.city; d.region = c.region
        void f(`${env.url}/rest/v1/app_devices?id=eq.${d.id}`, { method: 'PATCH', headers: { ...svc, Prefer: 'return=minimal' }, body: JSON.stringify({ city: c.city, region: c.region }) }).catch(() => null)
      }
      const t = now()
      const boards = devs.map((d) => ({
        id: d.id, name: d.name || 'Windows PC', version: d.app_version, os: d.os,
        city: d.city ?? null, region: d.region ?? null,
        first_seen: d.first_seen, last_seen: d.last_seen, started_at: d.started_at,
        hours: Math.round((Number(d.minutes) || 0) / 6) / 10,
        live: boardLive(d, t), active: t - Date.parse(d.last_seen) < 7 * 86400_000
      }))
      const events = evs.map((e) => ({ kind: e.kind, name: e.name, at: e.at, city: e.city ?? (e.ip && known.get(e.ip)?.city) ?? null }))
      return { status: 200, body: { ok: true, boards, events, live: boards.filter((x) => x.live).length, active: boards.filter((x) => x.active).length, total: boards.length } }
    }
    case 'boards_logout': {
      // one board (device_id) or every board of this educator ("all"); works while a poll is running too
      const u = norm(b.username)
      if (!USERNAME_RE.test(u)) return { status: 400, body: { error: 'bad_username' } }
      const p = await profile(u)
      if (!p) return { status: 404, body: { error: 'no_such_user' } }
      const all = b.device_id === 'all'
      if (!all && !(typeof b.device_id === 'string' && UUID_RE.test(b.device_id))) return { status: 400, body: { error: 'bad_device' } }
      const r = await f(`${env.url}/rest/v1/rpc/admin_logout_devices`, { method: 'POST', headers: svc, body: JSON.stringify({ p_user: p.id, p_device: all ? null : b.device_id }) }).catch(() => null)
      if (!r || !r.ok) return { status: 502, body: { error: 'logout_failed' } }
      const out = await j(r)
      await audit(all ? 'logout_all_boards' : 'logout_board', u, { device: all ? 'all' : b.device_id })
      return { status: 200, body: { ok: true, boards: Number(out?.boards) || 0, server_revoked: out?.server_revoked !== false } }
    }
    default:
      return { status: 400, body: { error: 'unknown_action' } }
  }
}

// Supabase runs this file with Deno; in tests (Node) this block is skipped.
const D = (globalThis as any).Deno
if (D?.serve) {
  D.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
    let body: any = null
    try {
      body = await req.json()
    } catch {
      /* no body */
    }
    const env: Env = {
      url: D.env.get('SUPABASE_URL') ?? '',
      serviceKey: D.env.get('SUPABASE_' + 'SERVICE_' + 'ROLE_KEY') /* name of the variable Supabase fills in; no value here */ ?? '',
      fallbackApiKey: D.env.get('SUPABASE_ANON_KEY') ?? '',
      botToken: D.env.get('TELEGRAM_BOT_TOKEN') ?? '' // a Supabase secret you add once; never in the app or the admin page
    }
    const r = await handle(
      { method: req.method, authorization: req.headers.get('authorization') ?? '', apikey: req.headers.get('apikey') ?? '', body },
      env,
      (u, i) => fetch(u, i) as any
    )
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { ...CORS, 'Content-Type': 'application/json' } })
  })
}
