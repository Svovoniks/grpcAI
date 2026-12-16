import type { GrpcCallRequest, HttpCallRequest, KeyValue, ResponseState, ServerConfig, TabState } from '@shared/types'
import { CUSTOM_OPERATION } from '@shared/types'
import { defaultGrpcBody, defaultHttpDraft, findMethod, findOperation, methodKey, serverLabel, type SchemaState } from './model'

type Call =
  | { kind: 'grpc'; request: Omit<GrpcCallRequest, 'callId'> }
  | { kind: 'http'; request: Omit<HttpCallRequest, 'callId'> }

export function prepareCall(tab: TabState, server?: ServerConfig, state?: SchemaState): Call | string {
  if (!server) return 'The tab has no server.'
  if (state?.status !== 'ready') return `${serverLabel(server)} has not loaded its services.`
  const { service, method } = tab
  if (!service || !method) return 'Pick a service and method first.'
  const { schema } = state
  const key = methodKey(service, method)
  const metadata = tab.metadata.filter((m) => m.enabled && m.key.trim()).map(({ key, value }) => ({ key, value }))
  if (server.kind === 'grpc' && schema.kind === 'grpc') {
    const info = findMethod(schema, service, method)
    if (!info) return `Method ${method} is not in ${service}.`
    const body = tab.drafts[key] ?? defaultGrpcBody(info)
    return { kind: 'grpc', request: { server, service, method, body, metadata } }
  }
  if (server.kind === 'http' && schema.kind === 'http') {
    const op = method === CUSTOM_OPERATION ? undefined : findOperation(schema, service, method)
    if (method !== CUSTOM_OPERATION && !op) return `Operation ${method} is not in ${service}.`
    const draft = tab.httpDrafts[key] ?? defaultHttpDraft(op)
    const pathParams: Record<string, string> = {}
    const query: KeyValue[] = []
    const headers = [...metadata]
    for (const p of op?.params ?? []) {
      const value = draft.params[p.name] ?? ''
      if (p.in === 'path') pathParams[p.name] = value
      else if (value !== '') (p.in === 'query' ? query : headers).push({ key: p.name, value })
    }
    const { method: verb, path, body } = draft
    return { kind: 'http', request: { server, method: verb, path, pathParams, query, headers, body } }
  }
  return 'The server and its loaded schema do not match; reload the server.'
}

// Use the same payload for dispatch and comparison, including defaults and enabled headers.
export function requestKey(tab: TabState, call: Call): string {
  const { server, ...request } = call.request
  return JSON.stringify([tab.id, tab.service, tab.method, { ...server, name: undefined }, request])
}

export function matchingResponse(tab: TabState, response?: ResponseState, server?: ServerConfig, schema?: SchemaState) {
  if (!response?.requestKey) return response
  if (schema?.status !== 'ready') return { ...response, requestKey: undefined }
  const call = prepareCall(tab, server, schema)
  return typeof call !== 'string' && requestKey(tab, call) === response.requestKey ? response : undefined
}

export function runStatus(response?: ResponseState) {
  if (!response) return 'Not run'
  if (response.running) return 'Running'
  const { end } = response
  if (!response.requestKey || !end) return 'Unverified'
  if (end.code < 0 && end.codeName === 'CLIENT_ERROR') return 'Not run'
  if (end.code < 0 || end.codeName === 'CANCELLED' || end.codeName === 'DEADLINE_EXCEEDED') return 'Unconfirmed'
  if (end.ok || end.code >= 100 || response.messages.length || response.headers.length || end.trailers.length) return 'Ran'
  // gRPC can synthesize a status locally without receiving anything from the server.
  return 'Unconfirmed'
}
