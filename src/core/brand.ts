// White-label brand: a display name + a small PNG logo, looked up by username BEFORE sign-in.
// Everything that comes from the server is re-checked here, so a bad value can never reach the screen.

export type Brand = { name: string; logo: string | null } // no logo = the neutral PollVerse icon is used
type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

const USER_RE = /^[a-z0-9_]{3,24}$/
const LOGO_MAX = 260_000

/** Plain text only, 1..30 characters. */
export function cleanName(v: unknown): string | null {
  const t = String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length >= 1 && t.length <= 30 ? t : null
}

/** A genuine PNG data URL of sane size (checked by its signature, not by trust). */
export function cleanLogo(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > LOGO_MAX) return null
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v)
  if (!m) return null
  const head = Buffer.from(m[1].slice(0, 44), 'base64')
  if (head.length < 24 || head[0] !== 0x89 || head.subarray(1, 4).toString() !== 'PNG') return null
  const w = head.readUInt32BE(16)
  const h = head.readUInt32BE(20)
  return w >= 16 && h >= 16 && w <= 512 && h <= 512 ? v : null
}

export function cleanBrand(o: any): Brand | null {
  const name = cleanName(o?.name)
  const logo = o?.logo == null || o.logo === '' ? null : cleanLogo(o.logo)
  if (o?.logo != null && o.logo !== '' && !logo) return name ? { name, logo: null } : null // bad logo: keep the name, use the neutral icon
  return name ? { name, logo } : null
}

/** 'none' = this username has no brand; 'error' = could not find out (keep what is shown). */
export async function lookupBrand(url: string, key: string, username: string, f: FetchLike): Promise<Brand | 'none' | 'error'> {
  const u = String(username ?? '').trim().toLowerCase()
  if (!USER_RE.test(u)) return 'none'
  try {
    const r = await f(url + '/rest/v1/rpc/brand_for_username', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_username: u })
    })
    if (!r.ok) return 'error'
    const rows = await r.json()
    const row = Array.isArray(rows) ? rows[0] : rows
    return cleanBrand(row) ?? 'none'
  } catch {
    return 'error'
  }
}

/** Small throttle: at most `max` lookups per `perMs`, and the same name is remembered for `ttl`. */
export function brandLookupGate(max = 6, perMs = 10_000, ttl = 5 * 60_000, now: () => number = Date.now) {
  const hits: number[] = []
  const memo = new Map<string, { at: number; v: Brand | 'none' }>()
  return {
    cached(u: string) {
      const m = memo.get(u)
      return m && now() - m.at < ttl ? m.v : undefined
    },
    remember(u: string, v: Brand | 'none') {
      if (memo.size > 50) memo.clear()
      memo.set(u, { at: now(), v })
    },
    allow() {
      const t = now()
      while (hits.length && t - hits[0] > perMs) hits.shift()
      if (hits.length >= max) return false
      hits.push(t)
      return true
    }
  }
}

/** true when `have` is older than `min` (both like 1.20.0). A garbage value never blocks anyone. */
export function olderThan(have: string, min: unknown): boolean {
  const p = (s: string) => s.split('.').map((x) => parseInt(x, 10))
  if (typeof min !== 'string' || !/^\d+\.\d+\.\d+$/.test(min) || !/^\d+\.\d+\.\d+/.test(have)) return false
  const a = p(have), b = p(min)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return false
}
