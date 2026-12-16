import { describe, expect, it } from 'vitest'
import type { ResponseState, ServerConfig, TabState } from '../../src/shared/types'
import { newTab, type SchemaState } from '../../src/renderer/src/model'
import { matchingResponse, prepareCall, requestKey, runStatus } from '../../src/renderer/src/requests'

function completed(tab: TabState, server: ServerConfig, schema: SchemaState): ResponseState {
  const call = prepareCall(tab, server, schema)
  if (typeof call === 'string') throw new Error(call)
  return {
    callId: 'call', requestKey: requestKey(tab, call), running: false, startedAt: 1, headers: [],
    messages: [{ at: 2, body: '{"name":"Sam"}' }],
    end: { code: 0, codeName: 'OK', ok: true, trailers: [], durationMs: 1 }
  }
}

describe('run marks', () => {
  const server: ServerConfig = {
    id: 'api', name: 'API', kind: 'grpc', address: 'localhost:5000', timeoutMs: 1000,
    tls: { enabled: false }, schema: { type: 'reflection' }
  }
  const method = { name: 'Echo', clientStreaming: false, serverStreaming: false, requestType: 'In', responseType: 'Out' }
  const schema: SchemaState = {
    status: 'ready',
    schema: {
      kind: 'grpc', messages: {}, enums: {}, warnings: [],
      services: [{ name: 'Demo', fullName: 'Demo', methods: [method, { ...method, name: 'Other' }] }]
    }
  }
  const tab = { ...newTab(), serverId: server.id, service: 'Demo', method: 'Echo', drafts: { 'Demo/Echo': '{"name":"Sam"}' } }
  const response = completed(tab, server, schema)

  it('binds a reply to the dispatched tab, target, method, body and enabled metadata', () => {
    const renamed: TabState = { ...tab, title: 'Renamed', view: 'json', hidden: true }
    expect(matchingResponse(renamed, response, server, schema)).toBe(response)
    expect(matchingResponse(tab, response, { ...server, address: 'other:5000' }, schema)).toBeUndefined()
    const edits = [
      { id: 'another' }, { method: 'Other' }, { drafts: { 'Demo/Echo': '{}' } },
      { metadata: [{ enabled: true, key: 'id', value: '1' }] }
    ]
    for (const edit of edits) expect(matchingResponse({ ...tab, ...edit }, response, server, schema)).toBeUndefined()
  })

  it('checks HTTP bodies, paths, verbs and parameter values', () => {
    const http: ServerConfig = { id: 'api', kind: 'http', baseUrl: 'http://localhost', timeoutMs: 1000, name: '' }
    const op = { id: 'Update', method: 'POST', path: '/items', params: [{ name: 'id', in: 'query' as const, required: true }] }
    const state: SchemaState = {
      status: 'ready', schema: { kind: 'http', warnings: [], groups: [{ name: 'Demo', operations: [op] }] }
    }
    const draft = { method: op.method, path: op.path, params: { id: '1' }, body: '{"a":1}' }
    const request = { ...tab, method: op.id, httpDrafts: { 'Demo/Update': draft } }
    const reply = completed(request, http, state)
    const removed: SchemaState = { status: 'ready', schema: { kind: 'http', warnings: [], groups: [] } }
    expect(prepareCall(request, http, removed)).toBe('Operation Update is not in Demo.')
    for (const patch of [{ method: 'PUT' }, { path: '/more' }, { params: { id: '2' } }, { body: '{}' }]) {
      const updated = { ...request, httpDrafts: { 'Demo/Update': { ...draft, ...patch } } }
      expect(matchingResponse(updated, reply, http, state)).toBeUndefined()
    }
  })

  it('distinguishes confirmed replies, including HTTP errors, from local failures and old results', () => {
    expect(runStatus()).toBe('Not run')
    expect(runStatus({ ...response, running: true, end: undefined })).toBe('Running')
    expect(runStatus({ ...response, requestKey: undefined })).toBe('Unverified')
    expect(runStatus(response)).toBe('Ran')
    const status = (code: number, codeName: string) => runStatus({
      ...response, messages: [], end: { ...response.end!, ok: false, code, codeName }
    })
    expect(status(409, 'Conflict')).toBe('Ran')
    expect(status(-1, 'CLIENT_ERROR')).toBe('Not run')
    expect(status(-1, 'TIMEOUT')).toBe('Unconfirmed')
    expect(status(14, 'UNAVAILABLE')).toBe('Unconfirmed')
  })
})
