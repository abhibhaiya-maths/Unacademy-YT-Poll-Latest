/**
 * Hall of Fame storage + sync, per teacher account.
 *
 * - The CURRENT class is summed up after every revealed poll (and every 30 s for chat-only students).
 * - Every class summary is first saved on THIS computer ("pending"), then uploaded to the teacher's account.
 *   No internet? It stays pending and is uploaded later. Nothing is ever lost because of a bad connection.
 * - The teacher's classes from ALL computers are downloaded on login / refresh, and kept on this computer too,
 *   so the Hall of Fame still shows when the internet is down.
 * Everything external (files, network, clock) is injected, so this is unit-tested without Electron.
 */
import { aggFromPolls, mergeAgg, emptyAgg, classKey, cleanRecord, mergeRecords, prune, buildBoard, type ClassAgg, type ClassRecord, type PollLike, type Board, KEEP_DAYS } from './hof.ts'

import { DEFAULT_COHORTS, LEGACY, cohortOf, cohortLabel, scopedKey, validCohort, customCohort, type Cohort } from './cohorts.ts'

export type RpcResult = { ok: boolean; status: number; body: any } | 'offline' | 'signedout'
export type HofIo = {
  load(file: string): any
  save(file: string, data: any): void
  rpc(name: string, body: any): Promise<RpcResult>
  now(): number
}
export type HofView = { activeGroup: string | null; lastGroup: string | null; groups: Cohort[]; legacyBoards: { 15: Board; 30: Board }; boards: { 15: Board; 30: Board }; syncing: boolean; offline: boolean; pending: number; syncedAt: number | null }

const MAX_CHATTERS = 5000

export class HofSync {
  private io: HofIo
  private user = ''
  private group: string | null = null
  private custom: string[] = []
  private hidden: string[] = [] // classes the teacher removed from the picker (their saved results are kept)
  private last: string | null = null // the class chosen last time, offered as "Continue" after the next sign-in
  get activeGroup() { return this.group }
  get lastGroup() { return this.last && this.hasGroup(this.last) && !this.hidden.includes(this.last) ? this.last : null }
  private allGroups(): string[] {
    const ids = new Set([...DEFAULT_COHORTS.map(g => g.id), ...this.custom, ...this.server.map(r => cohortOf(r.key)), ...Object.values(this.pending).map(r => cohortOf(r.key))])
    return [...ids].filter(validCohort)
  }
  get groups(): Cohort[] {
    return this.allGroups().filter(id => !this.hidden.includes(id) || id === this.group).map(id => ({ id, label: cohortLabel(id) }))
  }
  /** Ranks in the previous class of the active class/batch (for ▲/▼ on the daily card). null = no earlier class. */
  previousRanks(): Map<string, number> | null {
    if (!this.group) return null
    const curKey = this.cur?.key
    const byKey = new Map<string, ClassRecord>()
    for (const r of [...this.server, ...Object.values(this.pending)]) {
      if (cohortOf(r.key) !== this.group || r.key === curKey || !(r.polls > 0)) continue
      const old = byKey.get(r.key)
      if (!old || r.heldAt > old.heldAt) byKey.set(r.key, r)
    }
    let last: ClassRecord | null = null
    for (const r of byKey.values()) if (!last || r.heldAt > last.heldAt) last = r
    if (!last) return null
    const rows = Object.entries(last.st).filter(([, a]) => a[1] > 0).sort((x, y) => y[1][1] - x[1][1] || x[1][3] - y[1][3])
    return new Map(rows.map(([k], i) => [k, i + 1]))
  }
  hasGroup(id: unknown): id is string { return validCohort(id) && this.allGroups().includes(id) }
  addGroup(label: unknown): string | null {
    if (!this.user) return null
    const g = customCohort(label)
    if (!g) return null
    if (!this.hasGroup(g.id)) this.custom.push(g.id)
    this.hidden = this.hidden.filter(h => h !== g.id)
    this.changed()
    return g.id
  }
  /** Remove a class/batch from the picker. Its Hall of Fame data stays; adding the same name again brings it back. */
  hideGroup(id: unknown): boolean {
    if (!this.user || !this.hasGroup(id) || id === this.group) return false
    if (!this.hidden.includes(id)) this.hidden.push(id)
    this.custom = this.custom.filter(c => c !== id)
    if (this.last === id) this.last = null
    this.changed()
    return true
  }
  selectGroup(id: string | null, polls: PollLike[] = []): boolean {
    if (!this.user || (id !== null && !this.hasGroup(id))) return false
    if (id === this.group) return true
    this.endClass(polls)
    this.group = id
    if (id) { this.last = id; this.hidden = this.hidden.filter(h => h !== id) }
    this.changed()
    return true
  }
  private server: ClassRecord[] = []
  private pending: Record<string, ClassRecord> = {}
  private cur: { key: string; heldAt: number; base: ClassAgg } | null = null
  private chatters = new Map<string, string>()
  private chatDirty = false
  private syncing = false
  private pulling = false
  private offline = false
  private syncedAt: number | null = null
  private version = 0
  private cache: { v: number; minute: number; view: HofView['boards']; legacy: HofView['legacyBoards'] } | null = null

  constructor(io: HofIo) {
    this.io = io
  }

  private file() {
    return `hof-${this.user}.json`
  }
  private persist() {
    if (!this.user) return
    try {
      this.io.save(this.file(), { v: 2, custom: this.custom, hidden: this.hidden, last: this.last, server: this.server, pending: this.pending, cur: this.cur, syncedAt: this.syncedAt })
    } catch {
      /* disk full / read-only: the data is still in memory and will upload */
    }
  }
  private changed() {
    this.version++
    this.persist()
  }

  /** Switch to a teacher account ('' = signed out). Loads what this computer remembers for them. */
  setUser(username: string) {
    if (username === this.user) return
    this.user = /^[a-z0-9_]{3,24}$/.test(username) ? username : ''
    this.group = null
    this.custom = []
    this.hidden = []
    this.last = null
    this.chatDirty = false
    this.server = []
    this.pending = {}
    this.cur = null
    this.chatters.clear()
    this.syncedAt = null
    this.offline = false
    if (this.user) {
      let d: any = null
      try {
        d = this.io.load(this.file())
      } catch {
        d = null
      }
      const now = this.io.now()
      this.custom = Array.isArray(d?.custom) ? [...new Set<string>(d.custom.filter(validCohort))] : []
      this.hidden = Array.isArray(d?.hidden) ? [...new Set<string>(d.hidden.filter(validCohort))] : []
      this.last = validCohort(d?.last) ? d.last : null
      this.server = prune((Array.isArray(d?.server) ? d.server : []).map(cleanRecord).filter(Boolean) as ClassRecord[], now)
      for (const r of Object.values(d?.pending ?? {})) {
        const c = cleanRecord(r)
        if (c && c.heldAt >= now - KEEP_DAYS * 86_400_000) this.pending[c.key] = c
      }
      this.syncedAt = typeof d?.syncedAt === 'number' ? d.syncedAt : null
    }
    this.version++
  }

  /** A live link was connected: this (video, day) is the class from now on. Re-opening the same class continues it. */
  startClass(videoId: string, sessionPolls: PollLike[] = []) {
    if (!this.user || !this.group || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return
    const key = scopedKey(this.group, classKey(videoId, this.io.now()))
    if (this.cur?.key === key) return
    if (this.cur) this.update(sessionPolls) // close the previous class with everything it had
    const known = mergeRecords(this.server.filter(r => r.key === key), this.pending[key] ? [this.pending[key]] : [])[0]
    this.cur = { key, heldAt: known?.heldAt ?? this.io.now(), base: known ? { polls: known.polls, st: known.st } : emptyAgg() }
    this.chatters.clear()
    this.chatDirty = false
    this.persist()
  }

  /** True when connecting this video now would start a DIFFERENT class than the current one (other video, or a new day). */
  isNewClass(videoId: string) {
    return !!this.cur && !!this.group && !!videoId && this.cur.key !== scopedKey(this.group, classKey(videoId, this.io.now()))
  }

  /** The poll scores of this run are about to be cleared: keep them in the class total first. */
  freeze(sessionPolls: PollLike[]) {
    if (!this.cur) return
    this.update(sessionPolls)
    this.cur.base = mergeAgg(this.cur.base, aggFromPolls(sessionPolls, this.chatters))
    this.chatters.clear()
    this.chatDirty = false
    this.persist()
  }

  /** Signed out / class ended. */
  endClass(sessionPolls: PollLike[]) {
    if (!this.cur) return
    this.update(sessionPolls)
    this.cur = null
    this.chatters.clear()
    this.chatDirty = false
    this.persist()
  }

  /** Someone wrote in the live chat of the current class (counts as being present once the class has a poll). */
  chat(channelId: string, name: string) {
    if (!this.cur || !channelId || this.chatters.has(channelId) || this.chatters.size >= MAX_CHATTERS) return
    this.chatters.set(channelId, name)
    this.chatDirty = true
  }
  get chatPending() {
    return this.chatDirty
  }

  /** Re-sum the current class (call after every revealed poll). Returns true when something new must be uploaded. */
  update(sessionPolls: PollLike[]): boolean {
    if (!this.cur || !this.user) return false
    this.chatDirty = false
    const total = mergeAgg(this.cur.base, aggFromPolls(sessionPolls, this.chatters))
    if (total.polls === 0) return false // no poll yet = not a class (yet)
    this.pending[this.cur.key] = { key: this.cur.key, heldAt: this.cur.heldAt, polls: total.polls, st: total.st }
    this.changed()
    return true
  }

  get pendingCount() {
    return Object.keys(this.pending).length
  }

  /** Upload every unsent class. Stops at the first network failure (tries again later). */
  async flush(): Promise<void> {
    if (!this.user || this.syncing) return
    const user = this.user
    this.syncing = true
    try {
      for (const r of Object.values(this.pending)) {
        const res = await this.io.rpc('hof_save', { p_class_key: r.key, p_held_at: new Date(r.heldAt).toISOString(), p_polls: r.polls, p_students: r.st })
        if (user !== this.user) return
        if (res === 'offline' || res === 'signedout') {
          this.offline = res === 'offline'
          break
        }
        this.offline = false
        // saved, or refused for good (e.g. older than 60 days): either way stop retrying this copy,
        // unless the class changed again while uploading
        if (res.ok || [400, 409, 413, 422].includes(res.status)) { // 401/403 (signed out, paused), 404 (SQL 005 not run yet), 5xx: keep it, retry later
          if (this.pending[r.key] === r) delete this.pending[r.key]
          if (res.ok) this.server = mergeRecords(this.server.filter((x) => x.key !== r.key), [r])
          this.changed()
        } else break
      }
    } finally {
      this.syncing = false
    }
  }

  /** Download this teacher's classes (all computers) of the last 60 days. */
  async pull(): Promise<boolean> {
    if (!this.user) return false
    const user = this.user
    this.pulling = true
    this.version++
    let res: RpcResult
    try {
      res = await this.io.rpc('hof_list', { p_days: KEEP_DAYS })
    } finally {
      this.pulling = false
    }
    if (user !== this.user) return false
    if (res === 'offline' || res === 'signedout' || !res.ok || !Array.isArray(res.body)) {
      if (res === 'offline') this.offline = true
      this.version++
      return false
    }
    this.offline = false
    this.server = prune(mergeRecords(this.server, res.body.map((x: any) => cleanRecord({ key: x.class_key, heldAt: Date.parse(x.held_at), polls: x.polls, st: x.students })).filter(Boolean) as ClassRecord[]), this.io.now())
    this.syncedAt = this.io.now()
    this.changed()
    return true
  }

  /** Both Hall of Fame boards (recomputed only when data changed or once a minute, for the rolling window). */
  view(): HofView {
    const now = this.io.now()
    const minute = Math.floor(now / 60_000)
    if (!this.cache || this.cache.v !== this.version || this.cache.minute !== minute) {
      const all = prune(mergeRecords(this.server, Object.values(this.pending)), now)
      const selected = this.group ? all.filter(r => cohortOf(r.key) === this.group) : []
      const old = all.filter(r => cohortOf(r.key) === LEGACY)
      this.cache = { v: this.version, minute, view: { 15: buildBoard(selected, 15, now), 30: buildBoard(selected, 30, now) }, legacy: { 15: buildBoard(old, 15, now), 30: buildBoard(old, 30, now) } }
    }
    return { activeGroup: this.group, lastGroup: this.lastGroup, groups: this.groups, legacyBoards: this.cache.legacy, boards: this.cache.view, syncing: this.syncing || this.pulling, offline: this.offline, pending: this.pendingCount, syncedAt: this.syncedAt }
  }
}
