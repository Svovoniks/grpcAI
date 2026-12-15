// Persists the workspace (servers, tabs and reports) as JSON in the user data folder.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { ResponseState, Workspace } from '@shared/types'

const EMPTY: Workspace = { version: 1, servers: [], tabs: [], pages: [] }

function workspaceFile(): string {
  return path.join(app.getPath('userData'), 'workspace.json')
}

// Only this app session can vouch for a saved response. The workspace is editable.
const receipts = new Map<string, { requestKey: string; digest: string }>()

function digest(response: ResponseState): string {
  return createHash('sha256').update(JSON.stringify(response)).digest('hex')
}

export function loadWorkspace(): Workspace {
  const file = workspaceFile()
  if (!existsSync(file)) return structuredClone(EMPTY)
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<Workspace>
    for (const [id, response] of Object.entries(data.responses ?? {})) {
      delete response.requestKey
      const receipt = receipts.get(id)
      if (!receipt) continue
      if (receipt.digest === digest(response)) response.requestKey = receipt.requestKey
      else delete data.responses![id]
    }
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
  const responses: Record<string, ResponseState> = {}
  receipts.clear()
  for (const [id, { requestKey, ...response }] of Object.entries(ws.responses ?? {})) {
    responses[id] = response
    if (requestKey) receipts.set(id, { requestKey, digest: digest(response) })
  }
  writeFileSync(tmp, JSON.stringify({ ...ws, responses }, null, 2))
  renameSync(tmp, file)
}
