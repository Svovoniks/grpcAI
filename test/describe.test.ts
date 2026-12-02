import { describe, expect, it } from 'vitest'
import { describeMethod, exampleMessage } from '../src/shared/describe'
import { exportSchema } from '../src/main/grpc/schema'
import { loadTestRoot } from './helpers'

const { root } = loadTestRoot()
const schema = exportSchema(root)
const service = schema.services.find((s) => s.name === 'DemoService')!
const method = (name: string) => service.methods.find((m) => m.name === name)!

describe('method descriptions for agents', () => {
  it('describes fields, enums, oneofs and well-known types', () => {
    const d = describeMethod(schema, service.fullName, method('Echo'))
    expect(d).toMatchObject({ method: 'demo.v1.DemoService/Echo', kind: 'unary', request_type: 'demo.v1.EchoRequest' })
    const fields = d.request.messages['demo.v1.EchoRequest']
    expect(fields).toMatchObject({
      big: 'int64 (JSON string)',
      color: 'enum demo.v1.Color',
      items: 'repeated demo.v1.Inner',
      counts: 'map<string, int32>',
      nickname: 'optional string',
      at: 'Timestamp: RFC 3339 string',
      maybe_text: 'StringValue: string or null'
    })
    expect(d.request.messages['demo.v1.Inner']).toEqual({ label: 'string', numbers: 'repeated int32' })
    expect(d.request.enums['demo.v1.Color']).toEqual(['COLOR_UNSPECIFIED', 'COLOR_RED', 'COLOR_BLUE'])
    expect(d.request.oneofs['demo.v1.EchoRequest']).toEqual({ choice: ['text', 'nested'] })
    expect(d.request.messages['google.protobuf.Timestamp']).toBeUndefined()
  })

  it('builds an example request without oneofs or optional fields', () => {
    const example = exampleMessage(schema, 'demo.v1.EchoRequest') as Record<string, unknown>
    expect(example).toMatchObject({ name: '', big: '0', color: 'COLOR_UNSPECIFIED', at: '2026-01-02T15:04:05Z', counts: {} })
    expect(example.inner).toEqual({ label: '', numbers: [0] })
    expect(example).not.toHaveProperty('text')
    expect(example).not.toHaveProperty('nickname')
  })

  it('wraps client streaming examples in an array', () => {
    const d = describeMethod(schema, service.fullName, method('Sum'))
    expect(d.kind).toBe('client streaming')
    expect(d.example_request).toEqual([{ i: 0 }])
  })
})
