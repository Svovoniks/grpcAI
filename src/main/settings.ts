// Reads and writes settings.json in the user data folder.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app, nativeTheme } from 'electron'
import { normalizeSettings, type Settings } from '@shared/settings'

function settingsFile(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

export function loadSettings(): Settings {
  const file = settingsFile()
  if (!existsSync(file)) return normalizeSettings(null)
  try {
    return normalizeSettings(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // Keep the broken file for manual recovery and start with defaults.
    renameSync(file, `${file}.broken-${Date.now()}`)
    return normalizeSettings(null)
  }
}

export function saveSettings(settings: Settings): Settings {
  const clean = normalizeSettings(settings)
  const file = settingsFile()
  writeFileSync(`${file}.tmp`, JSON.stringify(clean, null, 2))
  renameSync(`${file}.tmp`, file)
  applySettings(clean)
  return clean
}

// Native parts (scrollbars, menus, the prefers-color-scheme media query) follow this.
export function applySettings(settings: Settings): void {
  nativeTheme.themeSource = settings.appearance
}
