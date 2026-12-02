import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'

const SAVE_DELAY_MS = 300

// Loads settings.json, applies it and saves every change (debounced). Saving only
// starts after a successful load so a failed read never overwrites the file.
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    void window.api.loadSettings().then((s) => {
      setSettings(s)
      setLoaded(true)
    })
  }, [])

  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--code-size', `${settings.codeFontSize}px`)
  }, [settings.codeFontSize])

  useEffect(() => {
    if (!loaded) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void window.api.saveSettings(settings), SAVE_DELAY_MS)
  }, [settings, loaded])

  const update = useCallback((patch: Partial<Settings>) => setSettings((current) => ({ ...current, ...patch })), [])
  const reset = useCallback(() => setSettings({ ...DEFAULT_SETTINGS }), [])

  return { settings, loaded, update, reset }
}
