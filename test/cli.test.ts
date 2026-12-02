import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIXTURES, TEST_PROTO } from './helpers'

const run = promisify(execFile)
const CLI = path.join(__dirname, '..', 'bin', 'grpcai.mjs')
let dir = ''

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'grpcai-cli-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function cli(...args: string[]) {
  try {
    const { stdout } = await run('node', [CLI, ...args], {
      env: { ...process.env, GRPCAI_USER_DATA: dir, GRPCAI_PICKUP_WAIT_MS: '0' }
    })
    return { ok: true, out: stdout }
  } catch (e) {
    return { ok: false, out: (e as { stderr: string }).stderr }
  }
}

function queued() {
  const inbox = path.join(dir, 'inbox')
  return readdirSync(inbox)
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(inbox, f), 'utf8')))
}

describe('grpcai command line', () => {
  it('queues a gRPC server using reflection', async () => {
    const r = await cli('add', 'svc.example.com:50051', '--name', 'svc', '--tls', '--authority', 'svc.local', '--timeout', '5')
    expect(r.ok).toBe(true)
    expect(r.out).toContain('Queued svc (svc.example.com:50051)')
    const [cmd] = queued()
    expect(cmd).toMatchObject({
      version: 1,
      action: 'add',
      server: {
        kind: 'grpc',
        name: 'svc',
        address: 'svc.example.com:50051',
        tls: { enabled: true, authority: 'svc.local' },
        schema: { type: 'reflection' },
        timeoutMs: 5000
      }
    })
    expect(cmd.server.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('resolves .proto paths to absolute paths', async () => {
    const relative = path.relative(process.cwd(), TEST_PROTO)
    expect((await cli('add', 'localhost:50051', '--proto', relative, '--import-path', FIXTURES)).ok).toBe(true)
    expect(queued()[0].server.schema).toEqual({ type: 'proto', files: [TEST_PROTO], importPaths: [FIXTURES] })
  })

  it('treats URLs as HTTP servers', async () => {
    expect((await cli('add', 'https://api.example.com', '--spec', 'https://api.example.com/openapi.json')).ok).toBe(true)
    expect(queued()[0].server).toMatchObject({
      kind: 'http',
      baseUrl: 'https://api.example.com',
      spec: 'https://api.example.com/openapi.json',
      timeoutMs: 30000
    })
  })

  it.each([
    [['add', 'not an address'], 'does not look like host:port'],
    [['add', 'localhost:1', '--spec', 'x.json'], '--spec only applies to HTTP servers'],
    [['add', 'https://x', '--tls'], '--tls only applies to gRPC servers'],
    [['add', 'localhost:1', '--proto', 'missing.proto'], 'missing.proto: file not found'],
    [['add', 'localhost:1', '--ca', 'ca.pem'], 'need --tls'],
    [['add', 'localhost:1', '--timeout', 'soon'], '--timeout must be a number'],
    [['frobnicate'], 'unknown command']
  ])('rejects %j', async (args, message) => {
    const r = await cli(...args)
    expect(r.ok).toBe(false)
    expect(r.out).toContain(message)
  })

  it('lists servers and queues removals by name', async () => {
    writeFileSync(
      path.join(dir, 'workspace.json'),
      JSON.stringify({
        servers: [
          { id: 'a1', kind: 'grpc', name: 'orders', address: 'orders:50051', tls: { enabled: false }, schema: { type: 'reflection' } },
          { id: 'b2', kind: 'http', name: '', baseUrl: 'https://api.example.com', spec: 'x' }
        ]
      })
    )
    const list = await cli('list')
    expect(list.out).toMatch(/orders\s+gRPC\s+orders:50051\s+reflection\s+a1/)
    expect(list.out).toMatch(/https:\/\/api\.example\.com\s+HTTP/)
    expect((await cli('remove', 'orders')).ok).toBe(true)
    expect(queued()).toEqual([{ version: 1, action: 'remove', match: 'a1' }])
    expect((await cli('remove', 'nope')).out).toContain('no server named "nope"')
  })
})
