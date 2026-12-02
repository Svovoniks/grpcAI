// Loads service definitions from a server using gRPC server reflection.

import * as grpc from '@grpc/grpc-js'
import protobuf from 'protobufjs'
import type { Root } from 'protobufjs'
import descriptor from 'protobufjs/ext/descriptor'
import type { GrpcServerConfig } from '@shared/types'
import { deadlineFor, getClient, rawDeserialize, rawSerialize } from './client'

// The v1 and v1alpha protocols share message layouts, only the package differs.
const REFLECTION_PROTO = `
syntax = "proto3";
package reflection;
message ServerReflectionRequest {
  string host = 1;
  oneof message_request {
    string file_by_filename = 3;
    string file_containing_symbol = 4;
    string list_services = 7;
  }
}
message ServerReflectionResponse {
  string valid_host = 1;
  oneof message_response {
    FileDescriptorResponse file_descriptor_response = 4;
    ListServiceResponse list_services_response = 6;
    ErrorResponse error_response = 7;
  }
}
message FileDescriptorResponse { repeated bytes file_descriptor_proto = 1; }
message ListServiceResponse { repeated ServiceResponse service = 1; }
message ServiceResponse { string name = 1; }
message ErrorResponse { int32 error_code = 1; string error_message = 2; }
`

const reflectionRoot = protobuf.parse(REFLECTION_PROTO, { keepCase: true }).root
const RequestType = reflectionRoot.lookupType('reflection.ServerReflectionRequest')
const ResponseType = reflectionRoot.lookupType('reflection.ServerReflectionResponse')

const PATHS = [
  '/grpc.reflection.v1.ServerReflection/ServerReflectionInfo',
  '/grpc.reflection.v1alpha.ServerReflection/ServerReflectionInfo'
]

interface ReflectionResponse {
  file_descriptor_response?: { file_descriptor_proto: Uint8Array[] }
  list_services_response?: { service: { name: string }[] }
  error_response?: { error_code: number; error_message: string }
}

interface MessageDescriptorLike {
  name: string
  nestedType?: MessageDescriptorLike[]
  options?: { mapEntry?: boolean }
}

interface FileDescriptorLike {
  name: string
  package?: string
  dependency?: string[]
  messageType?: MessageDescriptorLike[]
}

// Full names (with leading dot) of the synthetic *Entry messages behind map fields.
function mapEntryNames(files: FileDescriptorLike[]): Set<string> {
  const names = new Set<string>()
  const visit = (messages: MessageDescriptorLike[] | undefined, prefix: string) => {
    for (const m of messages ?? []) {
      const name = `${prefix}.${m.name}`
      if (m.options?.mapEntry) names.add(name)
      visit(m.nestedType, name)
    }
  }
  for (const f of files) visit(f.messageType, f.package ? `.${f.package}` : '')
  return names
}

// Root.fromDescriptor leaves map fields as repeated *Entry messages, so turn them
// back into real map fields. Fields are re-added in their original order; removing
// and re-adding a field keeps its oneof membership.
function restoreMapFields(root: Root, entries: Set<string>): void {
  if (!entries.size) return
  const visit = (ns: protobuf.Namespace) => {
    for (const obj of ns.nestedArray) {
      if (obj instanceof protobuf.Type) {
        const type = obj as protobuf.Type
        const original = [...type.fieldsArray]
        const replacements = new Map<protobuf.Field, protobuf.Field>()
        for (const field of original) {
          if (!field.repeated) continue
          field.resolve()
          const entry = field.resolvedType
          if (!(entry instanceof protobuf.Type) || !entries.has(entry.fullName)) continue
          const key = entry.fieldsById[1]
          const value = entry.fieldsById[2]
          if (!key || !value) continue
          value.resolve()
          const valueType = value.resolvedType ? value.resolvedType.fullName : value.type
          const mapField = new protobuf.MapField(field.name, field.id, key.type, valueType, field.options, field.comment ?? undefined)
          replacements.set(field, mapField as unknown as protobuf.Field)
        }
        if (replacements.size) {
          for (const field of original) type.remove(field)
          for (const field of original) type.add(replacements.get(field) ?? field)
        }
      }
      if (obj instanceof protobuf.Namespace) visit(obj as protobuf.Namespace)
    }
  }
  visit(root)
}

// grpc-js appends an empty "Resolution note:" to connection errors.
export function cleanDetails(details: string): string {
  return details.replace(/\s*Resolution note:\s*$/, '')
}

class ReflectionError extends Error {
  constructor(
    message: string,
    readonly code?: number
  ) {
    super(message)
  }
}

// Request/response session over one bidirectional reflection stream.
class ReflectionSession {
  private pending: { resolve: (r: ReflectionResponse) => void; reject: (e: Error) => void }[] = []
  private failure: Error | null = null
  private readonly call: grpc.ClientDuplexStream<Buffer, Buffer>

  constructor(client: grpc.Client, path: string, server: GrpcServerConfig) {
    this.call = client.makeBidiStreamRequest(path, rawSerialize, rawDeserialize, new grpc.Metadata(), {
      deadline: deadlineFor({ ...server, timeoutMs: Math.max(server.timeoutMs, 15000) })
    })
    this.call.on('data', (data: Buffer) => {
      const next = this.pending.shift()
      if (!next) return
      try {
        const decoded = ResponseType.toObject(ResponseType.decode(data), { arrays: true }) as ReflectionResponse
        next.resolve(decoded)
      } catch (e) {
        next.reject(e as Error)
      }
    })
    this.call.on('error', (err: grpc.ServiceError) => this.fail(new ReflectionError(cleanDetails(err.details || err.message), err.code)))
    this.call.on('end', () => this.fail(new ReflectionError('reflection stream closed by server')))
  }

  private fail(err: Error): void {
    this.failure ??= err
    for (const p of this.pending.splice(0)) p.reject(err)
  }

  request(body: Record<string, string>): Promise<ReflectionResponse> {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject })
      this.call.write(Buffer.from(RequestType.encode(RequestType.fromObject({ host: '', ...body })).finish()))
    })
  }

  close(): void {
    this.call.end()
    this.call.cancel()
  }
}

function checkError(res: ReflectionResponse): void {
  if (res.error_response) {
    throw new ReflectionError(res.error_response.error_message || 'reflection error', res.error_response.error_code)
  }
}

async function collect(session: ReflectionSession): Promise<{ files: Uint8Array[]; warnings: string[]; services: string[] }> {
  const list = await session.request({ list_services: '*' })
  checkError(list)
  const services = (list.list_services_response?.service ?? [])
    .map((s) => s.name)
    .filter((n) => !n.startsWith('grpc.reflection.'))

  const files = new Map<string, Uint8Array>()
  const warnings: string[] = []
  const wanted: string[] = []

  const addFiles = (res: ReflectionResponse) => {
    for (const bytes of res.file_descriptor_response?.file_descriptor_proto ?? []) {
      const fd = descriptor.FileDescriptorProto.decode(bytes) as unknown as FileDescriptorLike
      if (files.has(fd.name)) continue
      files.set(fd.name, bytes)
      for (const dep of fd.dependency ?? []) if (!files.has(dep)) wanted.push(dep)
    }
  }

  for (const service of services) {
    try {
      const res = await session.request({ file_containing_symbol: service })
      checkError(res)
      addFiles(res)
    } catch (e) {
      warnings.push(`Could not load ${service}: ${(e as Error).message}`)
    }
  }

  while (wanted.length) {
    const name = wanted.shift()!
    if (files.has(name)) continue
    try {
      const res = await session.request({ file_by_filename: name })
      checkError(res)
      addFiles(res)
    } catch (e) {
      warnings.push(`Could not load dependency ${name}: ${(e as Error).message}`)
      files.set(name, new Uint8Array())
    }
  }

  return { files: [...files.values()].filter((b) => b.length > 0), warnings, services }
}

// services holds the full names the server reports as exposed.
export async function loadViaReflection(
  server: GrpcServerConfig
): Promise<{ root: Root; warnings: string[]; services: string[] }> {
  const client = getClient(server)
  let lastError: Error | null = null
  for (const path of PATHS) {
    const session = new ReflectionSession(client, path, server)
    try {
      const { files, warnings, services } = await collect(session)
      const decoded = files.map((b) => descriptor.FileDescriptorProto.decode(b))
      const set = descriptor.FileDescriptorSet.fromObject({ file: decoded })
      const root = (protobuf.Root as unknown as { fromDescriptor(d: unknown): Root }).fromDescriptor(set)
      restoreMapFields(root, mapEntryNames(decoded as unknown as FileDescriptorLike[]))
      root.resolveAll()
      return { root, warnings, services }
    } catch (e) {
      lastError = e as Error
      // Only fall back to the older protocol when the newer one is missing.
      if ((e as ReflectionError).code !== grpc.status.UNIMPLEMENTED) break
    } finally {
      session.close()
    }
  }
  const code = (lastError as ReflectionError | null)?.code
  if (code === grpc.status.UNIMPLEMENTED) {
    throw new Error('The server does not support gRPC reflection. Add the server with .proto files instead.')
  }
  throw new Error(`Reflection failed: ${lastError?.message ?? 'unknown error'}`)
}
