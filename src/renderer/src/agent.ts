// MCP tool implementations. They run in the renderer because it owns the
// workspace, the open tabs and the call results.

import type {
  AgentPage,
  GrpcSchema,
  GrpcServerConfig,
  HttpDraft,
  HttpSchema,
  MetadataEntry,
  ServerConfig,
  ServerSchema,
  ServiceInfo,
  TabState,
  Workspace
} from '@shared/types'
import { CUSTOM_OPERATION, httpBody } from '@shared/types'
import { describeMethod, methodKind } from '@shared/describe'
import type { Settings } from '@shared/settings'
import type { ResponseState, SchemaState } from './model'
import { defaultGrpcBody, defaultHttpDraft, findMethod, findOperation, methodKey, newId, newTab, serverLabel, tabTitle } from './model'
import { linkedTabs } from './pages'
import { runStatus } from './requests'

export interface AgentContext {
  getWorkspace(): Workspace
  getSettings(): Settings
  getSchema(serverId: string): SchemaState | undefined
  loadSchema(server: ServerConfig): Promise<SchemaState>
  getResponse(tabId: string): ResponseState | undefined
  // Adds the server, or replaces the one with the same id.
  saveServer(server: ServerConfig): void
  // Adds the tab, or replaces the one with the same id.
  putTab(tab: TabState, focus: boolean): void
  putPage(page: AgentPage, focus: boolean): void
  openTab(tabId: string): void
  closeTab(tabId: string): void
  // Starts the tab's request; returns an error message when it cannot start.
  startCall(tab: TabState): string | null
}

export class ToolError extends Error {}

function fail(message: string): never {
  throw new ToolError(message)
}

type Args = Record<string, unknown>

function optString(args: Args, key: string): string | undefined {
  const v = args[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') fail(`"${key}" must be a string`)
  return v
}

function reqString(args: Args, key: string): string {
  const v = optString(args, key)
  if (!v?.trim()) fail(`"${key}" is required`)
  return v.trim()
}

function optBool(args: Args, key: string): boolean | undefined {
  const v = args[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'boolean') fail(`"${key}" must be true or false`)
  return v
}

function optNumber(args: Args, key: string): number | undefined {
  const v = args[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail(`"${key}" must be a non negative number`)
  return v
}

function optStringList(args: Args, key: string): string[] {
  const v = args[key]
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) fail(`"${key}" must be a list of strings`)
  return v as string[]
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function address(server: ServerConfig): string {
  return server.kind === 'grpc' ? server.address : server.baseUrl
}

function targetKey(server: ServerConfig): string {
  return address(server).trim().toLowerCase().replace(/\/+$/, '')
}

// ---------- lookups ----------

function findServer(ws: Workspace, ref: string): ServerConfig {
  const lower = ref.toLowerCase()
  const match =
    ws.servers.find((s) => s.id === ref) ??
    ws.servers.find((s) => s.name === ref || address(s) === ref) ??
    ws.servers.find((s) => s.name.toLowerCase() === lower || address(s).toLowerCase() === lower)
  if (match) return match
  const known = ws.servers.map((s) => `"${serverLabel(s)}"`).join(', ')
  fail(`No server "${ref}". ${known ? `Known servers: ${known}.` : 'No servers yet; use add_server.'}`)
}

async function readySchema(ctx: AgentContext, server: ServerConfig): Promise<ServerSchema> {
  let state = ctx.getSchema(server.id)
  if (!state) state = await ctx.loadSchema(server)
  const deadline = Date.now() + 60_000
  while (state?.status === 'loading' && Date.now() < deadline) {
    await sleep(200)
    state = ctx.getSchema(server.id)
  }
  if (!state || state.status === 'loading') fail(`${serverLabel(server)} is still loading its services; try again shortly.`)
  if (state.status === 'error') fail(`${serverLabel(server)} failed to load its services: ${state.error}`)
  return state.schema
}

function findGrpcService(schema: GrpcSchema, ref: string): ServiceInfo {
  const exact = schema.services.find((s) => s.fullName === ref)
  if (exact) return exact
  const lower = ref.toLowerCase()
  const matches = schema.services.filter((s) => s.name.toLowerCase() === lower || s.fullName.toLowerCase() === lower)
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) fail(`"${ref}" is ambiguous: ${matches.map((s) => s.fullName).join(', ')}`)
  fail(`No service "${ref}". Services: ${schema.services.map((s) => s.fullName).join(', ') || 'none'}.`)
}

function findGrpcMethod(service: ServiceInfo, ref: string) {
  const method =
    service.methods.find((m) => m.name === ref) ?? service.methods.find((m) => m.name.toLowerCase() === ref.toLowerCase())
  if (method) return method
  fail(`No method "${ref}" in ${service.fullName}. Use list_methods to see them.`)
}

function isCustom(ref?: string): boolean {
  return ref === CUSTOM_OPERATION || ref?.toLowerCase() === 'custom'
}

// customRequest: a free form request does not need a group, any one will do.
function findHttpGroup(schema: HttpSchema, ref?: string, customRequest = false): string {
  if (!schema.groups.length) return CUSTOM_OPERATION
  if (!ref && customRequest) return schema.groups[0].name
  if (!ref) fail(`"service" is required: one of ${schema.groups.map((g) => `"${g.name}"`).join(', ')}`)
  if (ref === CUSTOM_OPERATION || ref.toLowerCase() === 'custom') return schema.groups[0].name
  const group = schema.groups.find((g) => g.name === ref) ?? schema.groups.find((g) => g.name.toLowerCase() === ref.toLowerCase())
  if (!group) fail(`No operation group "${ref}". Groups: ${schema.groups.map((g) => g.name).join(', ')}.`)
  return group.name
}

function findHttpOperation(schema: HttpSchema, group: string, ref?: string): string {
  if (!ref || ref.toLowerCase() === 'custom' || ref === CUSTOM_OPERATION) return CUSTOM_OPERATION
  const ops = schema.groups.find((g) => g.name === group)?.operations ?? []
  const op = ops.find((o) => o.id === ref) ?? ops.find((o) => `${o.method} ${o.path}`.toLowerCase() === ref.toLowerCase())
  if (!op) fail(`No operation "${ref}" in ${group}. Use list_methods, or pass "custom" for a free form request.`)
  return op.id
}

function findTab(ws: Workspace, ref: string): TabState {
  const tab = ref === 'active' ? ws.tabs.find((t) => t.id === ws.activeTabId) : ws.tabs.find((t) => t.id === ref)
  if (!tab) fail(`No tab "${ref}". Use list_tabs to see open tabs.`)
  return tab
}

// ---------- views ----------

function parseMaybeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function pairs(entries: { key: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { key, value } of entries) out[key] = key in out ? `${out[key]}, ${value}` : value
  return out
}

function resultView(resp: ResponseState | undefined, maxMessages: number, maxChars = 40_000) {
  if (!resp) return null
  const messages: unknown[] = []
  let chars = 0
  let truncated = false
  for (const m of resp.messages) {
    if (messages.length >= maxMessages || chars + m.body.length > maxChars) {
      truncated = true
      break
    }
    chars += m.body.length
    messages.push(parseMaybeJson(m.body))
  }
  const end = resp.end
  return {
    status: resp.running ? 'running' : end?.ok ? 'ok' : 'error',
    ...(end
      ? {
          code: end.code,
          code_name: end.codeName,
          ...(end.message && !end.ok ? { error_message: end.message } : {}),
          duration_ms: end.durationMs
        }
      : {}),
    message_count: resp.messages.length,
    messages,
    ...(truncated ? { messages_truncated: `showing ${messages.length} of ${resp.messages.length}` } : {}),
    headers: pairs(resp.headers),
    trailers: pairs(end?.trailers ?? [])
  }
}

function tabSummary(ctx: AgentContext, tab: TabState) {
  const ws = ctx.getWorkspace()
  const server = ws.servers.find((s) => s.id === tab.serverId)
  const resp = ctx.getResponse(tab.id)
  return {
    tab: tab.id,
    hidden: Boolean(tab.hidden),
    link: `grpcai://tabs/${tab.id}`,
    open_link: `grpcai://requests/${tab.id}`,
    run_link: `grpcai://run/${tab.id}`,
    title: tabTitle(tab, server),
    ...(tab.description ? { description: tab.description } : {}),
    server: server ? serverLabel(server) : null,
    server_id: server?.id ?? null,
    service: tab.service ?? null,
    method: tab.method === CUSTOM_OPERATION ? 'custom' : (tab.method ?? null),
    active: ws.activeTabId === tab.id,
    created_by: tab.createdBy ?? 'user',
    run_status: runStatus(resp),
    last_run: resp
      ? {
          status: resp.running ? 'running' : resp.end?.ok ? 'ok' : 'error',
          code_name: resp.end?.codeName ?? null,
          duration_ms: resp.end?.durationMs ?? null,
          message_count: resp.messages.length
        }
      : null
  }
}

export function requestView(ctx: AgentContext, tab: TabState) {
  if (!tab.serverId || !tab.service || !tab.method) return null
  const server = ctx.getWorkspace().servers.find((s) => s.id === tab.serverId)
  const key = methodKey(tab.service, tab.method)
  if (server?.kind === 'http') {
    const state = ctx.getSchema(server.id)
    const op = state?.status === 'ready' && state.schema.kind === 'http' ? findOperation(state.schema, tab.service, tab.method) : undefined
    const draft = tab.httpDrafts[key] ?? defaultHttpDraft(op)
    return { method: draft.method, path: draft.path, params: draft.params, body: httpBody(draft) ? parseMaybeJson(draft.body) : null }
  }
  const state = ctx.getSchema(tab.serverId)
  const method = state?.status === 'ready' && state.schema.kind === 'grpc' ? findMethod(state.schema, tab.service, tab.method) : undefined
  return parseMaybeJson(tab.drafts[key] ?? (method ? defaultGrpcBody(method) : '{}'))
}

function metadataView(tab: TabState): Record<string, string> {
  return pairs(tab.metadata.filter((m) => m.enabled && m.key))
}

// ---------- tools ----------

function serverView(ctx: AgentContext, server: ServerConfig) {
  const state = ctx.getSchema(server.id)
  const base = {
    id: server.id,
    name: serverLabel(server),
    kind: server.kind,
    address: address(server),
    ...(server.kind === 'grpc'
      ? { tls: server.tls.enabled, source: server.schema.type === 'proto' ? 'proto files' : 'reflection' }
      : { spec: server.spec ?? null }),
    status: state?.status ?? 'not loaded'
  }
  if (state?.status === 'error') return { ...base, error: state.error }
  if (state?.status === 'ready') {
    return state.schema.kind === 'grpc'
      ? { ...base, services: state.schema.services.map((s) => s.fullName) }
      : { ...base, groups: state.schema.groups.map((g) => g.name) }
  }
  return base
}

function buildServer(args: Args, defaultTimeoutSecs: number): ServerConfig {
  const target = reqString(args, 'address')
  const name = optString(args, 'name') ?? ''
  const timeoutSeconds = optNumber(args, 'timeout_seconds') ?? defaultTimeoutSecs
  const timeoutMs = Math.round(timeoutSeconds * 1000)
  const absolute = (p: string, key: string) => {
    if (!p.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(p)) fail(`"${key}" paths must be absolute, got "${p}"`)
    return p
  }
  const isHttp = optBool(args, 'http') ?? /^https?:\/\//i.test(target)
  if (isHttp) {
    const spec = optString(args, 'spec')
    return {
      id: newId(),
      kind: 'http',
      name,
      baseUrl: target,
      ...(spec ? { spec: /^https?:\/\//i.test(spec) ? spec : absolute(spec, 'spec') } : {}),
      timeoutMs
    }
  }
  if (!/^[^\s/]+:\d+$/.test(target.replace(/^[a-z]+:\/\//i, ''))) fail(`"${target}" does not look like host:port`)
  const files = optStringList(args, 'proto_files').map((f) => absolute(f, 'proto_files'))
  const importPaths = optStringList(args, 'import_paths').map((f) => absolute(f, 'import_paths'))
  const server: GrpcServerConfig = {
    id: newId(),
    kind: 'grpc',
    name,
    address: target,
    tls: { enabled: optBool(args, 'tls') ?? false },
    schema: files.length ? { type: 'proto', files, importPaths } : { type: 'reflection' },
    timeoutMs
  }
  const ca = optString(args, 'ca_file')
  const cert = optString(args, 'cert_file')
  const key = optString(args, 'key_file')
  if (ca) server.tls.caPath = absolute(ca, 'ca_file')
  if (cert) server.tls.certPath = absolute(cert, 'cert_file')
  if (key) server.tls.keyPath = absolute(key, 'key_file')
  if (optBool(args, 'skip_hostname_check')) server.tls.skipHostnameCheck = true
  const authority = optString(args, 'authority')
  if (authority) server.tls.authority = authority
  return server
}

function toMetadata(args: Args): MetadataEntry[] | undefined {
  const v = args.metadata
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object' || Array.isArray(v)) fail('"metadata" must be an object of string values')
  return Object.entries(v as Record<string, unknown>).map(([key, value]) => {
    if (typeof value !== 'string') fail(`metadata "${key}" must be a string`)
    return { key, value, enabled: true }
  })
}

function requestText(value: unknown): string {
  if (typeof value === 'string') {
    // Accept JSON passed as a string, but store it pretty printed when it parses.
    const parsed = parseMaybeJson(value)
    return typeof parsed === 'string' ? value : JSON.stringify(parsed, null, 2)
  }
  return JSON.stringify(value, null, 2)
}

// Creates or updates a tab from fill_query or run_query arguments.
async function prepareTab(ctx: AgentContext, args: Args): Promise<{ tab: TabState; isNew: boolean; warning?: string }> {
  const ws = ctx.getWorkspace()
  const tabRef = optString(args, 'tab')
  const existing = tabRef ? findTab(ws, tabRef) : undefined
  const serverRef = optString(args, 'server')
  if (!existing && !serverRef) fail('"server" is required when no "tab" is given')
  const server = serverRef ? findServer(ws, serverRef) : ws.servers.find((s) => s.id === existing!.serverId)
  if (!server) fail('The tab has no server; pass "server".')
  const schema = await readySchema(ctx, server)
  const sameTarget = existing?.serverId === server.id
  let tab: TabState = existing
    ? { ...existing }
    : { ...newTab(ctx.getSettings().newTabView), createdBy: 'agent', hidden: optBool(args, 'hidden') }
  if (existing && !existing.createdBy) tab.agentPrepared = true
  tab.serverId = server.id

  const serviceRef = optString(args, 'service')
  const methodRef = optString(args, 'method')
  let warning: string | undefined

  if (schema.kind === 'grpc') {
    const serviceName = serviceRef ?? (sameTarget ? existing?.service : undefined)
    if (!serviceName) fail('"service" is required')
    const service = findGrpcService(schema, serviceName)
    const methodName = methodRef ?? (sameTarget && existing?.service === service.fullName ? existing?.method : undefined)
    if (!methodName) fail('"method" is required')
    const method = findGrpcMethod(service, methodName)
    tab = { ...tab, service: service.fullName, method: method.name }
    const key = methodKey(service.fullName, method.name)
    if (args.request !== undefined) tab.drafts = { ...tab.drafts, [key]: requestText(args.request) }
    const body = tab.drafts[key] ?? defaultGrpcBody(method)
    if (server.kind === 'grpc') {
      const problem = await window.api.validateGrpcRequest({ server, service: service.fullName, method: method.name, body })
      if (problem) warning = `The request does not match ${method.requestType}: ${problem}`
    }
  } else {
    const group = findHttpGroup(schema, serviceRef ?? (sameTarget ? existing?.service : undefined), isCustom(methodRef))
    const opId = findHttpOperation(schema, group, methodRef ?? (sameTarget && existing?.service === group ? existing?.method : undefined))
    tab = { ...tab, service: group, method: opId }
    const key = methodKey(group, opId)
    const op = opId === CUSTOM_OPERATION ? undefined : findOperation(schema, group, opId)
    let draft: HttpDraft = tab.httpDrafts[key] ?? defaultHttpDraft(op)
    const r = args.request
    if (r !== undefined && r !== null) {
      if (typeof r !== 'object' || Array.isArray(r)) fail('For HTTP servers "request" is an object with method, path, params and body')
      const req = r as Record<string, unknown>
      const params = req.params ?? {}
      if (typeof params !== 'object' || Array.isArray(params)) fail('"request.params" must be an object')
      draft = {
        method: op ? draft.method : typeof req.method === 'string' ? req.method.toUpperCase() : draft.method,
        path: op ? draft.path : typeof req.path === 'string' ? req.path : draft.path,
        params: { ...draft.params, ...Object.fromEntries(Object.entries(params as object).map(([k, v]) => [k, String(v)])) },
        body: req.body === undefined ? draft.body : typeof req.body === 'string' ? req.body : JSON.stringify(req.body, null, 2)
      }
    }
    tab.httpDrafts = { ...tab.httpDrafts, [key]: draft }
  }

  const metadata = toMetadata(args)
  if (metadata) tab.metadata = metadata
  const title = optString(args, 'title')
  if (title !== undefined) tab.title = title.trim() || undefined
  const description = optString(args, 'description')
  if (description !== undefined) tab.description = description.trim() || undefined
  return { tab, isNew: !existing, warning }
}

async function waitForResult(ctx: AgentContext, tab: TabState, seconds: number): Promise<void> {
  const deadline = Date.now() + seconds * 1000
  const callId = ctx.getResponse(tab.id)?.callId
  while (true) {
    const current = ctx.getResponse(tab.id)
    if (current?.callId !== callId) fail('The request changed or another call replaced this run.')
    if (!current?.running || Date.now() >= deadline) return
    await sleep(100)
  }
}

function pageSummary(page: AgentPage) {
  return { page: page.id, title: page.title, tabs: page.tabIds, updated_at: page.updatedAt }
}

function findPage(ws: Workspace, args: Args): AgentPage {
  const id = reqString(args, 'page')
  return ws.pages.find((p) => p.id === id) ?? fail(`No page "${id}". Use list_pages to see saved reports.`)
}

export async function runTool(ctx: AgentContext, tool: string, args: Args): Promise<unknown> {
  const ws = ctx.getWorkspace()
  switch (tool) {
    case 'list_servers':
      return { servers: ws.servers.map((s) => serverView(ctx, s)) }

    case 'add_server': {
      if (!ctx.getSettings().agentsCanAddServers) {
        fail('The user turned off adding servers for agents in grpcAI settings. Ask the user to add the server.')
      }
      const incoming = buildServer(args, ctx.getSettings().defaultTimeoutSecs)
      const existing = ws.servers.find((s) => s.kind === incoming.kind && targetKey(s) === targetKey(incoming))
      const server = existing ? { ...incoming, id: existing.id, name: incoming.name || existing.name } : incoming
      ctx.saveServer(server)
      await ctx.loadSchema(server)
      return { [existing ? 'updated' : 'added']: serverView(ctx, server) }
    }

    case 'list_methods': {
      const server = findServer(ws, reqString(args, 'server'))
      const schema = await readySchema(ctx, server)
      const serviceRef = optString(args, 'service')
      if (schema.kind === 'grpc') {
        const services = serviceRef ? [findGrpcService(schema, serviceRef)] : schema.services
        return {
          services: services.map((s) => ({
            service: s.fullName,
            methods: s.methods.map((m) => ({
              name: m.name,
              kind: methodKind(m),
              request_type: m.requestType,
              response_type: m.responseType,
              ...(m.comment ? { comment: m.comment.trim() } : {})
            }))
          }))
        }
      }
      const groups = serviceRef ? schema.groups.filter((g) => g.name === findHttpGroup(schema, serviceRef)) : schema.groups
      return {
        groups: groups.map((g) => ({
          group: g.name,
          operations: g.operations.map((o) => ({ id: o.id, method: o.method, path: o.path, ...(o.summary ? { summary: o.summary } : {}) }))
        })),
        note: 'Pass method "custom" with request {method, path, body} for any other request.'
      }
    }

    case 'describe_method': {
      const server = findServer(ws, reqString(args, 'server'))
      const schema = await readySchema(ctx, server)
      if (schema.kind === 'grpc') {
        const service = findGrpcService(schema, reqString(args, 'service'))
        return describeMethod(schema, service.fullName, findGrpcMethod(service, reqString(args, 'method')))
      }
      const group = findHttpGroup(schema, optString(args, 'service'), isCustom(optString(args, 'method')))
      const opId = findHttpOperation(schema, group, optString(args, 'method'))
      const op = findOperation(schema, group, opId)
      if (!op) return { method: 'custom', request_format: '{"method": "GET", "path": "/v1/items?x=1", "body": {...}}' }
      return {
        id: op.id,
        method: op.method,
        path: op.path,
        ...(op.summary ? { summary: op.summary } : {}),
        params: op.params,
        ...(op.bodyTemplate ? { example_body: parseMaybeJson(op.bodyTemplate) } : {}),
        request_format: '{"params": {"name": "value"}, "body": {...}}; path, query and header params all go in params'
      }
    }

    case 'list_pages':
      return { pages: ws.pages.map(pageSummary) }

    case 'get_page': {
      const page = findPage(ws, args)
      return { ...pageSummary(page), html: page.html }
    }

    case 'create_page':
    case 'update_page': {
      const existing = tool === 'update_page' ? findPage(ws, args) : undefined
      if (existing && args.title === undefined && args.html === undefined) fail('Pass "title" and/or "html"')
      const title = existing && args.title === undefined ? existing.title : reqString(args, 'title')
      const html = existing && args.html === undefined ? existing.html : reqString(args, 'html')
      const page = { id: existing?.id ?? newId(), title, html, tabIds: linkedTabs(html), updatedAt: Date.now() }
      ctx.putPage(page, optBool(args, 'focus') ?? !existing)
      return pageSummary(page)
    }

    case 'list_tabs':
      return { tabs: ws.tabs.map((t) => tabSummary(ctx, t)) }

    case 'open_tab': {
      const tab = findTab(ws, reqString(args, 'tab'))
      ctx.openTab(tab.id)
      return tabSummary(ctx, findTab(ctx.getWorkspace(), tab.id))
    }

    case 'get_tab': {
      const tab = findTab(ws, optString(args, 'tab') ?? 'active')
      return {
        ...tabSummary(ctx, tab),
        request: requestView(ctx, tab),
        metadata: metadataView(tab),
        result: resultView(ctx.getResponse(tab.id), optNumber(args, 'max_messages') ?? 20)
      }
    }

    case 'fill_query': {
      const { tab, isNew, warning } = await prepareTab(ctx, args)
      ctx.putTab(tab, !tab.hidden && (optBool(args, 'focus') ?? true))
      return {
        [isNew ? 'opened' : 'updated']: tabSummary(ctx, tab),
        request: requestView(ctx, tab),
        ...(warning ? { warning } : {}),
        note: 'Filled in without running. Use run_query with this tab to send it.'
      }
    }

    case 'run_query': {
      if (!ctx.getSettings().agentsCanRun) {
        fail('The user turned off running queries for agents in grpcAI settings. Use fill_query so the user can review and send the request.')
      }
      const { tab, isNew, warning } = await prepareTab(ctx, args)
      ctx.putTab(tab, !tab.hidden && (optBool(args, 'focus') ?? false))
      if (warning) {
        fail(`${warning}. The tab was ${isNew ? 'opened' : 'updated'} (${tab.id}) but not run.`)
      }
      const problem = ctx.startCall(tab)
      if (problem) fail(problem)
      const server = ctx.getWorkspace().servers.find((s) => s.id === tab.serverId)!
      const defaultWait = Math.min(120, server.timeoutMs > 0 ? server.timeoutMs / 1000 + 5 : 60)
      await waitForResult(ctx, tab, optNumber(args, 'wait_seconds') ?? defaultWait)
      return {
        ...tabSummary(ctx, tab),
        result: resultView(ctx.getResponse(tab.id), optNumber(args, 'max_messages') ?? 20),
        ...(ctx.getResponse(tab.id)?.running ? { note: 'Still running; call get_tab later for more results.' } : {})
      }
    }

    case 'update_tab': {
      const tab = { ...findTab(ws, reqString(args, 'tab')) }
      const title = optString(args, 'title')
      const description = optString(args, 'description')
      if (title === undefined && description === undefined) fail('Pass "title" and/or "description"')
      if (title !== undefined) tab.title = title.trim() || undefined
      if (description !== undefined) tab.description = description.trim() || undefined
      ctx.putTab(tab, false)
      return { updated: tabSummary(ctx, tab) }
    }

    case 'close_tab': {
      const tab = findTab(ws, reqString(args, 'tab'))
      ctx.closeTab(tab.id)
      return { closed: tab.id }
    }

    default:
      fail(`Unknown tool "${tool}"`)
  }
}
