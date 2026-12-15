// Loads and caches schemas per server, and runs gRPC calls of every streaming kind.

import path from 'node:path'
import * as grpc from '@grpc/grpc-js'
import type { Root, Type } from 'protobufjs'
import type { CallEvent, GrpcCallRequest, GrpcSchema, GrpcServerConfig, GrpcValidateRequest, KeyValue } from '@shared/types'
import { deadlineFor, getClient, rawDeserialize, rawSerialize } from './client'
import { decodeToJson, encodeJson } from './protojson'
import { loadFromProtoFiles } from './protoFiles'
import { cleanDetails, loadViaReflection } from './reflection'
import { exportSchema } from './schema'

const roots = new Map<string, Root>()

export async function loadGrpcSchema(server: GrpcServerConfig): Promise<GrpcSchema> {
  if (server.schema.type === 'reflection') {
    const { root, warnings, services } = await loadViaReflection(server)
    roots.set(server.id, root)
    const exposed = new Set(services)
    return exportSchema(root, warnings, (s) => exposed.has(s.fullName.replace(/^\./, '')))
  }
  // With .proto files, list the services of the chosen files and not of their imports.
  const { root, warnings } = loadFromProtoFiles(server.schema.files, server.schema.importPaths)
  roots.set(server.id, root)
  const chosen = new Set(server.schema.files.map((f) => path.resolve(f)))
  return exportSchema(root, warnings, (s) => Boolean(s.filename) && chosen.has(path.resolve(s.filename!)))
}

async function rootFor(server: GrpcServerConfig): Promise<Root> {
  const cached = roots.get(server.id)
  if (cached) return cached
  await loadGrpcSchema(server)
  return roots.get(server.id)!
}

export function forgetSchema(serverId: string): void {
  roots.delete(serverId)
}

const STATUS_NAMES: Record<number, string> = Object.fromEntries(
  Object.entries(grpc.status)
    .filter(([, v]) => typeof v === 'number')
    .map(([k, v]) => [v as number, k])
)

function metadataEntries(md: grpc.Metadata | undefined): KeyValue[] {
  if (!md) return []
  const out: KeyValue[] = []
  for (const [key, values] of Object.entries(md.toJSON())) {
    for (const v of values) {
      out.push({ key, value: Buffer.isBuffer(v) ? v.toString('base64') : String(v) })
    }
  }
  return out
}

function buildMetadata(entries: KeyValue[]): grpc.Metadata {
  const md = new grpc.Metadata()
  for (const { key, value } of entries) {
    const k = key.trim().toLowerCase()
    if (!k) continue
    if (k.endsWith('-bin')) md.add(k, Buffer.from(value, 'base64'))
    else md.add(k, value)
  }
  return md
}

type Emit = (event: CallEvent) => void

const active = new Map<string, grpc.Call>()

export function cancelGrpcCall(callId: string): boolean {
  const call = active.get(callId)
  if (!call) return false
  call.cancel()
  return true
}

function encodeMessages(type: Type, body: string, many: boolean): Buffer[] {
  let parsed: unknown
  try {
    parsed = body.trim() ? JSON.parse(body) : many ? [] : {}
  } catch (e) {
    throw new Error(`Request is not valid JSON: ${(e as Error).message}`)
  }
  const list = many ? parsed : [parsed]
  if (!Array.isArray(list)) throw new Error('A client streaming request must be a JSON array of messages.')
  return list.map((m, i) => {
    try {
      return Buffer.from(encodeJson(type, m))
    } catch (e) {
      const prefix = many ? `message ${i + 1}: ` : ''
      throw new Error(`Invalid request, ${prefix}${(e as Error).message}`)
    }
  })
}

export async function validateGrpcRequest(req: GrpcValidateRequest): Promise<string | null> {
  try {
    const root = await rootFor(req.server)
    const method = root.lookupService(req.service).methods[req.method]
    if (!method) return `Method ${req.method} not found in ${req.service}`
    method.resolve()
    encodeMessages(method.resolvedRequestType!, req.body, Boolean(method.requestStream))
    return null
  } catch (e) {
    return (e as Error).message
  }
}

export async function startGrpcCall(req: GrpcCallRequest, emit: Emit): Promise<void> {
  const started = Date.now()
  const endWithError = (message: string) =>
    emit({
      callId: req.callId,
      type: 'end',
      ok: false,
      code: -1,
      codeName: 'CLIENT_ERROR',
      message,
      trailers: [],
      durationMs: Date.now() - started
    })

  let root: Root
  let requestType: Type
  let responseType: Type
  let clientStreaming: boolean
  let serverStreaming: boolean
  let payloads: Buffer[]
  let metadata: grpc.Metadata
  try {
    metadata = buildMetadata(req.metadata)
    root = await rootFor(req.server)
    const service = root.lookupService(req.service)
    const method = service.methods[req.method]
    if (!method) throw new Error(`Method ${req.method} not found in ${req.service}`)
    method.resolve()
    requestType = method.resolvedRequestType!
    responseType = method.resolvedResponseType!
    clientStreaming = Boolean(method.requestStream)
    serverStreaming = Boolean(method.responseStream)
    payloads = encodeMessages(requestType, req.body, clientStreaming)
  } catch (e) {
    endWithError((e as Error).message)
    return
  }

  let client: grpc.Client
  try {
    client = getClient(req.server)
  } catch (e) {
    endWithError(`Could not create connection: ${(e as Error).message}`)
    return
  }

  const path = `/${req.service}/${req.method}`
  const options: grpc.CallOptions = { deadline: deadlineFor(req.server) }

  const sendMessage = (data: Buffer) => {
    let body: string
    try {
      body = JSON.stringify(decodeToJson(responseType, data), null, 2)
    } catch (e) {
      body = JSON.stringify({ decode_error: (e as Error).message, raw_base64: data.toString('base64') }, null, 2)
    }
    emit({ callId: req.callId, type: 'message', body, at: Date.now() })
  }

  const finish = (status: grpc.StatusObject) => {
    active.delete(req.callId)
    emit({
      callId: req.callId,
      type: 'end',
      ok: status.code === grpc.status.OK,
      code: status.code,
      codeName: STATUS_NAMES[status.code] ?? String(status.code),
      message: status.code === grpc.status.OK ? undefined : cleanDetails(status.details) || undefined,
      trailers: metadataEntries(status.metadata),
      durationMs: Date.now() - started
    })
  }

  const onHeaders = (md: grpc.Metadata) => emit({ callId: req.callId, type: 'headers', entries: metadataEntries(md) })

  if (!serverStreaming) {
    // For single response calls the callback and the status event can arrive in
    // either order; wait for both so the message is always reported before the end.
    let response: Buffer | null = null
    let status: grpc.StatusObject | null = null
    let callbackDone = false
    const maybeFinish = () => {
      if (!callbackDone || !status) return
      if (response) sendMessage(response)
      finish(status)
    }
    const callback: grpc.requestCallback<Buffer> = (err, value) => {
      callbackDone = true
      if (!err && value) response = value
      maybeFinish()
    }
    let call: grpc.ClientUnaryCall | grpc.ClientWritableStream<Buffer>
    if (clientStreaming) {
      const stream = client.makeClientStreamRequest(path, rawSerialize, rawDeserialize, metadata, options, callback)
      for (const p of payloads) stream.write(p)
      stream.end()
      call = stream
    } else {
      call = client.makeUnaryRequest(path, rawSerialize, rawDeserialize, payloads[0], metadata, options, callback)
    }
    active.set(req.callId, call)
    call.on('metadata', onHeaders)
    call.on('status', (s: grpc.StatusObject) => {
      status = s
      maybeFinish()
    })
    return
  }

  let stream: grpc.ClientReadableStream<Buffer> | grpc.ClientDuplexStream<Buffer, Buffer>
  if (clientStreaming) {
    const duplex = client.makeBidiStreamRequest(path, rawSerialize, rawDeserialize, metadata, options)
    for (const p of payloads) duplex.write(p)
    duplex.end()
    stream = duplex
  } else {
    stream = client.makeServerStreamRequest(path, rawSerialize, rawDeserialize, payloads[0], metadata, options)
  }
  active.set(req.callId, stream)
  stream.on('metadata', onHeaders)
  stream.on('data', sendMessage)
  // Errors are reported through the status event; the listener keeps them from being thrown.
  stream.on('error', () => undefined)
  stream.on('status', finish)
}
