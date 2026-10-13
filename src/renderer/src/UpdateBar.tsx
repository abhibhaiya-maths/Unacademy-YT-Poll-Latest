export type UpdateInfo = { state: 'none' | 'downloading' | 'ready'; version?: string; pct?: number }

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
