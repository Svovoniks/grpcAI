// Local control socket used by the grpcai MCP bridge (grpcai mcp).
//
// Clients send newline delimited JSON requests {id, tool, args}. Each request is
// forwarded to the renderer, which owns the workspace, and its answer is written
// back as {id, ok, result | error}. The socket lives in the app's data folder and
// is only accessible to the current user.

import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, rmSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { app, ipcMain, type WebContents } from 'electron'
import type { AgentRequest, AgentResponse } from '@shared/types'

// Long enough for run_query to wait on slow calls and streams.
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000

export function controlSocketPath(): string {
  if (process.platform === 'win32') return `\\\\.\\pipe\\grpcai-${os.userInfo().username}`
  return path.join(app.getPath('userData'), 'control.sock')
}

interface Pending {
  socket: net.Socket
  clientId: unknown
  timer: NodeJS.Timeout
}

const pending = new Map<string, Pending>()
let server: net.Server | null = null

function reply(socket: net.Socket, message: Record<string, unknown>): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
}

function handleLine(socket: net.Socket, line: string, target: () => WebContents | null): void {
  let request: { id?: unknown; tool?: unknown; args?: unknown }
  try {
    request = JSON.parse(line)
  } catch {
    reply(socket, { id: null, ok: false, error: 'invalid JSON' })
    return
  }
  const contents = target()
  if (!contents || contents.isDestroyed()) {
    reply(socket, { id: request.id, ok: false, error: 'grpcAI has no open window. Open the app window and try again.' })
    return
  }
  if (typeof request.tool !== 'string') {
    reply(socket, { id: request.id, ok: false, error: 'missing tool name' })
    return
  }
  const id = randomUUID()
  const timer = setTimeout(() => {
    pending.delete(id)
    reply(socket, { id: request.id, ok: false, error: 'grpcAI did not answer in time' })
  }, REQUEST_TIMEOUT_MS)
  pending.set(id, { socket, clientId: request.id, timer })
  const args = request.args && typeof request.args === 'object' ? (request.args as Record<string, unknown>) : {}
  const forwarded: AgentRequest = { id, tool: request.tool, args }
  contents.send('agent:request', forwarded)
}

// Another running instance already serves the socket when a connection succeeds.
function socketInUse(file: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(file)
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => resolve(false))
  })
}

export async function startControlServer(target: () => WebContents | null): Promise<void> {
  ipcMain.handle('agent:response', (_e, response: AgentResponse) => {
    const entry = pending.get(response.id)
    if (!entry) return
    pending.delete(response.id)
    clearTimeout(entry.timer)
    reply(entry.socket, { id: entry.clientId, ok: response.ok, result: response.result, error: response.error })
  })

  const file = controlSocketPath()
  if (process.platform !== 'win32' && existsSync(file)) {
    if (await socketInUse(file)) {
      console.warn('grpcAI: another instance owns the control socket; MCP requests go there')
      return
    }
    rmSync(file, { force: true })
  }

  server = net.createServer((socket) => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) handleLine(socket, line, target)
      }
    })
    socket.on('error', () => undefined)
    socket.on('close', () => {
      for (const [id, entry] of pending) {
        if (entry.socket === socket) {
          clearTimeout(entry.timer)
          pending.delete(id)
        }
      }
    })
  })
  server.on('error', (e) => console.warn(`grpcAI: control socket error: ${e.message}`))
  server.listen(file, () => {
    if (process.platform !== 'win32') chmodSync(file, 0o600)
  })
}

// Answers every waiting request with an error, for when the window reloads or closes.
export function failPendingRequests(reason: string): void {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer)
    reply(entry.socket, { id: entry.clientId, ok: false, error: reason })
    pending.delete(id)
  }
}

export function stopControlServer(): void {
  server?.close()
  server = null
  if (process.platform !== 'win32') rmSync(controlSocketPath(), { force: true })
}
