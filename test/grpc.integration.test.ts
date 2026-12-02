import * as grpc from '@grpc/grpc-js'
import * as protoLoader from '@grpc/proto-loader'
import { ReflectionService } from '@grpc/reflection'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CallEvent, GrpcServerConfig } from '@shared/types'
import { cancelGrpcCall, loadGrpcSchema, startGrpcCall } from '../src/main/grpc/call'
import { closeAllClients } from '../src/main/grpc/client'
import { FIXTURES, FULL_REQUEST, TEST_PROTO } from './helpers'

let server: grpc.Server
let address = ''

beforeAll(async () => {
  const definition = protoLoader.loadSync(TEST_PROTO, { keepCase: true, includeDirs: [FIXTURES] })
  const pkg = grpc.loadPackageDefinition(definition) as any
  server = new grpc.Server()
  server.addService(pkg.demo.v1.DemoService.service, {
    Echo(call: any, callback: any) {
      const headers = new grpc.Metadata()
      headers.set('x-echo-token', call.metadata.get('x-token')[0] ?? 'none')
      call.sendMetadata(headers)
      const trailers = new grpc.Metadata()
      trailers.set('x-trailer', 'done')
      callback(null, call.request, trailers)
    },
    Count(call: any) {
      const n = call.request.n
      if (n >= 1000) {
        // Endless stream used by the cancellation test.
        let i = 0
        const timer = setInterval(() => call.write({ i: ++i }), 20)
        call.on('cancelled', () => clearInterval(timer))
        return
      }
      for (let i = 1; i <= n; i++) call.write({ i })
      call.end()
    },
    Sum(call: any, callback: any) {
      let total = 0
      call.on('data', (m: any) => (total += m.i))
      call.on('end', () => callback(null, { n: total }))
    },
    Chat(call: any) {
      call.on('data', (m: any) => call.write({ i: m.i * 2 }))
      call.on('end', () => call.end())
    },
    Wrap(call: any, callback: any) {
      callback(null, call.request)
    },
    Fail(_call: any, callback: any) {
      const md = new grpc.Metadata()
      md.set('x-reason', 'missing')
      callback({ code: grpc.status.NOT_FOUND, details: 'nothing here', metadata: md })
    }
  })
  // Like real servers, advertise only the registered service, not the imported client one.
  new ReflectionService(definition, { services: ['demo.v1.DemoService'] }).addToServer(server)
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p)))
  )
  address = `127.0.0.1:${port}`
})

afterAll(() => {
  closeAllClients()
  server.forceShutdown()
})

let seq = 0
function config(overrides: Partial<GrpcServerConfig> = {}): GrpcServerConfig {
  return {
    id: `server-${++seq}`,
    kind: 'grpc',
    name: '',
    address,
    tls: { enabled: false },
    schema: { type: 'reflection' },
    timeoutMs: 5000,
    ...overrides
  }
}

function run(serverConfig: GrpcServerConfig, method: string, body: unknown, metadata = [] as { key: string; value: string }[]) {
  const events: CallEvent[] = []
  const callId = `call-${++seq}`
  const done = new Promise<CallEvent[]>((resolve) => {
    void startGrpcCall(
      { callId, server: serverConfig, service: 'demo.v1.DemoService', method, body: JSON.stringify(body), metadata },
      (ev) => {
        events.push(ev)
        if (ev.type === 'end') resolve(events)
      }
    )
  })
  return { callId, done }
}

const messages = (events: CallEvent[]) =>
  events.filter((e) => e.type === 'message').map((e) => JSON.parse((e as { body: string }).body))
const end = (events: CallEvent[]) => events.find((e) => e.type === 'end') as Extract<CallEvent, { type: 'end' }>

describe('gRPC against a live server', () => {
  it('loads services through reflection', async () => {
    const schema = await loadGrpcSchema(config())
    expect(schema.services.map((s) => s.fullName)).toEqual(['demo.v1.DemoService'])
    expect(schema.messages['demo.v1.EchoRequest'].fields.length).toBe(23)
    expect(schema.messages['google.protobuf.Timestamp']).toBeDefined()
    const nickname = schema.messages['demo.v1.EchoRequest'].fields.find((f) => f.name === 'nickname')
    expect(nickname?.optional).toBe(true)
  })

  it('lists only exposed services, not services of imported files', async () => {
    const viaReflection = await loadGrpcSchema(config())
    expect(viaReflection.services.map((s) => s.fullName)).toEqual(['demo.v1.DemoService'])
    expect(viaReflection.messages['demo.client.Shared']).toBeDefined()
    const viaFiles = await loadGrpcSchema(config({ schema: { type: 'proto', files: [TEST_PROTO], importPaths: [FIXTURES] } }))
    expect(viaFiles.services.map((s) => s.fullName)).toEqual(['demo.v1.DemoService'])
    const wrapped = await run(config(), 'Wrap', { shared: { id: 'x' } }).done
    expect(messages(wrapped)).toEqual([{ shared: { id: 'x' } }])
  })

  it('makes a unary call with metadata, headers and trailers', async () => {
    const s = config()
    const events = await run(s, 'Echo', FULL_REQUEST, [{ key: 'X-Token', value: 'abc' }]).done
    expect(events.map((e) => e.type), JSON.stringify(events)).toEqual(['headers', 'message', 'end'])
    const headers = (events[0] as Extract<CallEvent, { type: 'headers' }>).entries
    expect(headers).toContainEqual({ key: 'x-echo-token', value: 'abc' })
    const [reply] = messages(events)
    expect(reply).toMatchObject({
      big: '9007199254740993',
      at: '2026-11-01T10:20:30.123456789Z',
      packed: { '@type': 'type.googleapis.com/demo.v1.Inner', label: 'packed' },
      extra: { c: { d: 'e' } },
      text: 'chosen'
    })
    const e = end(events)
    expect(e).toMatchObject({ ok: true, code: 0, codeName: 'OK' })
    expect(e.trailers).toContainEqual({ key: 'x-trailer', value: 'done' })
  })

  it('works with .proto files instead of reflection', async () => {
    const s = config({ schema: { type: 'proto', files: [TEST_PROTO], importPaths: [FIXTURES] } })
    const events = await run(s, 'Echo', { name: 'from files' }).done
    expect(messages(events)[0].name).toBe('from files')
  })

  it('streams server messages', async () => {
    const events = await run(config(), 'Count', { n: 3 }).done
    expect(messages(events)).toEqual([{ i: 1 }, { i: 2 }, { i: 3 }])
    expect(end(events).ok).toBe(true)
  })

  it('sends client streams and bidi streams', async () => {
    const sum = await run(config(), 'Sum', [{ i: 1 }, { i: 2 }, { i: 39 }]).done
    expect(messages(sum)).toEqual([{ n: 42 }])
    const chat = await run(config(), 'Chat', [{ i: 1 }, { i: 5 }]).done
    expect(messages(chat)).toEqual([{ i: 2 }, { i: 10 }])
  })

  it('reports error statuses with trailers', async () => {
    const e = end(await run(config(), 'Fail', {}).done)
    expect(e).toMatchObject({ ok: false, code: 5, codeName: 'NOT_FOUND', message: 'nothing here' })
    expect(e.trailers).toContainEqual({ key: 'x-reason', value: 'missing' })
  })

  it('reports invalid requests before calling', async () => {
    const e = end(await run(config(), 'Echo', { color: 'PURPLE' }).done)
    expect(e).toMatchObject({ ok: false, codeName: 'CLIENT_ERROR' })
    expect(e.message).toContain('unknown value "PURPLE"')
  })

  it('cancels a running stream', async () => {
    const { callId, done } = run(config(), 'Count', { n: 1000 })
    await new Promise((r) => setTimeout(r, 150))
    expect(cancelGrpcCall(callId)).toBe(true)
    const events = await done
    expect(end(events).codeName).toBe('CANCELLED')
    expect(messages(events).length).toBeGreaterThan(0)
  })

  it('fails with a clear message when nothing listens', async () => {
    const s = config({ address: '127.0.0.1:1', timeoutMs: 2000 })
    await expect(loadGrpcSchema(s)).rejects.toThrow(/Reflection failed/)
  })
})
