import { useEffect, useRef, useState } from 'react'
import type { ResponseState, ServerConfig, TabState } from '@shared/types'
import { RunMark } from './RunMark'
import { useReorder } from '../hooks/useReorder'
import { isAgentRequest, tabTitle, type Move } from '../model'

interface Props {
  tabs: TabState[]
  pagesOpen: boolean
  pageCount: number
  onSwitch: (pages: boolean) => void
  activeTabId?: string
  servers: ServerConfig[]
  responses: Record<string, ResponseState | undefined>
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  onActivate: (id: string) => void
  onMove: (move: Move) => void
  onRename: (id: string, title: string) => void
  onClose: (id: string) => void
  onNew: () => void
}

const isMac = navigator.userAgent.includes('Mac')

function TabTitle({ tab, title, onRename }: { tab: TabState; title: string; onRename: (title: string) => void }) {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <input
        autoFocus
        className="tab-rename"
        defaultValue={tab.title ?? title}
        onClick={(e) => e.stopPropagation()}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          setEditing(false)
          onRename(e.target.value.trim())
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') setEditing(false)
        }}
      />
    )
  }
  return (
    <span className="tab-title" onDoubleClick={() => setEditing(true)}>
      {title}
    </span>
  )
}

export function TitleBar({
  tabs,
  pagesOpen,
  pageCount,
  onSwitch,
  activeTabId,
  servers,
  responses,
  sidebarCollapsed,
  onToggleSidebar,
  onActivate,
  onMove,
  onRename,
  onClose,
  onNew
}: Props) {
  const tabsRef = useRef<HTMLDivElement>(null)
  const reorder = useReorder('horizontal', onMove)

  useEffect(() => {
    if (!pagesOpen) tabsRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pagesOpen, activeTabId])

  // A vertical mouse wheel scrolls the tab strip horizontally. React wheel handlers are
  // passive, so a native listener is needed to call preventDefault.
  useEffect(() => {
    const el = tabsRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      if (el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      const step = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY
      el.scrollLeft += step
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <header className={`titlebar ${isMac ? 'mac' : ''}`}>
      <span className="brand">grpcAI</span>
      <nav className="workspace-switch" aria-label="Workspace">
        <button aria-pressed={pagesOpen} onClick={() => onSwitch(true)}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <rect x="4.5" y="1.5" width="9" height="11" rx="1.5" />
            <path d="M2 4v9q0 1.5 1.5 1.5H11M7 5h4M7 8h4" />
          </svg>
          Pages <span className="count">{pageCount}</span>
        </button>
        <button aria-pressed={!pagesOpen} onClick={() => onSwitch(false)}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M2 5h12l-3.5-3.5M14 11H2l3.5 3.5" />
          </svg>
          Requests <span className="count">{tabs.length}</span>
        </button>
      </nav>
      <button
        className={`sidebar-toggle ${sidebarCollapsed ? '' : 'on'}`}
        title={`${sidebarCollapsed ? 'Show' : 'Hide'} sidebar (⌘B)`}
        onClick={onToggleSidebar}
      >
        <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true">
          <rect x="0.75" y="0.75" width="14.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <rect x="1.5" y="1.5" width="4.5" height="11" rx="1.5" fill="currentColor" opacity={sidebarCollapsed ? 0 : 0.55} />
          <line x1="6" y1="1" x2="6" y2="13" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <div className="tabs" hidden={pagesOpen} ref={tabsRef} {...reorder.list}>
        {tabs.map((tab) => {
          const server = servers.find((s) => s.id === tab.serverId)
          const title = tabTitle(tab, server)
          const agent = tab.createdBy === 'agent' ? 'Opened by an agent' : tab.agentPrepared ? 'Prepared by an agent' : ''
          const tooltip = [title, tab.description, agent, 'Drag to reorder · Double click to rename']
            .filter(Boolean)
            .join('\n')
          return (
            <div
              key={tab.id}
              {...reorder.item(tab.id)}
              className={`tab ${tab.id === activeTabId ? 'active' : ''}`}
              onClick={() => onActivate(tab.id)}
              onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
              title={tooltip}
            >
              {isAgentRequest(tab) ? (
                <>
                  <span className="agent-mark">✦</span>
                  <RunMark response={responses[tab.id]} compact />
                </>
              ) : responses[tab.id]?.running && <span className="spinner tiny" />}
              <TabTitle tab={tab} title={title} onRename={(t) => onRename(tab.id, t)} />
              <button
                className="tab-close"
                title="Close tab (⌘W)"
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(tab.id)
                }}
              >
                ×
              </button>
            </div>
          )
        })}
        <button className="tab-new" title="New tab (⌘T)" onClick={onNew}>
          +
        </button>
      </div>
    </header>
  )
}
