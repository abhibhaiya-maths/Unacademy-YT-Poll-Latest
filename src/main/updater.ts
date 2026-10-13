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
    if (cur.state === 'downloading' || cur.state === 'ready' || cur.state === 'checking') return
    manual = byTeacher
    if (byTeacher) set({ state: 'checking' })
    autoUpdater.checkForUpdates().catch(() => {
      if (manual && cur.state === 'checking') flash({ state: 'failed' })
    })
  }
  if (!app.isPackaged) return { info: () => cur, install: () => false, check }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = null

  autoUpdater.on('update-available', (i) => set({ state: 'downloading', version: i?.version, pct: 0 }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', version: cur.version, pct: Math.round(p?.percent ?? 0) }))
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', version: i?.version }))
  autoUpdater.on('update-not-available', () => {
    if (manual) flash({ state: 'uptodate' })
    else if (cur.state !== 'ready') set({ state: 'none' })
  })
  autoUpdater.on('error', () => {
    if (cur.state === 'ready') return
    if (manual && cur.state === 'checking') flash({ state: 'failed' }) // offline / repo unreachable
    else set({ state: 'none' }) // quiet background checks never bother the teacher
  })

  setTimeout(() => check(false), FIRST_CHECK_MS)
  setInterval(() => check(false), EVERY_MS)

  return {
    info: () => cur,
    check,
    install: () => {
      if (cur.state !== 'ready') return false
      autoUpdater.quitAndInstall(true, true) // silent install, then start the app again
      return true
    }
  }
}
