import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

const { parseCommand } = await import('../src/main/inbox')

describe('inbox commands', () => {
  it('keeps only known server fields', () => {
    const cmd = parseCommand(
      JSON.stringify({
        action: 'add',
        server: {
          id: 'x',
          kind: 'grpc',
          address: ' host:50051 ',
          tls: { enabled: true, caPath: '/ca.pem', evil: 1 },
          schema: { type: 'proto', files: ['/a.proto'], importPaths: ['/inc', 5] },
          extra: 'dropped'
        }
      })
    )
    expect(cmd).toEqual({
      action: 'add',
      server: {
        id: 'x',
        kind: 'grpc',
        name: '',
        address: 'host:50051',
        tls: { enabled: true, caPath: '/ca.pem' },
        schema: { type: 'proto', files: ['/a.proto'], importPaths: ['/inc'] },
        timeoutMs: 30000
      }
    })
  })

  it('rejects malformed commands', () => {
    expect(parseCommand('not json')).toBeNull()
    expect(parseCommand(JSON.stringify({ action: 'add', server: { id: 'x', kind: 'grpc' } }))).toBeNull()
    expect(parseCommand(JSON.stringify({ action: 'drop' }))).toBeNull()
    expect(parseCommand(JSON.stringify({ action: 'remove', match: 'orders' }))).toEqual({ action: 'remove', match: 'orders' })
  })
})
