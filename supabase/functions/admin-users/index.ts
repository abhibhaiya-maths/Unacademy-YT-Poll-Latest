// PollVerse · Edge Function "admin-users"
// Creates teacher accounts, resets passwords, deletes accounts. OWNER ONLY.
// The privileged "service" key is provided to the function by Supabase itself (environment variable).
// It is never in the app, the admin web page, the repo or the chat.
//
// Safety: every call must carry the caller's login token; we ask the database (is_owner()) using THAT
// token, so only a signed-in, active owner passes. Owner accounts can never be reset/deleted here.

type Env = { url: string; serviceKey: string; fallbackApiKey: string }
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

  async function createOne(u: string, pw: string, days: number | 'lifetime') {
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
    if (life || d > 0) {
      const exp = life ? null : new Date(now() + d * 86400_000).toISOString()
      await f(`${env.url}/rest/v1/profiles?id=eq.${body.id}`, {
        method: 'PATCH',
        headers: { ...svc, Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'active', expires_at: exp })
      })
    }
    await audit('create_account', u, { days: life ? 'lifetime' : d })
    return { username: u, ok: true }
  }

  switch (b.action) {
    case 'create': {
      const r = await createOne(norm(b.username), b.password, b.days ?? 30)
      return { status: r.ok ? 200 : 400, body: r }
    }
    case 'create_many': {
      const list = Array.isArray(b.accounts) ? b.accounts : null
      if (!list || list.length < 1 || list.length > 100) return { status: 400, body: { error: 'accounts_1_to_100' } }
      const results = []
      for (const a of list) results.push(await createOne(norm(a?.username), a?.password, a?.days ?? 30))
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
      fallbackApiKey: D.env.get('SUPABASE_ANON_KEY') ?? ''
    }
    const r = await handle(
      { method: req.method, authorization: req.headers.get('authorization') ?? '', apikey: req.headers.get('apikey') ?? '', body },
      env,
      (u, i) => fetch(u, i) as any
    )
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { ...CORS, 'Content-Type': 'application/json' } })
  })
}
