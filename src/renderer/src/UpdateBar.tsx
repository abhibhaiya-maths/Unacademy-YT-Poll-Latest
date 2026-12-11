export type UpdateInfo = { state: 'none' | 'checking' | 'uptodate' | 'failed' | 'dev' | 'downloading' | 'ready'; version?: string; pct?: number }

/** Slim bar shown when a new version is ready. Installing never interrupts a running poll. */
export default function UpdateBar({ u, pollRunning = false }: { u?: UpdateInfo; pollRunning?: boolean }) {
  if (!u || u.state !== 'ready') return null
  return (
    <div className="updbar">
      <span>Update Ready{u.version ? ' · v' + u.version : ''}</span>
      <button className="btn go" disabled={pollRunning} onClick={() => window.api.updateInstall()}>
        {pollRunning ? 'After The Poll' : 'Restart & Update'}
      </button>
    </div>
  )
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
