// Compact, agent friendly descriptions of gRPC methods built from GrpcSchema.

import type { FieldInfo, GrpcSchema, MethodInfo } from './types'

// How well-known types look in the JSON request and response.
const WELL_KNOWN: Record<string, { type: string; example: unknown }> = {
  'google.protobuf.Timestamp': { type: 'Timestamp: RFC 3339 string', example: '2026-01-02T15:04:05Z' },
  'google.protobuf.Duration': { type: 'Duration: string like "1.5s"', example: '1s' },
  'google.protobuf.FieldMask': { type: 'FieldMask: comma separated paths', example: '' },
  'google.protobuf.Empty': { type: 'Empty: {}', example: {} },
  'google.protobuf.Struct': { type: 'Struct: any JSON object', example: {} },
  'google.protobuf.Value': { type: 'Value: any JSON value', example: null },
  'google.protobuf.ListValue': { type: 'ListValue: JSON array', example: [] },
  'google.protobuf.Any': { type: 'Any: {"@type": "type.googleapis.com/<full.Name>", ...fields}', example: { '@type': '' } },
  'google.protobuf.DoubleValue': { type: 'DoubleValue: number or null', example: 0 },
  'google.protobuf.FloatValue': { type: 'FloatValue: number or null', example: 0 },
  'google.protobuf.Int64Value': { type: 'Int64Value: integer string or null', example: '0' },
  'google.protobuf.UInt64Value': { type: 'UInt64Value: integer string or null', example: '0' },
  'google.protobuf.Int32Value': { type: 'Int32Value: integer or null', example: 0 },
  'google.protobuf.UInt32Value': { type: 'UInt32Value: integer or null', example: 0 },
  'google.protobuf.BoolValue': { type: 'BoolValue: boolean or null', example: false },
  'google.protobuf.StringValue': { type: 'StringValue: string or null', example: '' },
  'google.protobuf.BytesValue': { type: 'BytesValue: base64 string or null', example: '' }
}

const INT64 = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64'])

function scalarType(t: string): string {
  if (INT64.has(t)) return `${t} (JSON string)`
  if (t === 'bytes') return 'bytes (base64 string)'
  return t
}

function scalarExample(t: string): unknown {
  if (t === 'bool') return false
  if (t === 'string' || t === 'bytes') return ''
  if (INT64.has(t)) return '0'
  return 0
}

function elementType(field: FieldInfo): string {
  if (field.kind === 'scalar') return scalarType(field.scalar!)
  if (field.kind === 'enum') return `enum ${field.typeName}`
  return WELL_KNOWN[field.typeName!]?.type ?? field.typeName!
}

export function fieldType(field: FieldInfo): string {
  const base = elementType(field)
  if (field.mapKey) return `map<${field.mapKey}, ${base}>`
  if (field.repeated) return `repeated ${base}`
  if (field.optional) return `optional ${base}`
  return base
}

export interface MessageDescription {
  // Field name to type, for every field of every referenced message.
  messages: Record<string, Record<string, string>>
  // Real oneofs per message: only one member may be set.
  oneofs: Record<string, Record<string, string[]>>
  enums: Record<string, string[]>
  comments: Record<string, string>
  truncated?: boolean
}

// Describes a message and everything it references, breadth first, up to a limit.
export function describeMessages(schema: GrpcSchema, roots: string[], maxMessages = 40): MessageDescription {
  const out: MessageDescription = { messages: {}, oneofs: {}, enums: {}, comments: {} }
  const queue = [...roots]
  const seen = new Set<string>()
  while (queue.length) {
    const name = queue.shift()!
    if (seen.has(name) || WELL_KNOWN[name]) continue
    seen.add(name)
    const msg = schema.messages[name]
    if (!msg) continue
    if (Object.keys(out.messages).length >= maxMessages) {
      out.truncated = true
      break
    }
    const fields: Record<string, string> = {}
    for (const f of msg.fields) {
      fields[f.name] = fieldType(f)
      if (f.comment) out.comments[`${name}.${f.name}`] = f.comment.trim()
      if (f.kind === 'message') queue.push(f.typeName!)
      if (f.kind === 'enum' && !out.enums[f.typeName!]) {
        out.enums[f.typeName!] = schema.enums[f.typeName!]?.values.map((v) => v.name) ?? []
      }
    }
    out.messages[name] = fields
    for (const oneof of msg.oneofs) {
      out.oneofs[name] ??= {}
      out.oneofs[name][oneof] = msg.fields.filter((f) => f.oneof === oneof).map((f) => f.name)
    }
  }
  return out
}

// A request skeleton with every plain field at its default. Nested messages are
// filled to a small depth; oneofs and optional fields are left out.
export function exampleMessage(schema: GrpcSchema, typeName: string, depth = 0): unknown {
  const wk = WELL_KNOWN[typeName]
  if (wk) return wk.example
  const msg = schema.messages[typeName]
  if (!msg || depth > 3) return {}
  const out: Record<string, unknown> = {}
  for (const f of msg.fields) {
    if (f.oneof || f.optional) continue
    let value: unknown
    if (f.kind === 'scalar') value = scalarExample(f.scalar!)
    else if (f.kind === 'enum') value = schema.enums[f.typeName!]?.values[0]?.name ?? 0
    else value = depth < 2 ? exampleMessage(schema, f.typeName!, depth + 1) : {}
    if (f.mapKey) out[f.name] = {}
    else if (f.repeated) out[f.name] = [value]
    else out[f.name] = value
  }
  return out
}

export function methodKind(m: MethodInfo): string {
  if (m.clientStreaming && m.serverStreaming) return 'bidi streaming'
  if (m.clientStreaming) return 'client streaming'
  if (m.serverStreaming) return 'server streaming'
  return 'unary'
}

export function describeMethod(schema: GrpcSchema, service: string, method: MethodInfo) {
  const example = exampleMessage(schema, method.requestType)
  return {
    method: `${service}/${method.name}`,
    kind: methodKind(method),
    ...(method.comment ? { comment: method.comment.trim() } : {}),
    request_type: method.requestType,
    response_type: method.responseType,
    request_format: method.clientStreaming
      ? 'JSON array of request messages; they are sent in order, then the stream is closed'
      : 'JSON object; field names as in the .proto file, enums by name, unset fields may be omitted',
    example_request: method.clientStreaming ? [example] : example,
    request: describeMessages(schema, [method.requestType]),
    response: describeMessages(schema, [method.responseType])
  }
}
