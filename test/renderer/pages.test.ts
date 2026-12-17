import { describe, expect, it, vi } from 'vitest'
import type { AgentPage, ResponseState, Workspace } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/settings'
import { runTool, type AgentContext } from '../../src/renderer/src/agent'
import { newTab } from '../../src/renderer/src/model'
import { adjacentTab, closeRequest, ensureActiveTab, openRequest, removePage, reportMatches, savedWorkspace, tabLink } from '../../src/renderer/src/pages'

const manual = newTab()
const hidden = { ...newTab(), hidden: true }
const kept = newTab()
const page: AgentPage = { id: 'one', title: 'Checks', html: '', tabIds: [hidden.id, kept.id], updatedAt: 1 }
const ws: Workspace = {
  version: 1,
  servers: [{ id: 'api', name: 'API', kind: 'http', baseUrl: 'http://localhost', timeoutMs: 1000 }],
  tabs: [manual, hidden, kept],
  activeTabId: manual.id,
  pages: [page]
}

describe('report search', () => {
  it('finds literal text across inline formatting and within a single node', () => {
    expect(reportMatches(['ok ', '[Fa', 'il]', ' [fail]'], '[fail]')).toEqual([
      { start: 1, startOffset: 0, end: 2, endOffset: 3 },
      { start: 3, startOffset: 1, end: 3, endOffset: 7 }
    ])
  })

  it('ignores an empty query', () => {
    expect(reportMatches(['ok'], '')).toEqual([])
  })
})

describe('report requests', () => {
  it.each(['fill_query', 'run_query'])('%s creates a link without taking focus', async (tool) => {
    const putTab = vi.fn()
    const ctx: AgentContext = {
      getWorkspace: () => ws,
      getSettings: () => DEFAULT_SETTINGS,
      getSchema: () => ({ status: 'ready', schema: { kind: 'http', groups: [], warnings: [] } }),
      loadSchema: vi.fn(),
      getResponse: vi.fn(),
      saveServer: vi.fn(),
      putTab,
      putPage: vi.fn(),
      openTab: vi.fn(),
      closeTab: vi.fn(),
      startCall: vi.fn()
    }
    const result = await runTool(ctx, tool, { server: 'api', method: 'custom', hidden: true, focus: true })
    expect(putTab).toHaveBeenCalledWith(expect.objectContaining({ hidden: true }), false)
    const tab = putTab.mock.calls[0][0]
    const summary = {
      link: `grpcai://tabs/${tab.id}`, open_link: `grpcai://requests/${tab.id}`, run_link: `grpcai://run/${tab.id}`, hidden: true
    }
    expect(result).toMatchObject(tool === 'run_query' ? summary : { opened: summary })
    expect(tabLink(summary.link)).toEqual({ id: tab.id, action: 'preview' })
    expect(tabLink(summary.open_link)).toEqual({ id: tab.id, action: 'open' })
    expect(tabLink(summary.run_link)).toEqual({ id: tab.id, action: 'run' })
  })

  it('opens a hidden draft without sending, even with agent runs disabled', async () => {
    let workspace = { ...ws, ui: { pagesOpen: true } } as Workspace
    const ctx: AgentContext = {
      getWorkspace: () => workspace,
      getSettings: () => ({ ...DEFAULT_SETTINGS, agentsCanRun: false }),
      getSchema: () => ({ status: 'ready', schema: { kind: 'http', groups: [], warnings: [] } }),
      loadSchema: vi.fn(),
      getResponse: vi.fn(),
      saveServer: vi.fn(),
      putTab: (tab) => { workspace = { ...workspace, tabs: [...workspace.tabs, tab] } },
      putPage: vi.fn(),
      openTab: (id) => { workspace = openRequest(workspace, id) },
      closeTab: vi.fn(),
      startCall: vi.fn()
    }
    await runTool(ctx, 'fill_query', {
      server: 'api', method: 'custom', hidden: true, request: { method: 'POST', path: '/check', body: 'hello' },
      ran: true, run_status: 'Ran', requestKey: 'fake', result: { status: 'ok' }
    })
    const draft = workspace.tabs.at(-1)!
    const result = await runTool(ctx, 'open_tab', { tab: draft.id })
    expect(result).toMatchObject({ active: true, hidden: false, run_status: 'Not run', last_run: null })
    expect(workspace.ui?.pagesOpen).toBe(false)
    expect(workspace.tabs.at(-1)).toEqual({ ...draft, hidden: false })
    expect(ctx.startCall).not.toHaveBeenCalled()
  })

  it('opens the linked draft in Requests for a run without duplicating the tab', () => {
    const opened = openRequest({ ...ws, ui: { pagesOpen: true } }, hidden.id, 'run')
    expect(opened.activeTabId).toBe(hidden.id)
    expect(opened.ui?.pagesOpen).toBe(false)
    expect(opened.tabs).toEqual([manual, { ...hidden, hidden: false }, kept])
    expect(openRequest(opened, hidden.id, 'run')).toEqual(opened)
  })

  it('opens a linked draft in the background without changing the report or active tab', () => {
    const opened = openRequest({ ...ws, ui: { pagesOpen: true, pageId: page.id } }, hidden.id, 'background')
    expect(opened.activeTabId).toBe(manual.id)
    expect(opened.ui).toEqual({ pagesOpen: true, pageId: page.id })
    expect(opened.tabs).toEqual([manual, { ...hidden, hidden: false }, kept])
    expect(openRequest(opened, hidden.id, 'background')).toEqual(opened)
  })

  it('only accepts direct internal request links', () => {
    expect(tabLink('https://example.com/grpcai://tabs/id')).toBeUndefined()
    expect(tabLink('grpcai://tabs/id/send')).toBeUndefined()
    expect(tabLink('grpcai://requests/id?run=true')).toBeUndefined()
    expect(tabLink('grpcai://run/id?body=changed')).toBeUndefined()
    expect(tabLink('grpcai://run/')).toBeUndefined()
  })

  it('cycles through visible tabs in display order, skipping hidden requests', () => {
    const last = newTab()
    const workspace = { ...ws, tabs: [...ws.tabs, last] }
    expect(adjacentTab(workspace, 1)).toBe(kept)
    expect(adjacentTab(workspace, -1)).toBe(last)
    expect(adjacentTab({ ...workspace, activeTabId: last.id }, 1)).toBe(manual)
    expect(adjacentTab({ ...ws, tabs: [manual, hidden] }, -1)).toBeUndefined()
  })

  it('keeps linked requests accessible when closing the last visible tab', () => {
    const closed = closeRequest({ ...ws, tabs: [hidden, kept], activeTabId: kept.id }, kept.id, 'json')
    expect(closed.tabs.find((t) => t.id === kept.id)?.hidden).toBe(true)
    expect(closed.tabs.find((t) => !t.hidden)).toMatchObject({ id: closed.activeTabId, view: 'json' })
    expect(ensureActiveTab({ ...ws, activeTabId: hidden.id }, 'form').activeTabId).toBe(manual.id)
  })

  it('deletes only hidden requests exclusive to the removed page', () => {
    const shared = { ...page, id: 'two', tabIds: [hidden.id] }
    const next = removePage({ ...ws, pages: [page, shared] }, page)
    expect(next.tabs).toEqual(ws.tabs)
    expect(removePage(next, shared).tabs).toEqual([manual, kept])
  })

  it('saves completed report results without restoring a running call or unrelated responses', () => {
    const running: ResponseState = { callId: 'call', running: true, startedAt: 0, headers: [], messages: [] }
    const done = { ...running, running: false, end: { ok: true, code: 0, codeName: 'OK', trailers: [], durationMs: 3 } }
    const live = { [manual.id]: done, [kept.id]: done, [hidden.id]: running }
    expect(savedWorkspace(ws, live).responses).toEqual({ [kept.id]: done })
    const agent: Workspace = { ...ws, tabs: [{ ...manual, createdBy: 'agent' }] }
    expect(savedWorkspace(agent, live).responses).toEqual({ [manual.id]: done })
    expect(savedWorkspace(ws, { [hidden.id]: done }).responses).toEqual({ [hidden.id]: done })
  })
})
