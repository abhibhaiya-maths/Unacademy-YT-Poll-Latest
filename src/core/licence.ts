import type { Access } from './cloudAuth.ts'

/** What Licence needs from the login service (CloudAuth fits this). */
export type Cloud = {
  current(): Access | null
  login(u: string, p: string): Promise<{ r: string; wait: number; access?: Access }>
  refreshAccess(): Promise<Access | 'offline' | 'signedout'>
  logout(): void
  release?(): Promise<void>
}
export type Clock = { mono(): number; wall(): number }

export const GRACE_MS = 24 * 3600_000 // how long the app may keep working with no internet
export const WARN_DAYS = 7 // show "ends in N days" from this many days before expiry
const DAY = 86400_000

/**
 * Decides, moment by moment, whether the teacher may use the app.
 * The truth comes from the server (get_my_access). Between checks, time is estimated from the
 * last server time plus elapsed time (the LARGER of the monotonic and wall clocks), so setting
 * the computer clock back cannot extend access.
 */
export class Licence {
  private cloud: Cloud
  private clock: Clock
  private lastMono = 0
  private lastWall = 0
  private serverMs = 0
  private offline = false
  private ended = false

  constructor(cloud: Cloud, clock: Clock) {
    this.cloud = cloud
    this.clock = clock
  }

  private stamp(a: Access) {
    this.lastMono = this.clock.mono()
    this.lastWall = this.clock.wall()
    const t = a.serverTime ? Date.parse(a.serverTime) : NaN
    this.serverMs = Number.isFinite(t) ? t : this.clock.wall()
    this.offline = false
    this.ended = false
  }
  private elapsed() {
    return Math.max(0, this.clock.mono() - this.lastMono, this.clock.wall() - this.lastWall)
  }
  private serverNow() {
    return this.serverMs + this.elapsed()
  }

  async login(u: string, p: string) {
    const r = await this.cloud.login(u, p)
    if (r.r === 'ok' && r.access) this.stamp(r.access)
    return r
  }

  /** Ask the server again (call this on a timer). */
  async tick() {
    const r = await this.cloud.refreshAccess()
    if (r === 'offline') this.offline = true
    else if (r === 'signedout') this.ended = true
    else this.stamp(r)
  }

  /** Free this account for other devices (call before quitting / signing out). */
  async release() {
    await this.cloud.release?.()
  }

  logout() {
    this.cloud.logout()
    this.ended = false
    this.offline = false
  }

  allowed(): boolean {
    const a = this.cloud.current()
    if (!a || a.status !== 'active') return false
    if (this.offline && this.elapsed() > GRACE_MS) return false
    if (a.expiresAt) {
      const e = Date.parse(a.expiresAt)
      if (Number.isFinite(e) && this.serverNow() >= e) return false
    }
    return true
  }

  /** Why the app is locked right now, for the sign-in screen ('' when not locked or never signed in). */
  lockReason(): string {
    const a = this.cloud.current()
    if (this.allowed()) return ''
    if (!a) return this.ended ? 'ended' : ''
    if (a.status !== 'active') return a.status
    if (this.offline && this.elapsed() > GRACE_MS) return 'offline'
    return 'expired'
  }

  info() {
    const a = this.cloud.current()
    let daysLeft: number | null = null
    if (a?.expiresAt) {
      const e = Date.parse(a.expiresAt)
      if (Number.isFinite(e)) daysLeft = Math.max(0, Math.ceil((e - this.serverNow()) / DAY))
    }
    return {
      user: a?.displayName ?? '',
      daysLeft: daysLeft !== null && daysLeft <= WARN_DAYS ? daysLeft : null,
      offlineHoursLeft: this.offline && this.allowed() ? Math.max(1, Math.ceil((GRACE_MS - this.elapsed()) / 3600_000)) : null
    }
  }
}
