// Applies server changes queued by the grpcai command line tool.
//
// The CLI drops JSON files into <userData>/inbox. Once the renderer has loaded
// the workspace it asks for pending commands; after that the folder is watched
// and new commands are forwarded as they arrive. Files are deleted once sent.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { app, type WebContents } from 'electron'
import type { InboxCommand, ServerConfig, TlsConfig } from '@shared/types'

function inboxDir(): string {
  return path.join(app.getPath('userData'), 'inbox')
}

function str(v: unknown): v is string {
  return typeof v === 'string'
}

// Rebuilds the server from known fields only, so a malformed file cannot inject
// unexpected data into the workspace.
export function sanitizeServer(raw: unknown): ServerConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, any>
  if (!str(s.id) || !s.id) return null
  const name = str(s.name) ? s.name : ''
  const timeoutMs = typeof s.timeoutMs === 'number' && s.timeoutMs >= 0 ? s.timeoutMs : 30000
  if (s.kind === 'http') {
    if (!str(s.baseUrl) || !s.baseUrl.trim()) return null
    return { id: s.id, kind: 'http', name, baseUrl: s.baseUrl.trim(), ...(str(s.spec) && s.spec ? { spec: s.spec } : {}), timeoutMs }
  }
  if (s.kind !== 'grpc' || !str(s.address) || !s.address.trim()) return null
  const t = (s.tls ?? {}) as Record<string, unknown>
  const tls: TlsConfig = { enabled: t.enabled === true }
  if (str(t.caPath)) tls.caPath = t.caPath
  if (str(t.certPath)) tls.certPath = t.certPath
  if (str(t.keyPath)) tls.keyPath = t.keyPath
  if (t.skipHostnameCheck === true) tls.skipHostnameCheck = true
  if (str(t.authority) && t.authority) tls.authority = t.authority
  const sc = (s.schema ?? {}) as Record<string, unknown>
  const schema =
    sc.type === 'proto' && Array.isArray(sc.files) && sc.files.every(str) && sc.files.length
      ? {
          type: 'proto' as const,
          files: sc.files as string[],
          importPaths: Array.isArray(sc.importPaths) ? (sc.importPaths as unknown[]).filter(str) : []
        }
      : { type: 'reflection' as const }
  return { id: s.id, kind: 'grpc', name, address: s.address.trim(), tls, schema, timeoutMs }
}

export function parseCommand(text: string): InboxCommand | null {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (data.action === 'add') {
    const server = sanitizeServer(data.server)
    return server ? { action: 'add', server } : null
  }
  if (data.action === 'remove' && str(data.match) && data.match) return { action: 'remove', match: data.match }
  return null
}

let target: WebContents | null = null
let watcher: FSWatcher | null = null
let timer: NodeJS.Timeout | undefined

function drain(): void {
  if (!target || target.isDestroyed()) return
  const dir = inboxDir()
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const file = path.join(dir, name)
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const command = parseCommand(text)
    if (command) target.send('inbox:command', command)
    else console.warn(`grpcAI: ignoring malformed inbox file ${name}`)
    rmSync(file, { force: true })
  }
}

// Called when a renderer has loaded its workspace and can take commands.
export function attachInbox(contents: WebContents): void {
  target = contents
  contents.once('destroyed', () => {
    if (target === contents) target = null
  })
  const dir = inboxDir()
  mkdirSync(dir, { recursive: true })
  watcher ??= watch(dir, () => {
    clearTimeout(timer)
    timer = setTimeout(drain, 50)
  })
  drain()
}

export function closeInbox(): void {
  watcher?.close()
  watcher = null
}
