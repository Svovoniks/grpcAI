// Persists the workspace (servers, tabs and reports) as JSON in the user data folder.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { Workspace } from '@shared/types'

const EMPTY: Workspace = { version: 1, servers: [], tabs: [], pages: [] }

function workspaceFile(): string {
  return path.join(app.getPath('userData'), 'workspace.json')
}

export function loadWorkspace(): Workspace {
  const file = workspaceFile()
  if (!existsSync(file)) return structuredClone(EMPTY)
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<Workspace>
    return {
      version: 1,
      servers: Array.isArray(data.servers) ? data.servers : [],
      tabs: Array.isArray(data.tabs) ? data.tabs : [],
      pages: Array.isArray(data.pages) ? data.pages : [],
      responses: data.responses,
      activeTabId: data.activeTabId,
      ui: data.ui && typeof data.ui === 'object' ? data.ui : undefined
    }
  } catch {
    // Keep the broken file for manual recovery instead of overwriting it silently.
    renameSync(file, `${file}.broken-${Date.now()}`)
    return structuredClone(EMPTY)
  }
}

export function saveWorkspace(ws: Workspace): void {
  const file = workspaceFile()
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(ws, null, 2))
  renameSync(tmp, file)
}
