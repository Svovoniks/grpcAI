import { describe, expect, it, vi } from 'vitest'
import type { AgentPage, ResponseState, Workspace } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/settings'
import { runTool, type AgentContext } from '../../src/renderer/src/agent'
import { newTab } from '../../src/renderer/src/model'
import { closeRequest, ensureActiveTab, removePage, savedWorkspace, tabLink } from '../../src/renderer/src/pages'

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
      closeTab: vi.fn(),
      startCall: vi.fn()
    }
    const result = await runTool(ctx, tool, { server: 'api', method: 'custom', hidden: true, focus: true })
    expect(putTab).toHaveBeenCalledWith(expect.objectContaining({ hidden: true }), false)
    const tab = putTab.mock.calls[0][0]
    const summary = { link: `grpcai://tabs/${tab.id}`, hidden: true }
    expect(result).toMatchObject(tool === 'run_query' ? summary : { opened: summary })
    expect(tabLink(summary.link)).toBe(tab.id)
  })

  it('only accepts direct internal request links', () => {
    expect(tabLink('https://example.com/grpcai://tabs/id')).toBeUndefined()
    expect(tabLink('grpcai://tabs/id/send')).toBeUndefined()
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
    expect(savedWorkspace(ws, { [hidden.id]: done }).responses).toEqual({ [hidden.id]: done })
  })
})
