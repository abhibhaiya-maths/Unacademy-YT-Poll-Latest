import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

export type UpdateInfo = { state: 'none' | 'checking' | 'uptodate' | 'failed' | 'dev' | 'downloading' | 'ready'; version?: string; pct?: number }

const FIRST_CHECK_MS = 20_000
const EVERY_MS = 30 * 60_000

/**
 * Self-update from the public releases repo (see package.json -> build.publish).
 * Reads only public release files; no token or secret exists in the app.
 * A new version downloads quietly in the background. It is installed when the teacher taps
 * "Restart & Update" (never in the middle of a poll) or, at the latest, the next time the app is closed.
 */
export function initUpdater(onChange: (u: UpdateInfo) => void) {
  let cur: UpdateInfo = { state: 'none' }
  let manual = false // true while a check that the teacher asked for is running (only those show a result)
  let readyVersion: string | undefined // a downloaded update that is waiting; a newer one may replace it
  let reset: ReturnType<typeof setTimeout> | null = null
  const set = (u: UpdateInfo) => {
    cur = u
    onChange(u)
  }
  const flash = (u: UpdateInfo) => {
    // a short result message ("up to date" / "could not check") that clears itself
    set(u)
    if (reset) clearTimeout(reset)
    reset = setTimeout(() => (cur.state === u.state ? set({ state: 'none' }) : undefined), 6000)
  }
  const check = (byTeacher: boolean) => {
    if (!app.isPackaged) {
      if (byTeacher) flash({ state: 'dev' }) // dev runs never self-update
      return
    }
    // a waiting update never stops the search for a newer one: the teacher always gets the latest
    if (cur.state === 'downloading' || cur.state === 'checking') return
    if (cur.state === 'ready' && byTeacher) return
    manual = byTeacher
    if (byTeacher) set({ state: 'checking' })
    autoUpdater.checkForUpdates().catch(() => {
      if (manual && cur.state === 'checking') flash({ state: 'failed' })
    })
  }
  if (!app.isPackaged) return { info: () => cur, install: async () => false, check }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = null

  autoUpdater.on('update-available', (i) => set({ state: 'downloading', version: i?.version, pct: 0 }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', version: cur.version, pct: Math.round(p?.percent ?? 0) }))
  autoUpdater.on('update-downloaded', (i) => { readyVersion = i?.version; set({ state: 'ready', version: i?.version }) })
  autoUpdater.on('update-not-available', () => {
    if (readyVersion) return set({ state: 'ready', version: readyVersion })
    if (manual) flash({ state: 'uptodate' })
    else if (cur.state !== 'ready') set({ state: 'none' })
  })
  autoUpdater.on('error', () => {
    if (readyVersion) return set({ state: 'ready', version: readyVersion }) // the waiting update is still fine
    if (manual && cur.state === 'checking') flash({ state: 'failed' }) // offline / repo unreachable
    else set({ state: 'none' }) // quiet background checks never bother the teacher
  })

  setTimeout(() => check(false), FIRST_CHECK_MS)
  setInterval(() => check(false), EVERY_MS)

  return {
    info: () => cur,
    check,
    /** Restart & Update: one last quick look for an even newer version first (max 8 s). */
    install: async () => {
      if (cur.state !== 'ready') return false
      const waiting = readyVersion
      try {
        const r: any = await Promise.race([autoUpdater.checkForUpdates(), new Promise((res) => setTimeout(() => res(null), 8000))])
        const newer = r?.updateInfo?.version
        if (newer && waiting && newer !== waiting && (cur.state as string) === 'downloading') return false // a newer one is downloading now; the bar comes back when it is ready
      } catch { /* offline: install what is already here */ }
      if ((cur.state as string) !== 'ready') return false
      autoUpdater.quitAndInstall(true, true) // silent install, then start the app again
      return true
    }
  }
}
