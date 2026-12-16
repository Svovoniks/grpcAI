import type { AgentPage, ResponseState, TabState, Workspace } from '@shared/types'
import { isAgentRequest, newTab } from './model'

export type OpenAction = 'open' | 'keep' | 'run'

export function tabLink(href: string | null): { id: string; action: 'preview' | 'open' | 'run' } | undefined {
  const match = href?.match(/^grpcai:\/\/(tabs|requests|run)\/([a-zA-Z0-9_-]+)$/)
  if (match) return { id: match[2], action: match[1] === 'tabs' ? 'preview' : match[1] === 'requests' ? 'open' : 'run' }
}

export function linkedTabs(html: string): string[] {
  const template = document.createElement('template')
  template.innerHTML = html
  const ids = new Set<string>()
  for (const link of template.content.querySelectorAll('a[href],area[href]')) {
    const id = tabLink(link.getAttribute('href'))?.id
    if (id) ids.add(id)
  }
  return [...ids]
}

export function isLinked(pages: AgentPage[], id: string): boolean {
  return pages.some((page) => page.tabIds.includes(id))
}

export function ensureActiveTab(ws: Workspace, view: TabState['view'], index = 0): Workspace {
  const visible = ws.tabs.filter((t) => !t.hidden)
  if (visible.some((t) => t.id === ws.activeTabId)) return ws
  const next = visible[Math.min(index, visible.length - 1)]
  if (next) return { ...ws, activeTabId: next.id }
  const tab = newTab(view)
  return { ...ws, tabs: [...ws.tabs, tab], activeTabId: tab.id }
}

export function openRequest(ws: Workspace, id: string, action: OpenAction = 'open'): Workspace {
  return {
    ...ws,
    tabs: ws.tabs.map((t) => (t.id === id && t.hidden ? { ...t, hidden: false } : t)),
    activeTabId: id,
    ui: { ...ws.ui, pagesOpen: action === 'keep' }
  }
}

export function closeRequest(ws: Workspace, id: string, view: TabState['view']): Workspace {
  const index = ws.tabs.filter((t) => !t.hidden).findIndex((t) => t.id === id)
  const tabs = isLinked(ws.pages, id)
    ? ws.tabs.map((t) => (t.id === id ? { ...t, hidden: true } : t))
    : ws.tabs.filter((t) => t.id !== id)
  return ensureActiveTab({ ...ws, tabs }, view, Math.max(0, index))
}

export function removePage(ws: Workspace, page: AgentPage): Workspace {
  const pages = ws.pages.filter((p) => p.id !== page.id)
  const tabs = ws.tabs.filter((t) => !t.hidden || !page.tabIds.includes(t.id) || isLinked(pages, t.id))
  return { ...ws, pages, tabs, ui: { ...ws.ui, pageId: pages[0]?.id } }
}

export function savedWorkspace(ws: Workspace, live: Record<string, ResponseState>): Workspace {
  const responses: Record<string, ResponseState> = {}
  const linked = new Set(ws.pages.flatMap((p) => p.tabIds))
  for (const t of ws.tabs) {
    if ((t.hidden || isAgentRequest(t) || linked.has(t.id)) && live[t.id]?.end) responses[t.id] = live[t.id]
  }
  return { ...ws, responses }
}
