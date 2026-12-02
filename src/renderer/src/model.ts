import type {
  FieldInfo,
  GrpcSchema,
  HttpDraft,
  HttpOperation,
  HttpSchema,
  MethodInfo,
  ServerConfig,
  ServerSchema,
  ServiceInfo,
  TabState
} from '@shared/types'
import { CUSTOM_OPERATION } from '@shared/types'

export type SchemaState =
  | { status: 'loading' }
  | { status: 'ready'; schema: ServerSchema }
  | { status: 'error'; error: string }

export interface CallMessage {
  body: string
  at: number
}

export interface ResponseState {
  callId: string
  running: boolean
  startedAt: number
  headers: { key: string; value: string }[]
  messages: CallMessage[]
  end?: {
    ok: boolean
    code: number
    codeName: string
    message?: string
    trailers: { key: string; value: string }[]
    durationMs: number
  }
}

export function newId(): string {
  return crypto.randomUUID()
}

export function newTab(view: TabState['view'] = 'form'): TabState {
  return { id: newId(), drafts: {}, httpDrafts: {}, metadata: [], view }
}

export function methodKey(service: string, method: string): string {
  return `${service}/${method}`
}

export function serverLabel(server: ServerConfig): string {
  if (server.name.trim()) return server.name.trim()
  return server.kind === 'grpc' ? server.address : server.baseUrl.replace(/^https?:\/\//, '')
}

export function findService(schema: GrpcSchema, service?: string): ServiceInfo | undefined {
  return schema.services.find((s) => s.fullName === service)
}

export function findMethod(schema: GrpcSchema, service?: string, method?: string): MethodInfo | undefined {
  return findService(schema, service)?.methods.find((m) => m.name === method)
}

export function findOperation(schema: HttpSchema, group?: string, id?: string): HttpOperation | undefined {
  return schema.groups.find((g) => g.name === group)?.operations.find((o) => o.id === id)
}

export function streamingLabel(m: MethodInfo): string | null {
  if (m.clientStreaming && m.serverStreaming) return 'bidi stream'
  if (m.clientStreaming) return 'client stream'
  if (m.serverStreaming) return 'server stream'
  return null
}

export function defaultGrpcBody(m: MethodInfo): string {
  return m.clientStreaming ? '[\n  {}\n]' : '{}'
}

export function defaultHttpDraft(op?: HttpOperation): HttpDraft {
  if (!op) return { method: 'GET', path: '/', params: {}, body: '' }
  return { method: op.method, path: op.path, params: {}, body: op.bodyTemplate ?? '' }
}

// Title shown on a tab.
export function tabTitle(tab: TabState, server?: ServerConfig): string {
  if (tab.title) return tab.title
  if (!tab.serverId) return 'New request'
  if (!tab.service) return server ? serverLabel(server) : 'New request'
  if (server?.kind === 'http') {
    const draft = tab.httpDrafts[methodKey(tab.service, tab.method ?? CUSTOM_OPERATION)]
    if (draft) return `${draft.method} ${draft.path}`
    return 'HTTP request'
  }
  return tab.method ?? tab.service.split('.').pop() ?? 'Request'
}

// ---------- field helpers for the message form ----------

export const WKT_INPUT_TYPES = new Set([
  'google.protobuf.Timestamp',
  'google.protobuf.Duration',
  'google.protobuf.FieldMask',
  'google.protobuf.Empty'
])

export const WKT_JSON_TYPES = new Set([
  'google.protobuf.Struct',
  'google.protobuf.Value',
  'google.protobuf.ListValue',
  'google.protobuf.Any'
])

export const WRAPPER_SCALARS: Record<string, string> = {
  'google.protobuf.DoubleValue': 'double',
  'google.protobuf.FloatValue': 'float',
  'google.protobuf.Int64Value': 'int64',
  'google.protobuf.UInt64Value': 'uint64',
  'google.protobuf.Int32Value': 'int32',
  'google.protobuf.UInt32Value': 'uint32',
  'google.protobuf.BoolValue': 'bool',
  'google.protobuf.StringValue': 'string',
  'google.protobuf.BytesValue': 'bytes'
}

const INT64 = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64'])

export function isInt64(type: string): boolean {
  return INT64.has(type)
}

export function scalarDefault(type: string): unknown {
  if (type === 'bool') return false
  if (type === 'string' || type === 'bytes') return ''
  if (INT64.has(type)) return '0'
  return 0
}

export function nowTimestamp(): string {
  return new Date().toISOString()
}

// Value a field gets when the user sets it or adds a list element.
export function defaultValue(field: FieldInfo, schema: GrpcSchema): unknown {
  if (field.kind === 'scalar') return scalarDefault(field.scalar!)
  if (field.kind === 'enum') return schema.enums[field.typeName!]?.values[0]?.name ?? 0
  const t = field.typeName!
  if (t in WRAPPER_SCALARS) return scalarDefault(WRAPPER_SCALARS[t])
  switch (t) {
    case 'google.protobuf.Timestamp':
      return nowTimestamp()
    case 'google.protobuf.Duration':
      return '0s'
    case 'google.protobuf.FieldMask':
      return ''
    case 'google.protobuf.Value':
      return ''
    case 'google.protobuf.ListValue':
      return []
    case 'google.protobuf.Any':
      return { '@type': '' }
    default:
      return {}
  }
}

export function shortType(name: string): string {
  return name.split('.').pop() ?? name
}

export function fieldTypeLabel(field: FieldInfo): string {
  const base = field.kind === 'scalar' ? field.scalar! : shortType(field.typeName!)
  if (field.mapKey) return `map<${field.mapKey}, ${base}>`
  if (field.repeated) return `repeated ${base}`
  if (field.optional) return `optional ${base}`
  return base
}
