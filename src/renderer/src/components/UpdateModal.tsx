import type { UpdateState } from '../hooks/useUpdater'

interface Props {
  state: UpdateState
  onInstall: () => void
  onRestart: () => void
  onLater: () => void
  onSkip: (version: string) => void
}

// Offers a found update, shows the download and asks for the restart.
export function UpdateModal({ state, onInstall, onRestart, onLater, onSkip }: Props) {
  if (state.kind === 'idle' || state.kind === 'checking' || state.kind === 'uptodate') return null
  const info = 'info' in state ? state.info : undefined
  const working = state.kind === 'downloading'
  const title = state.kind === 'ready' ? 'Update downloaded' : state.kind === 'error' ? 'Update failed' : 'Update available'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !working && onLater()}>
      <div className="modal update-modal" role="dialog" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && !working && onLater()}>
        <div className="modal-head">
          <h2>{title}</h2>
        </div>
        <div className="modal-body">
          {info && (
            <p>
              grpcAI <b>{info.version}</b> is available (you have {info.currentVersion}).
            </p>
          )}
          {state.kind === 'available' && info?.notes && <pre className="update-notes">{info.notes}</pre>}
          {state.kind === 'downloading' && (
            <div aria-live="polite">
              <div className="update-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100}>
                <i
                  className={state.fraction === null ? 'indeterminate' : ''}
                  style={state.fraction === null ? undefined : { width: `${Math.round(state.fraction * 100)}%` }}
                />
              </div>
              <p className="muted small">Downloading… {state.fraction === null ? '' : `${Math.round(state.fraction * 100)}%`}</p>
            </div>
          )}
          {state.kind === 'ready' && (
            <p>The new version is ready. Restart grpcAI to start using it; your servers and tabs come back as you left them. It also installs the next time you quit.</p>
          )}
          {state.kind === 'error' && (
            <div className="error-box" role="alert">
              {state.message}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="spacer" />
          {state.kind === 'available' && info && (
            <>
              <button className="btn" onClick={() => onSkip(info.version)}>
                Skip this version
              </button>
              <button className="btn" onClick={onLater}>
                Later
              </button>
              <button className="btn primary" autoFocus onClick={onInstall}>
                Download &amp; install
              </button>
            </>
          )}
          {state.kind === 'ready' && (
            <>
              <button className="btn" onClick={onLater}>
                Later
              </button>
              <button className="btn primary" autoFocus onClick={onRestart}>
                Restart now
              </button>
            </>
          )}
          {state.kind === 'error' && (
            <>
              <button className="btn" onClick={onLater}>
                Close
              </button>
              {info && (
                <button className="btn primary" onClick={onInstall}>
                  Try again
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
