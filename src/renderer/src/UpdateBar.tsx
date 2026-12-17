export type UpdateInfo = { state: 'none' | 'checking' | 'uptodate' | 'failed' | 'dev' | 'downloading' | 'ready'; version?: string; pct?: number }

import { useEffect, useState } from 'react'

const HIDE_KEY = 'pv.updateHidden'
const hiddenFor = () => { try { return localStorage.getItem(HIDE_KEY) ?? '' } catch { return '' } }
const setHidden = (v: string) => { try { v ? localStorage.setItem(HIDE_KEY, v) : localStorage.removeItem(HIDE_KEY) } catch { /* no storage */ } window.dispatchEvent(new Event('pv-upd')) }
/** true when the teacher closed the bar for this version (the small ⬆ button brings it back) */
export function useUpdateHidden(u?: UpdateInfo) {
  const [h, setH] = useState(hiddenFor())
  useEffect(() => { const f = () => setH(hiddenFor()); window.addEventListener('pv-upd', f); return () => window.removeEventListener('pv-upd', f) }, [])
  return !!u && u.state === 'ready' && !!u.version && h === u.version
}

/** Slim bar shown when a new version is ready. ✕ hides it (for this version); installing never interrupts a poll. */
export default function UpdateBar({ u, pollRunning = false }: { u?: UpdateInfo; pollRunning?: boolean }) {
  const hidden = useUpdateHidden(u)
  const [busy, setBusy] = useState(false)
  if (!u || u.state !== 'ready' || hidden) return null
  return (
    <div className="updbar">
      <span>Update Ready{u.version ? ' · v' + u.version : ''}</span>
      <button className="btn go" disabled={pollRunning || busy} onClick={async () => { setBusy(true); try { await window.api.updateInstall() } finally { setBusy(false) } }}>
        {pollRunning ? 'After The Poll' : busy ? 'Checking…' : 'Restart & Update'}
      </button>
      <button className="updx" aria-label="Not now" title="Not Now (Update Later From ⬆)" onClick={() => setHidden(u.version ?? '')}>✕</button>
    </div>
  )
}

/** Tiny ⬆ in the title bar while an update waits and the bar is closed: tap to show "Restart & Update" again. */
export function UpdateChip({ u }: { u?: UpdateInfo }) {
  const hidden = useUpdateHidden(u)
  if (!hidden) return null
  return <button className="wbtn updchip" title={`Update Ready${u?.version ? ' · v' + u.version : ''} · Tap To Update`} aria-label="Update ready" onClick={() => setHidden('')}>⬆</button>
}

const MSG: Record<string, string> = {
  checking: 'Checking For Updates…',
  uptodate: 'You Are Up To Date ✓',
  failed: 'Could Not Check — Please Check The Internet',
  dev: 'Updates Work In The Installed App Only'
}

/** Small line at the bottom: current version + a "Check For Updates" button. */
export function VersionLine({ version, u, compact }: { version?: string; u?: UpdateInfo; compact?: boolean }) {
  const st = u?.state ?? 'none'
  const busy = st === 'checking' || st === 'downloading' || st === 'ready'
  const text = st === 'downloading' ? `Downloading Update${u?.pct ? ' · ' + u.pct + '%' : '…'}` : st === 'ready' ? 'Update Ready — Tap Restart & Update' : MSG[st]
  return (
    <div className="verline">
      <span>{version ? (compact ? 'v' : 'Version ') + version : ''}</span>
      {text ? (
        <span className={'vmsg ' + st}>{text}</span>
      ) : (
        <button className="linkbtn vchk" disabled={busy} onClick={() => window.api.updateCheck()}>{compact ? 'Check Update' : 'Check For Updates'}</button>
      )}
    </div>
  )
}
