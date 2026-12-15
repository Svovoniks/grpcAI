import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { ResponseState } from '../src/shared/types'

const dir = mkdtempSync(path.join(tmpdir(), 'grpcai-store-'))
const file = path.join(dir, 'workspace.json')
vi.mock('electron', () => ({ app: { getPath: () => dir } }))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

it('only restores a run mark for an intact response saved by this session', async () => {
  const { loadWorkspace, saveWorkspace } = await import('../src/main/store')
  const response: ResponseState = {
    requestKey: 'dispatched', callId: 'call', running: false, startedAt: 0, headers: [],
    messages: [{ body: 'reply', at: 1 }],
    end: { ok: true, code: 200, codeName: 'OK', trailers: [], durationMs: 1 }
  }
  saveWorkspace({ version: 1, servers: [], tabs: [], pages: [], responses: { id: response } })
  expect(loadWorkspace().responses?.id).toEqual(response)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  expect(data.responses.id.requestKey).toBeUndefined()
  data.responses.id.messages[0].body = 'edited'
  data.responses.id.requestKey = 'dispatched'
  writeFileSync(file, JSON.stringify(data))
  expect(loadWorkspace().responses?.id).toBeUndefined()

  vi.resetModules()
  const restarted = await import('../src/main/store')
  const saved = restarted.loadWorkspace().responses?.id
  expect(saved?.messages[0].body).toBe('edited')
  expect(saved?.requestKey).toBeUndefined()
})
