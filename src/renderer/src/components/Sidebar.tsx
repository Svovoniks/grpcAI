import { useState } from 'react'
import type { ServerConfig } from '@shared/types'
import type { SchemaState } from '../model'
import { serverLabel } from '../model'

interface Props {
  servers: ServerConfig[]
  schemas: Record<string, SchemaState>
  selectedServerId?: string
  onSelect: (serverId: string, newTab: boolean) => void
  onAddServer: () => void
  onEditServer: (server: ServerConfig) => void
  onReload: (server: ServerConfig) => void
  onOpenSettings: () => void
}

function address(server: ServerConfig): string {
  return server.kind === 'grpc' ? server.address : server.baseUrl
}

function summary(state?: SchemaState): string {
  if (state?.status !== 'ready') return ''
  const schema = state.schema
  if (schema.kind === 'grpc') {
    const n = schema.services.length
    return `${n} service${n === 1 ? '' : 's'}`
  }
  const n = schema.groups.reduce((sum, g) => sum + g.operations.length, 0)
  return n ? `${n} operation${n === 1 ? '' : 's'}` : 'custom requests'
}

export function Sidebar({ servers, schemas, selectedServerId, onSelect, onAddServer, onEditServer, onReload, onOpenSettings }: Props) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const visible = servers.filter(
    (s) => !q || serverLabel(s).toLowerCase().includes(q) || address(s).toLowerCase().includes(q)
  )

  return (
    <aside className="sidebar">
      <input className="input search" placeholder="Search servers" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="server-list">
        {servers.length === 0 && (
          <div className="empty small">
            No servers yet.
            <br />
            Add one to load its services.
          </div>
        )}
        {servers.length > 0 && visible.length === 0 && <div className="empty small">No servers match.</div>}
        {visible.map((server) => {
          const state = schemas[server.id]
          const active = server.id === selectedServerId
          return (
            <div key={server.id} className="server-entry">
              <div
                className={`server-item ${active ? 'active' : ''}`}
                title={`${address(server)}\n⌘-click opens in a new tab`}
                onClick={(e) => onSelect(server.id, e.metaKey || e.ctrlKey)}
                onAuxClick={(e) => e.button === 1 && onSelect(server.id, true)}
              >
                <div className="server-item-text">
                  <div className="server-item-name">
                    {serverLabel(server)}
                    {server.kind === 'http' && <span className="kind-tag">HTTP</span>}
                  </div>
                  <div className="server-item-meta">
                    {state?.status === 'loading' ? 'Loading…' : state?.status === 'error' ? 'Failed to load' : summary(state)}
                  </div>
                </div>
                {state?.status === 'loading' && <span className="spinner" />}
                {state?.status === 'error' && <span className="error-dot" title={state.error} />}
                <span className="server-actions">
                  <button
                    className="icon-btn"
                    title="Reload services"
                    onClick={(e) => {
                      e.stopPropagation()
                      onReload(server)
                    }}
                  >
                    ↻
                  </button>
                  <button
                    className="icon-btn"
                    title="Edit server"
                    onClick={(e) => {
                      e.stopPropagation()
                      onEditServer(server)
                    }}
                  >
                    ✎
                  </button>
                </span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="sidebar-foot">
        <button className="add-server" onClick={onAddServer}>
          + Add server
        </button>
        <button className="icon-btn settings-btn" title="Settings (⌘,)" aria-label="Settings" onClick={onOpenSettings}>
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.56-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.38 1.04.7 1.63.94l.36 2.54c.04.24.25.42.49.42h3.8c.24 0 .45-.18.49-.42l.36-2.54c.59-.24 1.13-.56 1.63-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z"
            />
          </svg>
        </button>
      </div>
    </aside>
  )
}
