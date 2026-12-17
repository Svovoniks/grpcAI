import { Activity, useLayoutEffect, useRef, useState } from 'react'
import type { AgentPage, ResponseState, TabState, Workspace } from '@shared/types'
import { CUSTOM_OPERATION, httpBody } from '@shared/types'
import { useReorder } from '../hooks/useReorder'
import { methodKey, serverLabel, tabTitle, type Move, type SchemaState } from '../model'
import { tabLink, type OpenAction } from '../pages'
import { prepareCall } from '../requests'
import { JsonView } from './JsonView'
import { ReportFind } from './ReportFind'
import { RunMark } from './RunMark'
import { ResponsePane } from './ResponsePane'

interface Props {
  workspace: Workspace
  collapsed: boolean
  page?: AgentPage
  previewId?: string
  preview?: TabState
  schema?: SchemaState
  response?: ResponseState
  onSelect: (id: string) => void
  onMove: (move: Move) => void
  onPreview: (id?: string) => void
  canRun: boolean
  onOpen: (id: string, action?: OpenAction) => void
  onDelete: (page: AgentPage) => void
  onSettings: () => void
}

// Keep positions across unmounts without retaining deleted or replaced reports.
const reportPositions = new WeakMap<AgentPage, ScrollToOptions>()

const reportHead = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<style>
  :root { color-scheme: light dark; --accent: light-dark(#2f6fde, #83adff); --line: light-dark(#e1e4ea, #363c47) }
  body { margin: 24px; font: 14px/1.55 system-ui, sans-serif; color: light-dark(#1d2129, #e4e6eb); overflow-wrap: anywhere }
  h1, h2, h3 { line-height: 1.25; letter-spacing: -.025em }
  a { color: var(--accent); text-underline-offset: 3px }
  a[href^="grpcai://run/"]::before { content: "▶ "; font-size: .85em }
  table { width: 100%; border-collapse: collapse }
  td, th { text-align: left; padding: 8px; border-bottom: 1px solid var(--line) }
  pre { overflow: auto }
  ::highlight(matches) { background-color: #ffe580; color: #242424 }
  ::highlight(current) { background-color: #ff9933; color: #171717 }
</style>`

function Report({ page, onPreview, onOpen, onRunLinks, onField }: Pick<Props, 'onPreview' | 'onOpen'> & {
  page: AgentPage
  onRunLinks: (present: boolean) => void
  onField: (event: Event) => void
}) {
  const [doc, setDoc] = useState<Document>()
  useLayoutEffect(() => {
    const el = doc?.scrollingElement
    if (!el) return
    const position = reportPositions.get(page)
    if (position) el.scrollTo({ ...position, behavior: 'instant' })
    return () => { reportPositions.set(page, { top: el.scrollTop, left: el.scrollLeft }) }
  }, [page, doc])

  // Same-origin access lets the parent handle links while the sandbox disables scripts.
  return (
    <>
      {doc && <ReportFind doc={doc} />}
      <iframe
        className="report"
        title={page.title}
        sandbox="allow-same-origin"
        srcDoc={reportHead + page.html}
        onLoad={(event) => {
          const doc = event.currentTarget.contentDocument
          if (!doc) return
          setDoc(doc)
          doc.addEventListener('focusin', onField)
          doc.addEventListener('pointerdown', onField)
          const links = doc.querySelectorAll('a[href],area[href]')
          onRunLinks([...links].some((link) => tabLink(link.getAttribute('href'))?.action === 'run'))
          doc.addEventListener('auxclick', (e) => e.preventDefault())
          doc.addEventListener('click', (e) => {
            const link = (e.target as Element).closest('a,area')
            if (!link) return
            e.preventDefault()
            const target = tabLink(link.getAttribute('href'))
            if (!target || (target.action === 'run' && !e.isTrusted)) return
            if (e.metaKey || e.ctrlKey) onOpen(target.id, 'background')
            else if (target.action === 'preview') onPreview(target.id)
            else onOpen(target.id, target.action)
          })
        }}
      />
    </>
  )
}

export function Pages({ workspace, collapsed, page, previewId, preview, response, schema, canRun, onSelect, onMove, onPreview, onOpen, onDelete, onSettings }: Props) {
  const [query, setQuery] = useState('')
  const [hasRunLinks, setHasRunLinks] = useState(false)
  const field = useRef<WeakRef<HTMLElement> | null>(null)
  const reorder = useReorder('vertical', onMove)
  const visible = workspace.pages.filter((p) => p.title.toLowerCase().includes(query.trim().toLowerCase()))
  const server = workspace.servers.find((s) => s.id === preview?.serverId)
  const key = methodKey(preview?.service ?? '', preview?.method ?? '')
  const call = preview && prepareCall(preview, server, schema)
  const draft = call && typeof call !== 'string' ? call.request : undefined
  const http = draft && 'path' in draft ? draft : preview?.httpDrafts[key]
  const target = http ? `${http.method} ${http.path}` : [preview?.service, preview?.method].filter((s) => s && s !== CUSTOM_OPERATION).join(' / ')
  const body = http ? httpBody(http) : draft?.body ?? preview?.drafts[key]
  const params = preview?.httpDrafts[key]?.params

  function rememberField(event: { target: EventTarget | null }) {
    const target = event.target as HTMLElement
    // A field must not keep a replaced report document alive.
    field.current = target.matches('input, textarea, select') || target.isContentEditable ? new WeakRef(target) : null
  }

  const focusHandlers = { onFocusCapture: rememberField, onPointerDownCapture: rememberField }
  useLayoutEffect(() => {
    if (!document.querySelector('.modal-backdrop')) field.current?.deref()?.focus({ preventScroll: true })
  }, [])

  return (
    <>
      <div className={`main ${collapsed ? 'sidebar-collapsed' : ''}`} {...focusHandlers}>
        <Activity mode={collapsed ? 'hidden' : 'visible'}>
          <aside className="sidebar">
            <input className="input search" placeholder="Search pages" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="server-list" {...reorder.list}>
              {visible.map((p) => (
                <button
                  key={p.id}
                  {...reorder.item(p.id)}
                  className={`server-item page-item ${p.id === page?.id ? 'active' : ''}`}
                  onClick={() => onSelect(p.id)}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                    <path d="M3 1.5h6.5l4 4v9H3zM9.5 1.5v4h4M5.5 8h5.5M5.5 11h4" />
                  </svg>
                  <div className="server-item-text">
                    <div className="server-item-name" title={p.title}>{p.title}</div>
                    <div className="server-item-meta">
                      {new Date(p.updatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      {' · '}{p.tabIds.length} request{p.tabIds.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              ))}
              {!visible.length && <div className="empty small">{query ? 'No matching pages.' : 'No pages yet.'}</div>}
            </div>
            <div className="sidebar-foot">
              <button className="add-server" onClick={onSettings}>Settings</button>
            </div>
          </aside>
        </Activity>
        <div className="workspace">
          {page ? (
            <>
              <div className="report-bar">
                <span className="agent-mark">✦</span>
                <strong className="tab-title">{page.title}</strong>
                <span className="spacer" />
                {hasRunLinks && (
                  <span className="muted small">
                    {canRun ? 'Links marked ▶ send immediately' : 'Agent runs are off. ▶ links open drafts only.'}
                  </span>
                )}
                <button className="link" onClick={() => onDelete(page)}>Delete page</button>
              </div>
              <Report key={page.id} page={page} onPreview={onPreview} onOpen={onOpen} onRunLinks={setHasRunLinks} onField={rememberField} />
            </>
          ) : (
            <div className="placeholder">
              <strong>Agent reports</strong>
              <span>Ask your agent to run tests with hidden requests and use create_page to link the results here.</span>
            </div>
          )}
        </div>
      </div>
      {previewId && (
        <div className="request-preview" key={previewId} {...focusHandlers}>
          <div className="report-bar">
            {preview ? (
              <>
                <strong className="tab-title">{tabTitle(preview, server)}</strong>
                <span className="muted small tab-title">
                  {[server && serverLabel(server), target].filter(Boolean).join(' / ')}
                </span>
                <span className="spacer" />
                <RunMark response={response} />
                {preview.hidden && (
                  <button className="link" title="Keep in Requests and stay on this page" onClick={() => onOpen(preview.id, 'keep')}>Keep</button>
                )}
                <button className="btn primary small" onClick={() => onOpen(preview.id)}>Open in Requests</button>
              </>
            ) : (
              <span className="spacer muted">This request is no longer available.</span>
            )}
            <button className="icon-btn" title="Close preview" aria-label="Close preview" onClick={() => onPreview()}>×</button>
          </div>
          {preview && (
            <div className="preview-panes">
              <section className="pane">
                <div className="pane-tabs"><span className="pane-tab active">Request</span></div>
                <div className="response-body">
                  {preview.description && <p className="muted">{preview.description}</p>}
                  {params && Object.keys(params).length > 0 && <JsonView text={JSON.stringify({ params }, null, 2)} />}
                  {body ? <JsonView text={body} /> : <span className="muted">{http ? 'No request body' : 'No draft available'}</span>}
                </div>
              </section>
              {response ? (
                <ResponsePane
                  response={response}
                  streaming={false}
                  onCancel={() => void window.api.cancelCall(response.callId)}
                />
              ) : (
                <div className="placeholder response-pane">No response yet. Open this draft in Requests to send it.</div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
