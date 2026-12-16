import { Activity, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { AppInfo } from '@shared/settings'
import type { AgentPage, AgentRequest, CallEvent, InboxCommand, ServerConfig, TabState, UiState, Workspace } from '@shared/types'
import { CUSTOM_OPERATION } from '@shared/types'
import { runTool, ToolError, type AgentContext } from './agent'
import { adjacentTab, closeRequest, ensureActiveTab, isLinked, openRequest, removePage, savedWorkspace, type OpenAction } from './pages'
import { matchingResponse, prepareCall, requestKey } from './requests'
import { Pages } from './components/Pages'
import { RequestBar } from './components/RequestBar'
import { RequestPane } from './components/RequestPane'
import { ResponsePane } from './components/ResponsePane'
import { ServerDialog } from './components/ServerDialog'
import { Sidebar } from './components/Sidebar'
import { SplitView } from './components/SplitView'
import { SettingsModal, type SettingsSection } from './components/SettingsModal'
import { TitleBar } from './components/TitleBar'
import { UpdateModal } from './components/UpdateModal'
import { useSettings } from './hooks/useSettings'
import { useUpdater, type UpdateState } from './hooks/useUpdater'
import type { ResponseState, SchemaState } from './model'
import {
  findMethod,
  findService,
  newId,
  newTab,
  reorder,
  serverLabel
} from './model'

// Identifies a server by where it points, ignoring case and trailing slashes.
function targetKey(server: ServerConfig): string {
  const raw = server.kind === 'grpc' ? server.address : server.baseUrl
  return raw.trim().toLowerCase().replace(/\/+$/, '')
}

function applyEvent(state: ResponseState, ev: CallEvent): ResponseState {
  switch (ev.type) {
    case 'headers':
      return { ...state, headers: [...state.headers, ...ev.entries] }
    case 'message':
      return { ...state, messages: [...state.messages, { body: ev.body, at: ev.at }] }
    case 'end':
      return {
        ...state,
        running: false,
        end: {
          ok: ev.ok,
          code: ev.code,
          codeName: ev.codeName,
          message: ev.message,
          trailers: ev.trailers,
          durationMs: ev.durationMs
        }
      }
  }
}

function firstService(state?: SchemaState): string | undefined {
  if (state?.status !== 'ready') return undefined
  if (state.schema.kind === 'grpc') return state.schema.services[0]?.fullName
  return state.schema.groups[0]?.name ?? CUSTOM_OPERATION
}

function firstMethod(state: SchemaState | undefined, service: string): string | undefined {
  if (state?.status !== 'ready') return undefined
  if (state.schema.kind === 'grpc') return findService(state.schema, service)?.methods[0]?.name
  const group = state.schema.groups.find((g) => g.name === service)
  return group?.operations[0]?.id ?? CUSTOM_OPERATION
}

function updateStatusText(state: UpdateState): string {
  switch (state.kind) {
    case 'checking':
      return 'Checking for updates…'
    case 'uptodate':
      return 'You have the latest version'
    case 'available':
      return `v${state.info.version} is available`
    case 'downloading':
      return `Downloading v${state.info.version}…`
    case 'ready':
      return `v${state.info.version} is downloaded; restart to install`
    case 'error':
      return `Update failed: ${state.message}`
    default:
      return ''
  }
}

export function App() {
  const { settings, loaded: settingsLoaded, update: updateSettings, reset: resetSettings } = useSettings()
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<{ section?: SettingsSection } | null>(null)
  const [showUpdate, setShowUpdate] = useState(false)
  const updater = useUpdater({
    ready: settingsLoaded && appInfo !== null,
    packaged: Boolean(appInfo?.packaged),
    autoUpdate: settings.autoUpdate,
    skippedVersion: settings.skippedUpdate,
    onOffer: () => setShowUpdate(true)
  })
  const [ws, setWs] = useState<Workspace | null>(null)
  const [schemas, setSchemas] = useState<Record<string, SchemaState>>({})
  const [responses, setResponses] = useState<Record<string, ResponseState>>({})
  const [previewId, setPreviewId] = useState<string>()
  const [pagesSidebarCollapsed, setPagesSidebarCollapsed] = useState(false)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<{ server?: ServerConfig } | null>(null)
  const [findMethodRequest, setFindMethodRequest] = useState(0)

  // Synchronous mirrors of the state, so agent tools and event handlers always
  // see the latest values without waiting for a render.
  const wsRef = useRef<Workspace | null>(null)
  const schemasRef = useRef<Record<string, SchemaState>>({})
  const responsesRef = useRef<Record<string, ResponseState>>({})
  const pendingRun = useRef<{ tab: TabState; server: ServerConfig } | null>(null)
  const callTabs = useRef(new Map<string, string>())
  const schemaLoads = useRef(new Map<string, number>())

  const saveTimer = useRef<number | undefined>(undefined)
  const flushSave = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = undefined
    if (wsRef.current) void window.api.saveWorkspace(savedWorkspace(wsRef.current, responsesRef.current))
  }, [])
  const scheduleSave = useCallback(() => {
    saveTimer.current ??= window.setTimeout(flushSave, 300)
  }, [flushSave])

  const setResponse = (tabId: string, state: ResponseState | undefined) => {
    const next = { ...responsesRef.current }
    if (state) next[tabId] = state
    else delete next[tabId]
    if (state?.end || responsesRef.current[tabId]?.end) scheduleSave()
    responsesRef.current = next
    setResponses(next)
  }

  const clearResponse = (tabId: string) => {
    const previous = responsesRef.current[tabId]
    if (!previous) return
    if (previous.running) void window.api.cancelCall(previous.callId)
    setResponse(tabId, undefined)
  }

  const updateWs = useCallback((fn: (w: Workspace) => Workspace) => {
    if (!wsRef.current) return
    const previous = wsRef.current
    const next = fn(previous)
    if (previous.tabs !== next.tabs || previous.servers !== next.servers) {
      const prior = new Map(previous.tabs.map((t) => [t.id, t]))
      for (const tab of next.tabs) {
        const response = responsesRef.current[tab.id]
        const old = prior.get(tab.id)
        if (!response || !old || (tab === old && previous.servers === next.servers)) continue
        const server = next.servers.find((s) => s.id === tab.serverId)
        const schema = server && schemasRef.current[server.id]
        if (response.requestKey && schema?.status === 'ready') {
          if (!matchingResponse(tab, response, server, schema)) clearResponse(tab.id)
        } else if (
          old.serverId !== tab.serverId || old.service !== tab.service || old.method !== tab.method ||
          old.drafts !== tab.drafts || old.httpDrafts !== tab.httpDrafts || old.metadata !== tab.metadata ||
          previous.servers.find((s) => s.id === old.serverId) !== server
        ) {
          clearResponse(tab.id)
        }
      }
    }
    wsRef.current = next
    setWs(next)
    scheduleSave()
  }, [scheduleSave])

  const updateTab = useCallback(
    (id: string, fn: (t: TabState) => TabState) =>
      updateWs((w) => ({ ...w, tabs: w.tabs.map((t) => (t.id === id ? fn(t) : t)) })),
    [updateWs]
  )

  const setSchema = (serverId: string, state: SchemaState | undefined) => {
    const next = { ...schemasRef.current }
    if (state) next[serverId] = state
    else delete next[serverId]
    schemasRef.current = next
    setSchemas(next)
  }

  const loadSchema = useCallback(async (server: ServerConfig): Promise<SchemaState> => {
    const seq = (schemaLoads.current.get(server.id) ?? 0) + 1
    schemaLoads.current.set(server.id, seq)
    setSchema(server.id, { status: 'loading' })
    const res = await window.api.loadSchema(server)
    const state: SchemaState = res.ok ? { status: 'ready', schema: res.schema } : { status: 'error', error: res.error }
    // A newer load for the same server wins.
    if (schemaLoads.current.get(server.id) === seq) setSchema(server.id, state)
    return state
  }, [])

  useEffect(() => {
    void window.api.appInfo().then(setAppInfo)
  }, [])

  useEffect(() => {
    void Promise.all([window.api.loadWorkspace(), window.api.loadSettings()]).then(([loaded, prefs]) => {
      const { responses: saved = {}, ...workspace } = loaded
      if (!prefs.restoreTabs) {
        workspace.tabs = workspace.tabs.filter((t) => t.hidden || isLinked(workspace.pages, t.id)).map((t) => ({ ...t, hidden: true }))
      }
      const w = ensureActiveTab(workspace, prefs.newTabView)
      responsesRef.current = saved
      setResponses(saved)
      setPagesSidebarCollapsed(Boolean(w.ui?.sidebarCollapsed))
      wsRef.current = w
      setWs(w)
      scheduleSave()
      for (const server of w.servers) void loadSchema(server)
      void window.api.inboxReady()
    })
  }, [loadSchema, scheduleSave])

  useEffect(() => {
    const onUnload = () => {
      if (saveTimer.current !== undefined) flushSave()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [flushSave])

  useEffect(
    () =>
      window.api.onCallEvent((ev) => {
        const tabId = callTabs.current.get(ev.callId)
        if (!tabId) return
        if (ev.type === 'end') callTabs.current.delete(ev.callId)
        const current = responsesRef.current[tabId]
        if (!current || current.callId !== ev.callId) return
        setResponse(tabId, applyEvent(current, ev))
      }),
    []
  )

  const pagesOpen = Boolean(ws?.ui?.pagesOpen)
  const page = ws?.pages.find((p) => p.id === ws.ui?.pageId) ?? ws?.pages[0]
  const preview = previewId ? ws?.tabs.find((t) => t.id === previewId) : undefined
  useEffect(() => {
    if (pagesOpen) setFindMethodRequest(0)
  }, [pagesOpen])

  const activeTab = ws?.tabs.find((t) => t.id === ws.activeTabId)
  const activeServer = ws?.servers.find((s) => s.id === activeTab?.serverId)
  const activeSchema = activeServer ? schemas[activeServer.id] : undefined
  const visibleResponses = useMemo(() => {
    const current: Record<string, ResponseState | undefined> = {}
    for (const tab of ws?.tabs ?? []) {
      if ((tab.hidden && tab !== preview) || !responses[tab.id]) continue
      const server = ws?.servers.find((s) => s.id === tab.serverId)
      current[tab.id] = matchingResponse(tab, responses[tab.id], server, server && schemas[server.id])
    }
    return current
  }, [ws, responses, schemas, preview])
  const activeResponse = activeTab ? visibleResponses[activeTab.id] : undefined

  const selectServer = (serverId: string, inNewTab: boolean) => {
    const w = wsRef.current
    if (!w) return
    const state = schemasRef.current[serverId]
    const service = firstService(state)
    const method = service ? firstMethod(state, service) : undefined
    const active = w.tabs.find((t) => t.id === w.activeTabId)
    if (inNewTab || !active) {
      const tab = { ...newTab(settingsRef.current.newTabView), serverId, service, method }
      updateWs((x) => ({ ...x, tabs: [...x.tabs, tab], activeTabId: tab.id }))
      return
    }
    if (active.serverId === serverId) return
    updateTab(active.id, (t) => ({ ...t, serverId, service, method }))
  }

  const selectService = (service: string) => {
    if (!activeTab?.serverId || activeTab.service === service) return
    const method = firstMethod(schemasRef.current[activeTab.serverId], service)
    updateTab(activeTab.id, (t) => ({ ...t, service, method }))
  }

  // Tabs pointed at a server before its services loaded get its first service.
  useEffect(() => {
    if (!ws) return
    const needsService = ws.tabs.some((t) => t.serverId && !t.service && firstService(schemas[t.serverId]))
    if (!needsService) return
    updateWs((w) => ({
      ...w,
      tabs: w.tabs.map((t) => {
        if (!t.serverId || t.service) return t
        const state = schemasRef.current[t.serverId]
        const service = firstService(state)
        return service ? { ...t, service, method: firstMethod(state, service) } : t
      })
    }))
  }, [schemas, ws, updateWs])

  const selectMethod = (method: string) => {
    if (!activeTab) return
    updateTab(activeTab.id, (t) => ({ ...t, method }))
  }

  const openNewTab = () => {
    const tab = newTab(settingsRef.current.newTabView)
    updateWs((w) => ({ ...w, tabs: [...w.tabs, tab], activeTabId: tab.id, ui: { ...w.ui, pagesOpen: false } }))
  }

  const closeTab = (id: string) => {
    if (!isLinked(wsRef.current!.pages, id)) clearResponse(id)
    updateWs((w) => closeRequest(w, id, settingsRef.current.newTabView))
  }

  const deletePage = (target: AgentPage) => {
    const current = wsRef.current!
    const next = removePage(current, target)
    const removed = current.tabs.filter((t) => !next.tabs.includes(t))
    const detail = removed.length ? ` This also removes ${removed.length} hidden request${removed.length === 1 ? '' : 's'} used only by this page.` : ''
    if (!window.confirm(`Delete "${target.title}"?${detail}`)) return
    for (const tab of removed) clearResponse(tab.id)
    setPreviewId(undefined)
    updateWs(() => next)
  }

  const openTab = (id: string, action: OpenAction = 'open') => {
    const current = wsRef.current!
    const next = openRequest(current, id, action)
    const tab = next.tabs.find((t) => t.id === id)
    if (!tab) {
      setPreviewId(id)
      return
    }
    pendingRun.current = null
    if (action === 'run' && settingsRef.current.agentsCanRun && !responsesRef.current[id]?.running) {
      const server = next.servers.find((s) => s.id === tab.serverId)
      if (server) pendingRun.current = { tab, server }
    }
    updateWs(() => next)
  }

  const switchTab = (step: -1 | 1) => {
    if (!wsRef.current || dialog || settingsOpen || showUpdate) return
    const tab = adjacentTab(wsRef.current, step)
    if (tab) openTab(tab.id)
  }

  const startCall = (tab: TabState): string | null => {
    if (tab.id === activeTab?.id) {
      const invalid = workspaceRef.current?.querySelector<HTMLTextAreaElement>('.request-pane textarea:invalid')
      if (invalid) {
        invalid.reportValidity()
        return 'Fix the invalid JSON field before sending this request.'
      }
    }
    const server = wsRef.current?.servers.find((s) => s.id === tab.serverId)
    const call = prepareCall(tab, server, server && schemasRef.current[server.id])
    if (typeof call === 'string') return call
    const previous = responsesRef.current[tab.id]
    if (previous?.running) void window.api.cancelCall(previous.callId)
    const callId = newId()
    callTabs.current.set(callId, tab.id)
    setResponse(tab.id, {
      callId, requestKey: requestKey(tab, call), running: true, startedAt: Date.now(), headers: [], messages: []
    })
    if (call.kind === 'grpc') void window.api.startGrpcCall({ callId, ...call.request })
    else void window.api.startHttpCall({ callId, ...call.request })
    return null
  }

  // Wait for the selected tab and its schema. Never send a replacement draft.
  useEffect(() => {
    const pending = pendingRun.current
    if (!pending) return
    const selected = !pagesOpen && activeTab === pending.tab && activeServer === pending.server
    const allowed = selected && settingsLoaded && settings.agentsCanRun
    if (allowed && activeSchema?.status === 'loading') return
    pendingRun.current = null
    if (allowed && activeSchema?.status === 'ready' && !responsesRef.current[activeTab.id]?.running) startCall(activeTab)
  }, [pagesOpen, activeTab, activeServer, activeSchema, settingsLoaded, settings.agentsCanRun])

  const send = () => {
    if (!pagesOpen && activeTab) startCall(activeTab)
  }

  const cancel = () => {
    if (activeResponse?.running) void window.api.cancelCall(activeResponse.callId)
  }

  const putServer = (server: ServerConfig) =>
    updateWs((w) => {
      const exists = w.servers.some((s) => s.id === server.id)
      return { ...w, servers: exists ? w.servers.map((s) => (s.id === server.id ? server : s)) : [...w.servers, server] }
    })

  const saveServer = (server: ServerConfig) => {
    putServer(server)
    setDialog(null)
    void loadSchema(server)
  }

  const removeServer = (serverId: string) => {
    updateWs((w) => ({
      ...w,
      servers: w.servers.filter((s) => s.id !== serverId),
      tabs: w.tabs.map((t) => (t.serverId === serverId ? { ...t, serverId: undefined, service: undefined, method: undefined } : t))
    }))
    setSchema(serverId, undefined)
  }

  const deleteServer = (server: ServerConfig) => {
    if (!window.confirm(`Remove ${serverLabel(server)}? Tabs using it are kept but lose their target.`)) return
    removeServer(server.id)
    setDialog(null)
  }

  // Server changes queued by the grpcai command line tool.
  const applyInboxCommand = (command: InboxCommand) => {
    const w = wsRef.current
    if (!w) return
    if (command.action === 'remove') {
      const m = command.match
      const found = w.servers.find((s) => s.id === m || s.name === m || (s.kind === 'grpc' ? s.address : s.baseUrl) === m)
      if (found) removeServer(found.id)
      return
    }
    // Adding an address that already exists updates that server.
    const incoming = command.server
    const existing = w.servers.find((s) => s.kind === incoming.kind && targetKey(s) === targetKey(incoming))
    const server: ServerConfig = existing ? { ...incoming, id: existing.id } : incoming
    putServer(server)
    // Point an empty active tab at the new server so it is ready to use.
    updateWs((x) => ({ ...x, tabs: x.tabs.map((t) => (t.id === x.activeTabId && !t.serverId ? { ...t, serverId: server.id } : t)) }))
    void loadSchema(server)
  }

  const agentContext: AgentContext = {
    getWorkspace: () => wsRef.current!,
    getSettings: () => settingsRef.current,
    getSchema: (serverId) => schemasRef.current[serverId],
    loadSchema,
    getResponse: (tabId) => {
      const w = wsRef.current!
      const tab = w.tabs.find((t) => t.id === tabId)
      const server = w.servers.find((s) => s.id === tab?.serverId)
      return tab && matchingResponse(tab, responsesRef.current[tabId], server, server && schemasRef.current[server.id])
    },
    saveServer: putServer,
    putTab: (tab, focus) =>
      updateWs((w) => {
        const exists = w.tabs.some((t) => t.id === tab.id)
        const tabs = exists ? w.tabs.map((t) => (t.id === tab.id ? tab : t)) : [...w.tabs, tab]
        return focus ? { ...w, tabs, activeTabId: tab.id, ui: { ...w.ui, pagesOpen: false } } : { ...w, tabs }
      }),
    putPage: (report, focus) => {
      if (focus || (page?.id === report.id && previewId && !report.tabIds.includes(previewId))) setPreviewId(undefined)
      updateWs((w) => {
        const exists = w.pages.some((p) => p.id === report.id)
        const pages = exists ? w.pages.map((p) => (p.id === report.id ? report : p)) : [report, ...w.pages]
        const ui = focus
          ? { ...w.ui, pagesOpen: true, pageId: report.id }
          : { ...w.ui, pageId: w.ui?.pageId ?? w.pages[0]?.id ?? report.id }
        return { ...w, pages, ui }
      })
    },
    openTab,
    closeTab,
    startCall
  }

  const handleAgentRequest = async (request: AgentRequest) => {
    try {
      if (!wsRef.current) throw new ToolError('grpcAI is still starting')
      const result = await runTool(agentContext, request.tool, request.args)
      await window.api.respondAgent({ id: request.id, ok: true, result })
    } catch (e) {
      const message = e instanceof ToolError ? e.message : `Internal error: ${(e as Error).message}`
      await window.api.respondAgent({ id: request.id, ok: false, error: message })
    }
  }

  const updateUi = (patch: Partial<UiState>) => updateWs((w) => ({ ...w, ui: { ...w.ui, ...patch } }))
  const toggleSidebar = () => {
    if (pagesOpen) setPagesSidebarCollapsed((collapsed) => !collapsed)
    else updateWs((w) => ({ ...w, ui: { ...w.ui, sidebarCollapsed: !w.ui?.sidebarCollapsed } }))
  }

  // Menu, keyboard, CLI and agent handlers always call the latest closures.
  const actions = useRef({
    applyInboxCommand,
    handleAgentRequest,
    send,
    cancel,
    openNewTab,
    switchTab,
    closeActive: () => {},
    addServer: () => {},
    toggleSidebar,
    findMethod: () => {},
    openSettings: () => {},
    checkUpdates: () => {}
  })
  actions.current = {
    applyInboxCommand,
    handleAgentRequest,
    send,
    cancel,
    openNewTab,
    switchTab,
    closeActive: () => {
      if (!pagesOpen && activeTab) closeTab(activeTab.id)
      else if (previewId) setPreviewId(undefined)
      else updateUi({ pagesOpen: false })
    },
    addServer: () => setDialog({}),
    toggleSidebar,
    findMethod: () => {
      updateUi({ pagesOpen: false })
      setFindMethodRequest((n) => n + 1)
    },
    openSettings: () => setSettingsOpen({}),
    checkUpdates: () => {
      setSettingsOpen({ section: 'about' })
      void updater.check(true)
    }
  }

  useEffect(
    () =>
      window.api.onMenuCommand((command) => {
        if (command === 'new-tab') actions.current.openNewTab()
        else if (command === 'previous-tab') actions.current.switchTab(-1)
        else if (command === 'next-tab') actions.current.switchTab(1)
        else if (command === 'close-tab') actions.current.closeActive()
        else if (command === 'add-server') actions.current.addServer()
        else if (command === 'toggle-sidebar') actions.current.toggleSidebar()
        else if (command === 'find-method') actions.current.findMethod()
        else if (command === 'open-settings') actions.current.openSettings()
        else if (command === 'check-updates') actions.current.checkUpdates()
      }),
    []
  )

  useEffect(() => window.api.onInboxCommand((command) => actions.current.applyInboxCommand(command)), [])
  useEffect(() => window.api.onAgentRequest((request) => void actions.current.handleAgentRequest(request)), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        actions.current.send()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!ws) return <div className="app loading" />

  let content: JSX.Element
  if (!activeTab || !activeServer) {
    content = (
      <div className="placeholder">
        {ws.servers.length === 0 ? (
          <>
            <p>Add a gRPC or HTTP server to get started.</p>
            <button className="btn primary" onClick={() => setDialog({})}>
              Add server
            </button>
          </>
        ) : (
          <p>Pick a server in the sidebar.</p>
        )}
      </div>
    )
  } else if (!activeSchema || activeSchema.status === 'loading') {
    content = (
      <div className="placeholder">
        <span className="spinner" /> Loading services from {serverLabel(activeServer)}…
      </div>
    )
  } else if (activeSchema.status === 'error') {
    content = (
      <div className="placeholder">
        <div className="error-box">{activeSchema.error}</div>
        <button className="btn" onClick={() => void loadSchema(activeServer)}>
          Retry
        </button>
      </div>
    )
  } else {
    const schema = activeSchema.schema
    const streaming =
      schema.kind === 'grpc' && Boolean(findMethod(schema, activeTab.service, activeTab.method)?.serverStreaming)
    content = (
      <>
        <RequestBar
          tab={activeTab}
          server={activeServer}
          schema={schema}
          response={activeResponse}
          findMethodRequest={findMethodRequest}
          onSelectService={selectService}
          onSelectMethod={selectMethod}
          onSend={send}
          onCancel={cancel}
        />
        {schema.warnings.length > 0 && (
          <div className="warning-bar" title={schema.warnings.join('\n')}>
            {schema.warnings.length} warning{schema.warnings.length > 1 ? 's' : ''} while loading services: {schema.warnings[0]}
          </div>
        )}
        <SplitView
          ratio={ws.ui?.splitRatio ?? 0.5}
          onChange={(splitRatio) => updateUi({ splitRatio })}
          left={
            <RequestPane
              key={activeTab.id}
              tab={activeTab}
              server={activeServer}
              schema={schema}
              notesExpanded={Boolean(ws.ui?.notesExpanded)}
              onNotesExpandedChange={(notesExpanded) => updateUi({ notesExpanded })}
              onUpdate={(fn) => updateTab(activeTab.id, fn)}
            />
          }
          right={<ResponsePane response={activeResponse} streaming={streaming} onCancel={cancel} />}
        />
      </>
    )
  }

  return (
    <div className="app">
      <TitleBar
        tabs={ws.tabs.filter((t) => !t.hidden)}
        pagesOpen={pagesOpen}
        pageCount={ws.pages.length}
        onSwitch={(pagesOpen) => updateUi({ pagesOpen })}
        activeTabId={ws.activeTabId}
        servers={ws.servers}
        responses={visibleResponses}
        sidebarCollapsed={pagesOpen ? pagesSidebarCollapsed : Boolean(ws.ui?.sidebarCollapsed)}
        onToggleSidebar={toggleSidebar}
        onActivate={openTab}
        onMove={(move) => updateWs((w) => ({ ...w, tabs: reorder(w.tabs, move) }))}
        onRename={(id, title) => updateTab(id, (t) => ({ ...t, title: title || undefined }))}
        onClose={closeTab}
        onNew={openNewTab}
      />
      <Activity mode={pagesOpen ? 'visible' : 'hidden'}>
        <Pages
          workspace={ws}
          collapsed={pagesSidebarCollapsed}
          page={page}
          previewId={previewId}
          preview={preview}
          schema={preview?.serverId ? schemas[preview.serverId] : undefined}
          response={preview && visibleResponses[preview.id]}
          onMove={(move) => updateWs((w) => ({ ...w, pages: reorder(w.pages, move) }))}
          onSelect={(pageId) => {
            setPreviewId(undefined)
            updateUi({ pageId })
          }}
          onPreview={setPreviewId}
          canRun={settingsLoaded && settings.agentsCanRun}
          onOpen={openTab}
          onDelete={deletePage}
          onSettings={() => setSettingsOpen({})}
        />
      </Activity>
      {!pagesOpen && (
        <div className={`main ${ws.ui?.sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
          {!ws.ui?.sidebarCollapsed && (
            <Sidebar
              servers={ws.servers}
              schemas={schemas}
              selectedServerId={activeTab?.serverId}
              onSelect={selectServer}
              onAddServer={() => setDialog({})}
              onEditServer={(server) => setDialog({ server })}
              onReload={(server) => void loadSchema(server)}
              onOpenSettings={() => setSettingsOpen({})}
            />
          )}
          <div
            className="workspace"
            ref={workspaceRef}
            onChange={(event) => {
              // Invalid nested JSON stays local to the form until it parses.
              if (activeTab && event.target instanceof HTMLTextAreaElement && !event.target.validity.valid) {
                clearResponse(activeTab.id)
              }
            }}
          >
            {content}
          </div>
        </div>
      )}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          info={appInfo}
          initialSection={settingsOpen.section}
          updateStatus={updateStatusText(updater.state)}
          checkingUpdate={updater.state.kind === 'checking'}
          updateReady={updater.state.kind === 'ready'}
          onChange={updateSettings}
          onReset={resetSettings}
          onCheckUpdate={() => void updater.check(true)}
          onRestart={updater.restart}
          onClose={() => setSettingsOpen(null)}
        />
      )}
      {showUpdate && (
        <UpdateModal
          state={updater.state}
          onInstall={() => void updater.install()}
          onRestart={updater.restart}
          onLater={() => {
            setShowUpdate(false)
            updater.dismiss()
          }}
          onSkip={(version) => {
            updateSettings({ skippedUpdate: version })
            setShowUpdate(false)
            updater.dismiss()
          }}
        />
      )}
      {dialog && (
        <ServerDialog
          defaultTimeoutMs={settings.defaultTimeoutSecs * 1000}
          initial={dialog.server}
          onSave={saveServer}
          onDelete={dialog.server ? () => deleteServer(dialog.server!) : undefined}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
