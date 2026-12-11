/**
 * Username + password login against Supabase Auth (GoTrue REST), plus the server-side licence check.
 * Plain fetch only (no extra library). Everything external is injected so it can be unit-tested.
 * Nothing secret lives here: the key is the PUBLISHABLE key, which is safe to ship.
 */
export type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

export type Access = {
  username: string
  displayName: string
  role: 'teacher' | 'owner'
  status: 'active' | 'suspended' | 'expired' | 'pending' | 'in_use' | 'none'
  expiresAt: string | null
  serverTime: string | null
}

export type TokenStore = { load(): string | null; save(refreshToken: string | null): void }

export type LoginResult = { r: 'ok' | 'bad' | 'badname' | 'wait' | 'offline' | 'error'; wait: number; access?: Access }
export type ChangeResult = { r: 'ok' | 'bad' | 'badname' | 'short' | 'wait' | 'offline' | 'error'; wait: number }

export const USERNAME_RE = /^[a-z0-9_]{3,24}$/
export const EMAIL_DOMAIN = 'pollverse.example'
export const MIN_PASSWORD = 6
export const MAX_FAILS = 5
export const LOCKOUT_MS = 30_000
const TIMEOUT_MS = 12_000

/** Passwords are used without spaces/tabs at either end (they sneak in when a password is copy-pasted). */
export const cleanPw = (p: string) => String(p ?? '').trim()
export const normUsername = (u: string) => String(u ?? '').trim().toLowerCase()
export const emailFor = (u: string) => `${u}@${EMAIL_DOMAIN}`

type Cfg = { url: string; key: string; fetch: FetchLike; store: TokenStore; now?: () => number }
class NetErr extends Error {}
class DeniedErr extends Error {}

export class CloudAuth {
  private cfg: Cfg
  private access: Access | null = null
  private accessToken = ''
  private accessExp = 0
  private refreshToken = ''
  private fails = 0
  private lockedUntil = 0

  constructor(cfg: Cfg) {
    this.cfg = cfg
  }

  private now() {
    return (this.cfg.now ?? Date.now)()
  }
  waitSecs() {
    return Math.max(0, Math.ceil((this.lockedUntil - this.now()) / 1000))
  }
  current(): Access | null {
    return this.access
  }
  /** True only while the server said "active". */
  isActive() {
    return this.access?.status === 'active'
  }

  private async call(path: string, init: { method?: string; body?: any; bearer?: string; ms?: number }) {
    const headers: Record<string, string> = { apikey: this.cfg.key, 'Content-Type': 'application/json' }
    if (init.bearer) headers.Authorization = 'Bearer ' + init.bearer
    try {
      const res = await this.cfg.fetch(this.cfg.url + path, {
        method: init.method ?? 'POST',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: typeof AbortSignal !== 'undefined' && (AbortSignal as any).timeout ? (AbortSignal as any).timeout(init.ms ?? TIMEOUT_MS) : undefined
      })
      let body: any = null
      try {
        body = await res.json()
      } catch {
        /* empty body */
      }
      return { ok: res.ok, status: res.status, body }
    } catch {
      throw new NetErr('network')
    }
  }

  private takeSession(b: any) {
    this.accessToken = String(b?.access_token ?? '')
    this.refreshToken = String(b?.refresh_token ?? '')
    const secs = Number(b?.expires_in) || 3600
    this.accessExp = this.now() + secs * 1000
    if (this.refreshToken) this.cfg.store.save(this.refreshToken)
  }

  private async fetchAccess(): Promise<Access> {
    const r = await this.call('/rest/v1/rpc/get_my_access', { bearer: this.accessToken, body: {} })
    if (r.status === 401 || r.status === 403) throw new DeniedErr('denied')
    if (!r.ok || !r.body) throw new Error('access ' + r.status)
    const b = r.body
    const st = ['active', 'suspended', 'expired', 'pending', 'in_use'].includes(b.status) ? b.status : 'none'
    const a: Access = {
      username: String(b.username ?? ''),
      displayName: String(b.display_name ?? b.username ?? ''),
      role: b.role === 'owner' ? 'owner' : 'teacher',
      status: st,
      expiresAt: b.expires_at ?? null,
      serverTime: b.server_time ?? null
    }
    this.access = a
    return a
  }

  async login(usernameIn: string, passwordIn: string): Promise<LoginResult> {
    const password = cleanPw(passwordIn)
    const wait = this.waitSecs()
    if (wait > 0) return { r: 'wait', wait }
    const u = normUsername(usernameIn)
    if (!USERNAME_RE.test(u) || !password) return { r: 'badname', wait: 0 }
    try {
      const r = await this.call('/auth/v1/token?grant_type=password', { body: { email: emailFor(u), password } })
      if (r.status === 400 || r.status === 401 || r.status === 422) return this.failed()
      if (r.status === 429) return { r: 'wait', wait: 30 }
      if (!r.ok) return { r: 'error', wait: 0 }
      this.fails = 0
      this.takeSession(r.body)
      return { r: 'ok', wait: 0, access: await this.fetchAccess() }
    } catch (e) {
      return { r: e instanceof NetErr ? 'offline' : 'error', wait: 0 }
    }
  }

  private failed(): LoginResult {
    this.fails++
    if (this.fails >= MAX_FAILS) {
      this.fails = 0
      this.lockedUntil = this.now() + LOCKOUT_MS
    }
    return { r: 'bad', wait: this.waitSecs() }
  }

  /** On app start: use the remembered refresh token (no password typed). */
  async resume(): Promise<'ok' | 'none' | 'offline' | 'error'> {
    const t = this.cfg.store.load()
    if (!t) return 'none'
    try {
      const r = await this.call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: t } })
      if (r.status === 400 || r.status === 401) {
        this.cfg.store.save(null) // revoked / expired on the server: must log in again
        return 'none'
      }
      if (!r.ok) return 'error'
      this.takeSession(r.body)
      await this.fetchAccess()
      return 'ok'
    } catch (e) {
      return e instanceof NetErr ? 'offline' : 'error'
    }
  }

  /** Re-ask the server for the current licence status (Phase 3 calls this on a timer). */
  async refreshAccess(): Promise<Access | 'offline' | 'signedout'> {
    if (!this.refreshToken) return 'signedout'
    try {
      if (this.now() > this.accessExp - 60_000) {
        const r = await this.call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: this.refreshToken } })
        if (r.status === 400 || r.status === 401) {
          this.logout()
          return 'signedout'
        }
        if (!r.ok) return 'offline'
        this.takeSession(r.body)
      }
      return await this.fetchAccess()
    } catch (e) {
      if (e instanceof DeniedErr) {
        this.logout() // the server no longer accepts this session
        return 'signedout'
      }
      return 'offline'
    }
  }

  /** Calls a database function as the signed-in teacher (renews the login token first when it is about to expire). */
  async rpc(name: string, body: any): Promise<{ ok: boolean; status: number; body: any } | 'offline' | 'signedout'> {
    if (!this.refreshToken || this.access?.status !== 'active') return 'signedout'
    try {
      if (this.now() > this.accessExp - 60_000) {
        const r = await this.call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: this.refreshToken } })
        if (r.status === 400 || r.status === 401) return 'signedout'
        if (!r.ok) return 'offline'
        this.takeSession(r.body)
      }
      return await this.call('/rest/v1/rpc/' + name, { bearer: this.accessToken, body })
    } catch {
      return 'offline'
    }
  }

  /** A valid login token for a server call that is not a database function (e.g. the Telegram sender). */
  async freshToken(): Promise<string | 'offline' | 'signedout'> {
    if (!this.refreshToken || this.access?.status !== 'active') return 'signedout'
    try {
      if (this.now() > this.accessExp - 60_000) {
        const r = await this.call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: this.refreshToken } })
        if (r.status === 400 || r.status === 401) return 'signedout'
        if (!r.ok) return 'offline'
        this.takeSession(r.body)
      }
      return this.accessToken || 'signedout'
    } catch {
      return 'offline'
    }
  }

  /** Teacher changes their own password: old one is checked by the server, new one needs 6+ characters. */
  async changePassword(usernameIn: string, currentIn: string, nextIn: string): Promise<ChangeResult> {
    const current = cleanPw(currentIn)
    const next = cleanPw(nextIn)
    if (next.length < MIN_PASSWORD) return { r: 'short', wait: 0 }
    const l = await this.login(usernameIn, current)
    if (l.r !== 'ok') return { r: l.r as ChangeResult['r'], wait: l.wait }
    try {
      const r = await this.call('/auth/v1/user', { method: 'PUT', bearer: this.accessToken, body: { password: next, current_password: current } })
      this.logout() // always make them sign in again with the new password
      if (r.status === 422 || r.status === 400) return { r: 'short', wait: 0 }
      return r.ok ? { r: 'ok', wait: 0 } : { r: 'error', wait: 0 }
    } catch (e) {
      this.logout()
      return { r: e instanceof NetErr ? 'offline' : 'error', wait: 0 }
    }
  }

  /** Tell the server this device is done, so the account can be opened elsewhere at once (best effort). */
  async release(): Promise<void> {
    if (!this.accessToken || this.access?.status !== 'active') return
    try {
      await this.call('/rest/v1/rpc/release_session', { bearer: this.accessToken, body: {}, ms: 1500 })
    } catch {
      /* the claim simply expires after 5 minutes */
    }
  }

  logout() {
    this.access = null
    this.accessToken = ''
    this.refreshToken = ''
    this.accessExp = 0
    this.cfg.store.save(null)
  }
}
