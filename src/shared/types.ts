// Types shared by the main process, the preload bridge and the renderer.
// Everything here must survive structured cloning over IPC.

import type { AppInfo, Settings, UpdateInfo, UpdateProgress } from './settings'

export type ScalarType =
  | 'double'
  | 'float'
  | 'int32'
  | 'int64'
  | 'uint32'
  | 'uint64'
  | 'sint32'
  | 'sint64'
  | 'fixed32'
  | 'fixed64'
  | 'sfixed32'
  | 'sfixed64'
  | 'bool'
  | 'string'
  | 'bytes'

export const SCALAR_TYPES: readonly ScalarType[] = [
  'double',
  'float',
  'int32',
  'int64',
  'uint32',
  'uint64',
  'sint32',
  'sint64',
  'fixed32',
  'fixed64',
  'sfixed32',
  'sfixed64',
  'bool',
  'string',
  'bytes'
]

// ---------- servers ----------

export interface TlsConfig {
  enabled: boolean
  caPath?: string
  certPath?: string
  keyPath?: string
  skipHostnameCheck?: boolean
  authority?: string
}

export type GrpcSchemaSource =
  | { type: 'reflection' }
  | { type: 'proto'; files: string[]; importPaths: string[] }

export interface GrpcServerConfig {
  id: string
  kind: 'grpc'
  name: string
  address: string
  tls: TlsConfig
  schema: GrpcSchemaSource
  timeoutMs: number
}

export interface HttpServerConfig {
  id: string
  kind: 'http'
  name: string
  baseUrl: string
  // URL or local path of an OpenAPI or Swagger document, optional.
  spec?: string
  timeoutMs: number
}

export type ServerConfig = GrpcServerConfig | HttpServerConfig

// ---------- gRPC schema ----------

export interface FieldInfo {
  name: string
  number: number
  kind: 'scalar' | 'enum' | 'message'
  scalar?: ScalarType
  // Full name without leading dot for enum and message fields.
  typeName?: string
  repeated: boolean
  // Present for map fields; kind, scalar and typeName then describe the value.
  mapKey?: ScalarType
  // Name of a real (non synthetic) oneof this field belongs to.
  oneof?: string
  // proto3 optional: the field has presence and may be left unset.
  optional: boolean
  comment?: string
}

export interface MessageInfo {
  fullName: string
  fields: FieldInfo[]
  oneofs: string[]
}

export interface EnumInfo {
  fullName: string
  values: { name: string; number: number }[]
}

export interface MethodInfo {
  name: string
  requestType: string
  responseType: string
  clientStreaming: boolean
  serverStreaming: boolean
  comment?: string
}

export interface ServiceInfo {
  name: string
  fullName: string
  methods: MethodInfo[]
}

export interface GrpcSchema {
  kind: 'grpc'
  services: ServiceInfo[]
  messages: Record<string, MessageInfo>
  enums: Record<string, EnumInfo>
  warnings: string[]
}

// ---------- HTTP schema ----------

export interface HttpParam {
  name: string
  in: 'path' | 'query' | 'header'
  required: boolean
  description?: string
}

export interface HttpOperation {
  id: string
  method: string
  path: string
  summary?: string
  params: HttpParam[]
  // Pretty printed example body generated from the spec, if any.
  bodyTemplate?: string
}

export interface HttpGroup {
  name: string
  operations: HttpOperation[]
}

export interface HttpSchema {
  kind: 'http'
  groups: HttpGroup[]
  warnings: string[]
}

export type ServerSchema = GrpcSchema | HttpSchema

export type SchemaResult = { ok: true; schema: ServerSchema } | { ok: false; error: string }

// ---------- requests and calls ----------

export interface KeyValue {
  key: string
  value: string
}

export interface MetadataEntry extends KeyValue {
  enabled: boolean
}

export interface GrpcCallRequest {
  callId: string
  server: GrpcServerConfig
  service: string
  method: string
  // JSON text: one message, or an array of messages for client streaming methods.
  body: string
  metadata: KeyValue[]
}

export interface HttpCallRequest {
  callId: string
  server: HttpServerConfig
  method: string
  path: string
  // Values for path and query parameters, keyed by parameter name.
  pathParams: Record<string, string>
  query: KeyValue[]
  headers: KeyValue[]
  body?: string
}

export type CallEvent =
  | { callId: string; type: 'headers'; entries: KeyValue[] }
  | { callId: string; type: 'message'; body: string; at: number }
  | {
      callId: string
      type: 'end'
      ok: boolean
      // gRPC status code, or HTTP status code. -1 for local failures.
      code: number
      codeName: string
      message?: string
      trailers: KeyValue[]
      durationMs: number
    }

// ---------- workspace persisted on disk ----------

export interface HttpDraft {
  method: string
  path: string
  params: Record<string, string>
  body: string
}

export function httpBody({ method, body }: Pick<HttpCallRequest, 'method' | 'body'>): string | undefined {
  return method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD' && body?.trim() ? body : undefined
}

export interface CallMessage {
  body: string
  at: number
}

export interface ResponseState {
  // Kept in memory for calls dispatched during this app session.
  requestKey?: string
  callId: string
  running: boolean
  startedAt: number
  headers: KeyValue[]
  messages: CallMessage[]
  end?: {
    ok: boolean
    code: number
    codeName: string
    message?: string
    trailers: KeyValue[]
    durationMs: number
  }
}

export interface AgentPage {
  id: string
  title: string
  html: string
  tabIds: string[]
  updatedAt: number
}

export interface TabState {
  id: string
  serverId?: string
  service?: string
  // gRPC method name, or HTTP operation id. CUSTOM_OPERATION for free form HTTP.
  method?: string
  // Request JSON text per gRPC method key (service/method).
  drafts: Record<string, string>
  // HTTP request per operation key.
  httpDrafts: Record<string, HttpDraft>
  metadata: MetadataEntry[]
  view: 'form' | 'json'
  // Custom tab name; the method name is shown when empty.
  title?: string
  description?: string
  // Set when an agent created the tab through MCP.
  createdBy?: 'agent'
  // An agent can also fill a tab originally opened by the user.
  agentPrepared?: boolean
  hidden?: boolean
}

export interface UiState {
  pagesOpen?: boolean
  pageId?: string
  sidebarCollapsed?: boolean
  notesExpanded?: boolean
  // Share of the request pane in the request/response split, between 0 and 1.
  splitRatio?: number
}

export interface Workspace {
  version: 1
  servers: ServerConfig[]
  tabs: TabState[]
  pages: AgentPage[]
  responses?: Record<string, ResponseState>
  activeTabId?: string
  ui?: UiState
}

export const CUSTOM_OPERATION = '__custom__'

// A tool call from an MCP client, forwarded by the main process to the renderer.
export interface AgentRequest {
  id: string
  tool: string
  args: Record<string, unknown>
}

export interface AgentResponse {
  id: string
  ok: boolean
  result?: unknown
  error?: string
}

export interface GrpcValidateRequest {
  server: GrpcServerConfig
  service: string
  method: string
  body: string
}

// Server changes queued from the grpcai command line tool.
export type InboxCommand = { action: 'add'; server: ServerConfig } | { action: 'remove'; match: string }

export interface FilePickOptions {
  title?: string
  multiple?: boolean
  extensions?: string[]
  directory?: boolean
}

export interface GrpcAiApi {
  loadSettings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<Settings>
  appInfo(): Promise<AppInfo>
  copyText(text: string): Promise<void>
  openDataDir(): Promise<void>
  // Resolves with null when this is the latest version; rejects when the check fails.
  checkForUpdate(): Promise<UpdateInfo | null>
  // Downloads the update found by the last check; it installs on restart.
  installUpdate(): Promise<void>
  onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void
  onUpdateError(listener: (message: string) => void): () => void
  restartToUpdate(): Promise<void>
  loadWorkspace(): Promise<Workspace>
  saveWorkspace(ws: Workspace): Promise<void>
  loadSchema(server: ServerConfig): Promise<SchemaResult>
  startGrpcCall(req: GrpcCallRequest): Promise<void>
  startHttpCall(req: HttpCallRequest): Promise<void>
  cancelCall(callId: string): Promise<void>
  onCallEvent(listener: (event: CallEvent) => void): () => void
  onMenuCommand(listener: (command: string) => void): () => void
  // Tells the main process the workspace is loaded and queued CLI commands can be applied.
  inboxReady(): Promise<void>
  onInboxCommand(listener: (command: InboxCommand) => void): () => void
  onAgentRequest(listener: (request: AgentRequest) => void): () => void
  respondAgent(response: AgentResponse): Promise<void>
  // Checks a request against the method's message type; returns an error or null.
  validateGrpcRequest(req: GrpcValidateRequest): Promise<string | null>
  pickPaths(options: FilePickOptions): Promise<string[]>
}
