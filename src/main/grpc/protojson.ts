// Conversion between proto3 JSON style values and protobufjs messages.
//
// protobufjs fromObject and toObject do not implement the proto3 JSON mapping
// for well-known types (Timestamp, Duration, wrappers, Struct, Any and friends),
// so this module walks the message type and handles them explicitly.
// Field names stay as declared in the .proto file (snake_case), like grpcui does.

import protobuf from 'protobufjs'
import type { Field, Type as TypeT } from 'protobufjs'

const { Type, Enum } = protobuf

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Obj = Record<string, unknown>

export class ProtoJsonError extends Error {}

function fail(path: string, message: string): never {
  throw new ProtoJsonError(path ? `${path}: ${message}` : message)
}

function shortName(type: TypeT): string {
  return type.fullName.replace(/^\./, '')
}

function camel(name: string): string {
  return name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

// Bundled well-known types use camelCase names in places while types loaded from
// descriptors use snake_case, so resolve the actual field name on the type.
function fieldKey(type: TypeT, snake: string): string {
  if (type.fields[snake]) return snake
  const c = camel(snake)
  return type.fields[c] ? c : snake
}

function readKey(obj: Obj, snake: string): unknown {
  return snake in obj ? obj[snake] : obj[camel(snake)]
}

function findField(type: TypeT, key: string): Field | undefined {
  const direct = type.fields[key]
  if (direct) return direct
  return type.fieldsArray.find((f) => camel(f.name) === key)
}

const WRAPPERS = new Set([
  'google.protobuf.DoubleValue',
  'google.protobuf.FloatValue',
  'google.protobuf.Int64Value',
  'google.protobuf.UInt64Value',
  'google.protobuf.Int32Value',
  'google.protobuf.UInt32Value',
  'google.protobuf.BoolValue',
  'google.protobuf.StringValue',
  'google.protobuf.BytesValue'
])

export const WELL_KNOWN_JSON_TYPES = new Set([
  'google.protobuf.Timestamp',
  'google.protobuf.Duration',
  'google.protobuf.Struct',
  'google.protobuf.Value',
  'google.protobuf.ListValue',
  'google.protobuf.FieldMask',
  'google.protobuf.Empty',
  'google.protobuf.Any',
  ...WRAPPERS
])

// ---------- JSON -> protobufjs plain object ----------

export function encodeJson(type: TypeT, value: unknown): Uint8Array {
  const plain = fromJsonMessage(type, value, '')
  const message = type.fromObject(plain)
  return type.encode(message).finish()
}

function fromJsonMessage(type: TypeT, value: unknown, path: string): Obj {
  const name = shortName(type)
  if (WELL_KNOWN_JSON_TYPES.has(name)) return fromJsonWellKnown(type, name, value, path)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(path, `expected an object for ${name}`)
  }
  const out: Obj = {}
  for (const [key, v] of Object.entries(value as Obj)) {
    const field = findField(type, key)
    if (!field) fail(path, `unknown field "${key}" in ${name}`)
    if (v === null || v === undefined) continue
    out[field.name] = fromJsonField(field, v, path ? `${path}.${key}` : key)
  }
  return out
}

function fromJsonField(field: Field, value: unknown, path: string): unknown {
  field.resolve()
  if (field.map) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      fail(path, 'expected an object for a map field')
    }
    const out: Obj = {}
    for (const [k, v] of Object.entries(value as Obj)) {
      out[k] = fromJsonSingle(field, v, `${path}[${k}]`)
    }
    return out
  }
  if (field.repeated) {
    if (!Array.isArray(value)) fail(path, 'expected an array for a repeated field')
    return value.map((v, i) => fromJsonSingle(field, v, `${path}[${i}]`))
  }
  return fromJsonSingle(field, value, path)
}

function fromJsonSingle(field: Field, value: unknown, path: string): unknown {
  const rt = field.resolvedType
  if (rt instanceof Type) return fromJsonMessage(rt, value, path)
  if (rt instanceof Enum) {
    if (typeof value === 'number' && Number.isInteger(value)) return value
    if (typeof value === 'string') {
      if (!(value in rt.values)) {
        fail(path, `unknown value "${value}" for enum ${rt.fullName.replace(/^\./, '')}`)
      }
      return rt.values[value]
    }
    fail(path, 'expected an enum name or number')
  }
  return fromJsonScalar(field.type, value, path)
}

const INT32_RANGES: Record<string, [number, number]> = {
  int32: [-2147483648, 2147483647],
  sint32: [-2147483648, 2147483647],
  sfixed32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  fixed32: [0, 4294967295]
}

export function fromJsonScalar(type: string, value: unknown, path: string): unknown {
  switch (type) {
    case 'string':
      if (typeof value !== 'string') fail(path, 'expected a string')
      return value
    case 'bool':
      if (typeof value === 'boolean') return value
      if (value === 'true' || value === 'false') return value === 'true'
      fail(path, 'expected true or false')
    // falls through, fail never returns
    case 'bytes':
      if (typeof value !== 'string') fail(path, 'expected a base64 string')
      return value.replace(/-/g, '+').replace(/_/g, '/')
    case 'double':
    case 'float': {
      if (typeof value === 'number') return value
      if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value)
        if (!Number.isNaN(n) || value === 'NaN') return n
      }
      fail(path, 'expected a number')
    }
    // falls through, fail never returns
    case 'int64':
    case 'uint64':
    case 'sint64':
    case 'fixed64':
    case 'sfixed64': {
      const s = typeof value === 'number' ? String(value) : value
      if (typeof s !== 'string' || !/^-?\d+$/.test(s.trim())) fail(path, 'expected an integer')
      if ((type === 'uint64' || type === 'fixed64') && s.trim().startsWith('-')) {
        fail(path, 'expected a non negative integer')
      }
      return s.trim()
    }
    default: {
      const range = INT32_RANGES[type]
      if (!range) fail(path, `unsupported scalar type ${type}`)
      const n = typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value
      if (typeof n !== 'number' || !Number.isInteger(n)) fail(path, 'expected an integer')
      if (n < range[0] || n > range[1]) fail(path, `value out of range for ${type}`)
      return n
    }
  }
}

const TIMESTAMP_RE =
  /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?([Zz]|[+-]\d{2}:\d{2})$/

export function parseTimestamp(text: string): { seconds: number; nanos: number } | null {
  const m = TIMESTAMP_RE.exec(text.trim())
  if (!m) return null
  const ms = Date.parse(`${m[1]}T${m[2]}${m[4].toUpperCase()}`)
  if (Number.isNaN(ms)) return null
  const nanos = m[3] ? Number(m[3].padEnd(9, '0')) : 0
  return { seconds: Math.floor(ms / 1000), nanos }
}

export function parseDuration(text: string): { seconds: number; nanos: number } | null {
  const m = /^(-)?(\d+)(?:\.(\d{1,9}))?s$/.exec(text.trim())
  if (!m) return null
  const sign = m[1] ? -1 : 1
  const seconds = Number(m[2]) * sign
  const nanos = (m[3] ? Number(m[3].padEnd(9, '0')) : 0) * sign
  return { seconds, nanos }
}

function jsToValue(type: TypeT, value: unknown, path: string): Obj {
  const k = (n: string) => fieldKey(type, n)
  if (value === null) return { [k('null_value')]: 0 }
  if (typeof value === 'number') return { [k('number_value')]: value }
  if (typeof value === 'string') return { [k('string_value')]: value }
  if (typeof value === 'boolean') return { [k('bool_value')]: value }
  const root = type.root
  if (Array.isArray(value)) {
    const listType = root.lookupType('google.protobuf.ListValue')
    return { [k('list_value')]: jsToList(listType, value, path) }
  }
  if (typeof value === 'object') {
    const structType = root.lookupType('google.protobuf.Struct')
    return { [k('struct_value')]: jsToStruct(structType, value as Obj, path) }
  }
  fail(path, 'unsupported value')
}

function jsToStruct(type: TypeT, value: Obj, path: string): Obj {
  const valueType = type.root.lookupType('google.protobuf.Value')
  const fields: Obj = {}
  for (const [key, v] of Object.entries(value)) fields[key] = jsToValue(valueType, v, `${path}.${key}`)
  return { fields }
}

function jsToList(type: TypeT, value: unknown[], path: string): Obj {
  const valueType = type.root.lookupType('google.protobuf.Value')
  return { values: value.map((v, i) => jsToValue(valueType, v, `${path}[${i}]`)) }
}

function fromJsonWellKnown(type: TypeT, name: string, value: unknown, path: string): Obj {
  if (WRAPPERS.has(name)) {
    return { value: fromJsonScalar(type.fields.value.type, value, path) }
  }
  switch (name) {
    case 'google.protobuf.Timestamp': {
      const ts = typeof value === 'string' ? parseTimestamp(value) : null
      if (!ts) fail(path, 'expected an RFC 3339 timestamp like 2026-01-02T15:04:05Z')
      return ts
    }
    case 'google.protobuf.Duration': {
      const d = typeof value === 'string' ? parseDuration(value) : null
      if (!d) fail(path, 'expected a duration like "1.5s"')
      return d
    }
    case 'google.protobuf.Struct':
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail(path, 'expected an object')
      }
      return jsToStruct(type, value as Obj, path)
    case 'google.protobuf.Value':
      return jsToValue(type, value, path)
    case 'google.protobuf.ListValue':
      if (!Array.isArray(value)) fail(path, 'expected an array')
      return jsToList(type, value, path)
    case 'google.protobuf.FieldMask':
      if (typeof value !== 'string') fail(path, 'expected a comma separated list of paths')
      return {
        paths: value
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => p.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`))
      }
    case 'google.protobuf.Empty':
      return {}
    case 'google.protobuf.Any': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail(path, 'expected an object with an "@type" key')
      }
      const { '@type': url, ...rest } = value as Obj
      if (typeof url !== 'string' || !url) fail(path, 'Any needs an "@type" key')
      const typeName = url.slice(url.lastIndexOf('/') + 1)
      let inner: TypeT
      try {
        inner = type.root.lookupType(typeName)
      } catch {
        fail(path, `unknown type ${typeName} in "@type"`)
      }
      const payload = WELL_KNOWN_JSON_TYPES.has(shortName(inner)) ? rest.value : rest
      const bytes = inner.encode(inner.fromObject(fromJsonMessage(inner, payload, path))).finish()
      return { [fieldKey(type, 'type_url')]: url, value: bytes }
    }
    default:
      fail(path, `unsupported well-known type ${name}`)
  }
}

// ---------- protobufjs message -> JSON ----------

export function decodeToJson(type: TypeT, bytes: Uint8Array): Json {
  const message = type.decode(bytes)
  return messageToJson(type, message)
}

export function messageToJson(type: TypeT, message: protobuf.Message): Json {
  const obj = type.toObject(message, {
    longs: String,
    enums: String,
    bytes: String,
    defaults: true,
    arrays: true,
    objects: true
  })
  return toJsonMessage(type, obj)
}

function toJsonMessage(type: TypeT, obj: Obj): Json {
  const name = shortName(type)
  if (WELL_KNOWN_JSON_TYPES.has(name)) return toJsonWellKnown(type, name, obj)
  const out: { [key: string]: Json } = {}
  for (const field of type.fieldsArray) {
    if (!(field.name in obj)) continue
    const v = obj[field.name]
    // Unset message fields come back as null; leave them out to keep output short.
    if (v === null || v === undefined) continue
    field.resolve()
    if (field.map) {
      const m: { [key: string]: Json } = {}
      for (const [k, x] of Object.entries(v as Obj)) m[k] = toJsonSingle(field, x)
      out[field.name] = m
    } else if (field.repeated) {
      out[field.name] = (v as unknown[]).map((x) => toJsonSingle(field, x))
    } else {
      out[field.name] = toJsonSingle(field, v)
    }
  }
  return out
}

function toJsonSingle(field: Field, value: unknown): Json {
  const rt = field.resolvedType
  if (rt instanceof Type) return toJsonMessage(rt, value as Obj)
  return toJsonScalar(value)
}

function toJsonScalar(value: unknown): Json {
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
  return value as Json
}

export function formatTimestamp(seconds: number, nanos: number): string {
  const iso = new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, '')
  if (!nanos) return `${iso}Z`
  let frac = String(nanos).padStart(9, '0')
  if (frac.endsWith('000000')) frac = frac.slice(0, 3)
  else if (frac.endsWith('000')) frac = frac.slice(0, 6)
  return `${iso}.${frac}Z`
}

function formatDuration(seconds: number, nanos: number): string {
  const negative = seconds < 0 || nanos < 0
  const s = Math.abs(seconds)
  const n = Math.abs(nanos)
  let frac = ''
  if (n) {
    frac = String(n).padStart(9, '0')
    if (frac.endsWith('000000')) frac = frac.slice(0, 3)
    else if (frac.endsWith('000')) frac = frac.slice(0, 6)
    frac = `.${frac}`
  }
  return `${negative ? '-' : ''}${s}${frac}s`
}

function valueToJs(obj: Obj | null | undefined): Json {
  if (!obj) return null
  if (readKey(obj, 'null_value') !== undefined) return null
  const num = readKey(obj, 'number_value')
  if (num !== undefined) return toJsonScalar(num)
  const str = readKey(obj, 'string_value')
  if (str !== undefined) return str as string
  const b = readKey(obj, 'bool_value')
  if (b !== undefined) return b as boolean
  const struct = readKey(obj, 'struct_value')
  if (struct !== undefined) return structToJs(struct as Obj)
  const list = readKey(obj, 'list_value')
  if (list !== undefined) return listToJs(list as Obj)
  return null
}

function structToJs(obj: Obj): Json {
  const out: { [key: string]: Json } = {}
  for (const [k, v] of Object.entries((obj.fields as Obj) ?? {})) out[k] = valueToJs(v as Obj)
  return out
}

function listToJs(obj: Obj): Json {
  return ((obj.values as Obj[]) ?? []).map((v) => valueToJs(v))
}

function toJsonWellKnown(type: TypeT, name: string, obj: Obj): Json {
  if (WRAPPERS.has(name)) return toJsonScalar(obj.value)
  switch (name) {
    case 'google.protobuf.Timestamp':
      return formatTimestamp(Number(obj.seconds ?? 0), Number(obj.nanos ?? 0))
    case 'google.protobuf.Duration':
      return formatDuration(Number(obj.seconds ?? 0), Number(obj.nanos ?? 0))
    case 'google.protobuf.Struct':
      return structToJs(obj)
    case 'google.protobuf.Value':
      return valueToJs(obj)
    case 'google.protobuf.ListValue':
      return listToJs(obj)
    case 'google.protobuf.FieldMask':
      return ((obj.paths as string[]) ?? []).join(',')
    case 'google.protobuf.Empty':
      return {}
    case 'google.protobuf.Any': {
      const url = String(readKey(obj, 'type_url') ?? '')
      const raw = (obj.value as string) ?? ''
      const typeName = url.slice(url.lastIndexOf('/') + 1)
      let inner: TypeT | null = null
      try {
        inner = type.root.lookupType(typeName)
      } catch {
        inner = null
      }
      if (!inner) return { '@type': url, value: raw }
      const json = decodeToJson(inner, Buffer.from(raw, 'base64'))
      if (WELL_KNOWN_JSON_TYPES.has(shortName(inner))) return { '@type': url, value: json }
      return { '@type': url, ...(json as { [key: string]: Json }) }
    }
    default:
      return obj as Json
  }
}
