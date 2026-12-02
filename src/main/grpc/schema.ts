// Converts a protobufjs Root into the serializable GrpcSchema used by the renderer.

import protobuf from 'protobufjs'
import type { Field, Namespace, ReflectionObject, Root, Type as TypeT } from 'protobufjs'
import type { EnumInfo, FieldInfo, GrpcSchema, MessageInfo, ScalarType, ServiceInfo } from '@shared/types'
import { SCALAR_TYPES } from '@shared/types'

const { Type, Enum, Service, Namespace: NamespaceCtor } = protobuf

function strip(name: string): string {
  return name.replace(/^\./, '')
}

// proto3 optional fields live in a synthetic oneof named after the field.
export function isSyntheticOneof(field: Field): boolean {
  const oneof = field.partOf
  if (!oneof) return false
  if (field.options?.proto3_optional) return true
  return oneof.oneof.length === 1 && oneof.name === `_${field.name}`
}

function fieldInfo(field: Field): FieldInfo {
  field.resolve()
  const rt = field.resolvedType
  const info: FieldInfo = {
    name: field.name,
    number: field.id,
    kind: rt instanceof Type ? 'message' : rt instanceof Enum ? 'enum' : 'scalar',
    repeated: field.repeated && !field.map,
    optional: isSyntheticOneof(field)
  }
  if (rt) info.typeName = strip(rt.fullName)
  else info.scalar = field.type as ScalarType
  if (field.map) {
    const keyType = (field as unknown as protobuf.MapField).keyType
    info.mapKey = (SCALAR_TYPES as readonly string[]).includes(keyType) ? (keyType as ScalarType) : 'string'
  }
  if (field.partOf && !info.optional) info.oneof = field.partOf.name
  if (field.comment) info.comment = field.comment
  return info
}

function messageInfo(type: TypeT): MessageInfo {
  return {
    fullName: strip(type.fullName),
    fields: type.fieldsArray.map(fieldInfo),
    oneofs: type.oneofsArray.filter((o) => !o.fieldsArray.every(isSyntheticOneof)).map((o) => o.name)
  }
}

function walk(ns: Namespace, visit: (obj: ReflectionObject) => void): void {
  for (const obj of ns.nestedArray) {
    visit(obj)
    if (obj instanceof NamespaceCtor) walk(obj as Namespace, visit)
  }
}

// include decides which services are listed: dependency files often declare
// services that the server itself does not expose.
export function exportSchema(
  root: Root,
  warnings: string[] = [],
  include?: (service: protobuf.Service) => boolean
): GrpcSchema {
  root.resolveAll()
  const services: ServiceInfo[] = []
  const messages: Record<string, MessageInfo> = {}
  const enums: Record<string, EnumInfo> = {}

  walk(root, (obj) => {
    if (obj instanceof Type) {
      const t = obj as TypeT
      messages[strip(t.fullName)] = messageInfo(t)
    } else if (obj instanceof Enum) {
      const e = obj as protobuf.Enum
      enums[strip(e.fullName)] = {
        fullName: strip(e.fullName),
        values: Object.entries(e.values).map(([name, number]) => ({ name, number }))
      }
    } else if (obj instanceof Service) {
      const s = obj as protobuf.Service
      const fullName = strip(s.fullName)
      if (fullName.startsWith('grpc.reflection.') || (include && !include(s))) return
      services.push({
        name: s.name,
        fullName,
        methods: s.methodsArray.map((m) => {
          m.resolve()
          return {
            name: m.name,
            requestType: strip(m.resolvedRequestType?.fullName ?? m.requestType),
            responseType: strip(m.resolvedResponseType?.fullName ?? m.responseType),
            clientStreaming: Boolean(m.requestStream),
            serverStreaming: Boolean(m.responseStream),
            ...(m.comment ? { comment: m.comment } : {})
          }
        })
      })
    }
  })

  services.sort((a, b) => a.fullName.localeCompare(b.fullName))
  return { kind: 'grpc', services, messages, enums, warnings }
}
