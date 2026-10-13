import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

export type UpdateInfo = { state: 'none' | 'downloading' | 'ready'; version?: string; pct?: number }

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
  const set = (u: UpdateInfo) => {
    cur = u
    onChange(u)
  }
  if (!app.isPackaged) return { info: () => cur, install: () => false } // dev runs never self-update

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = null

  autoUpdater.on('update-available', (i) => set({ state: 'downloading', version: i?.version, pct: 0 }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', version: cur.version, pct: Math.round(p?.percent ?? 0) }))
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', version: i?.version }))
  autoUpdater.on('update-not-available', () => cur.state === 'downloading' && set({ state: 'none' }))
  autoUpdater.on('error', () => cur.state !== 'ready' && set({ state: 'none' })) // offline / repo unreachable: try again later, never bother the teacher

  const check = () => {
    if (cur.state !== 'none') return // already downloading or waiting for restart
    autoUpdater.checkForUpdates().catch(() => {})
  }
  setTimeout(check, FIRST_CHECK_MS)
  setInterval(check, EVERY_MS)

  return {
    info: () => cur,
    install: () => {
      if (cur.state !== 'ready') return false
      autoUpdater.quitAndInstall(true, true) // silent install, then start the app again
      return true
    }
  }
}
