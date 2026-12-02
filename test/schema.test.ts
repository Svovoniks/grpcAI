import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadFromProtoFiles } from '../src/main/grpc/protoFiles'
import { exportSchema } from '../src/main/grpc/schema'
import { FIXTURES, loadTestRoot } from './helpers'

describe('schema export', () => {
  const { root, warnings } = loadTestRoot()
  const schema = exportSchema(root, warnings)

  it('lists services and streaming kinds', () => {
    expect(warnings).toEqual([])
    const service = schema.services.find((s) => s.fullName === 'demo.v1.DemoService')!
    expect(service.name).toBe('DemoService')
    const kinds = Object.fromEntries(service.methods.map((m) => [m.name, [m.clientStreaming, m.serverStreaming]]))
    expect(kinds).toEqual({
      Echo: [false, false],
      Count: [false, true],
      Sum: [true, false],
      Chat: [true, true],
      Fail: [false, false],
      Wrap: [false, false]
    })
    expect(service.methods[0].requestType).toBe('demo.v1.EchoRequest')
  })

  it('describes fields, oneofs, maps and optional fields', () => {
    const msg = schema.messages['demo.v1.EchoRequest']
    const field = (name: string) => msg.fields.find((f) => f.name === name)!
    expect(msg.oneofs).toEqual(['choice'])
    expect(field('text')).toMatchObject({ oneof: 'choice', optional: false })
    expect(field('nickname')).toMatchObject({ optional: true, kind: 'scalar', scalar: 'string' })
    expect(field('nickname').oneof).toBeUndefined()
    expect(field('counts')).toMatchObject({ mapKey: 'string', kind: 'scalar', scalar: 'int32', repeated: false })
    expect(field('by_id')).toMatchObject({ mapKey: 'int32', kind: 'message', typeName: 'demo.v1.Inner' })
    expect(field('items')).toMatchObject({ repeated: true, kind: 'message' })
    expect(field('color')).toMatchObject({ kind: 'enum', typeName: 'demo.v1.Color' })
    expect(field('at')).toMatchObject({ kind: 'message', typeName: 'google.protobuf.Timestamp' })
    expect(schema.enums['demo.v1.Color'].values.map((v) => v.name)).toEqual(['COLOR_UNSPECIFIED', 'COLOR_RED', 'COLOR_BLUE'])
  })

  it('skips missing imports with a warning', () => {
    // The standalone folder has no google/api, so the import is stubbed.
    const result = loadFromProtoFiles([path.join(FIXTURES, 'standalone', 'annotated.proto')], [])
    expect(result.warnings.join('\n')).toContain('google/api/annotations.proto')
    const services = exportSchema(result.root).services
    expect(services.map((s) => s.fullName)).toEqual(['standalone.v1.Pinger'])
    expect(services[0].methods[0].requestType).toBe('google.protobuf.Empty')
  })
})
