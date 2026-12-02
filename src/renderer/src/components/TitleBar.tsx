import { useEffect, useRef, useState } from 'react'
import type { ServerConfig, TabState } from '@shared/types'
import { tabTitle } from '../model'

interface Props {
  tabs: TabState[]
  activeTabId?: string
  servers: ServerConfig[]
  runningTabs: Set<string>
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  onActivate: (id: string) => void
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
        onMouseDown={(e) => e.stopPropagation()}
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
  activeTabId,
  servers,
  runningTabs,
  sidebarCollapsed,
  onToggleSidebar,
  onActivate,
  onRename,
  onClose,
  onNew
}: Props) {
  const tabsRef = useRef<HTMLDivElement>(null)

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
      <div className="tabs" ref={tabsRef}>
        {tabs.map((tab) => {
          const server = servers.find((s) => s.id === tab.serverId)
          const title = tabTitle(tab, server)
          const tooltip = [title, tab.description, tab.createdBy === 'agent' ? 'Opened by an agent' : '', 'Double click to rename']
            .filter(Boolean)
            .join('\n')
          return (
            <div
              key={tab.id}
              className={`tab ${tab.id === activeTabId ? 'active' : ''}`}
              onMouseDown={(e) => e.button === 0 && onActivate(tab.id)}
              onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
              title={tooltip}
            >
              {runningTabs.has(tab.id) ? (
                <span className="spinner tiny" />
              ) : (
                tab.createdBy === 'agent' && <span className="agent-mark">✦</span>
              )}
              <TabTitle tab={tab} title={title} onRename={(t) => onRename(tab.id, t)} />
              <button
                className="tab-close"
                title="Close tab (⌘W)"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onClose(tab.id)}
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
