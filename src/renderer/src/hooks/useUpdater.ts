import { useCallback, useEffect, useRef, useState } from 'react'
import { sameVersion, type UpdateInfo } from '@shared/settings'

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'uptodate' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'downloading'; info: UpdateInfo; fraction: number | null }
  | { kind: 'ready'; info: UpdateInfo }
  | { kind: 'error'; message: string; info?: UpdateInfo }

// How long after start the automatic check runs, so it never competes with loading.
const AUTO_CHECK_DELAY_MS = 8_000

interface Options {
  // Settings and app info are loaded.
  ready: boolean
  // Automatic checks only run in the installed app.
  packaged: boolean
  autoUpdate: boolean
  skippedVersion: string
  // Show the dialog for a found update.
  onOffer: () => void
}

// Electron prefixes errors from the main process with "Error invoking remote method ...".
function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

// Update flow: check, offer, download, restart. One automatic check per launch, manual checks any time.
export function useUpdater({ ready, packaged, autoUpdate, skippedVersion, onOffer }: Options) {
  const [state, setStateRaw] = useState<UpdateState>({ kind: 'idle' })
  const stateRef = useRef(state)
  const setState = useCallback((next: UpdateState) => {
    stateRef.current = next
    setStateRaw(next)
  }, [])
  const busy = useRef(false)
  const inProgress = () => stateRef.current.kind === 'downloading' || stateRef.current.kind === 'ready'
  const optionsRef = useRef({ skippedVersion, onOffer })
  optionsRef.current = { skippedVersion, onOffer }

  const check = useCallback(async (manual: boolean) => {
    if (busy.current) return
    // Never replace an update that is being downloaded or waits for a restart.
    if (inProgress()) return
    // The automatic check only runs while nothing else happened yet.
    if (!manual && stateRef.current.kind !== 'idle') return
    busy.current = true
    if (manual) setState({ kind: 'checking' })
    try {
      const info = await window.api.checkForUpdate()
      if (inProgress()) return
      if (!info) {
        setState(manual ? { kind: 'uptodate' } : { kind: 'idle' })
      } else if (!manual && sameVersion(info.version, optionsRef.current.skippedVersion)) {
        // Known, but not pushed on the user.
        setState({ kind: 'available', info })
      } else {
        setState({ kind: 'available', info })
        optionsRef.current.onOffer()
      }
    } catch (error) {
      // An automatic check that fails (offline and so on) stays quiet.
      if (manual) setState({ kind: 'error', message: errorText(error) })
    } finally {
      busy.current = false
    }
  }, [setState])

  const autoChecked = useRef(false)
  useEffect(() => {
    if (!ready || !packaged || !autoUpdate || autoChecked.current) return
    autoChecked.current = true
    const id = window.setTimeout(() => void check(false), AUTO_CHECK_DELAY_MS)
    return () => window.clearTimeout(id)
  }, [ready, packaged, autoUpdate, check])

  const install = useCallback(async () => {
    const state = stateRef.current
    if (state.kind !== 'available' && state.kind !== 'error') return
    const info = state.info
    if (!info) return
    setState({ kind: 'downloading', info, fraction: 0 })
    const stop = window.api.onUpdateProgress(({ fraction }) => setState({ kind: 'downloading', info, fraction }))
    try {
      await window.api.installUpdate()
      setState({ kind: 'ready', info })
    } catch (error) {
      setState({ kind: 'error', message: errorText(error), info })
    } finally {
      stop()
    }
  }, [setState])

  // Errors reported by the updater after the download, while installing.
  useEffect(
    () =>
      window.api.onUpdateError((message) => {
        const current = stateRef.current
        if (current.kind === 'ready' || current.kind === 'downloading') {
          setState({ kind: 'error', message: `The update could not be installed: ${message}`, info: current.info })
        }
      }),
    [setState]
  )

  const restartTimer = useRef<number | undefined>(undefined)
  const restart = useCallback(() => {
    void window.api.restartToUpdate()
    // The app quits right away when the install starts; still being here means it did not.
    window.clearTimeout(restartTimer.current)
    restartTimer.current = window.setTimeout(() => {
      const current = stateRef.current
      if (current.kind === 'ready') {
        setState({
          kind: 'error',
          message: 'The update could not be installed. On macOS this happens when the app is not signed with the same certificate as the update.',
          info: current.info
        })
      }
    }, 15_000)
  }, [setState])
  const dismiss = useCallback(() => {
    const current = stateRef.current.kind
    if (current === 'available' || current === 'error' || current === 'uptodate') setState({ kind: 'idle' })
  }, [setState])

  return { state, check, install, restart, dismiss }
}
