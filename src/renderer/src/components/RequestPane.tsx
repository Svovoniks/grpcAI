import { useState } from 'react'
import type { GrpcSchema, HttpDraft, HttpSchema, MetadataEntry, ServerConfig, TabState } from '@shared/types'
import { CUSTOM_OPERATION } from '@shared/types'
import { defaultGrpcBody, defaultHttpDraft, findMethod, findOperation, isAgentRequest, methodKey } from '../model'
import { JsonEditor } from './JsonEditor'
import { KeyValueEditor } from './KeyValueEditor'
import { Select } from './Select'
import { TabDescription } from './TabDescription'
import { RequestForm } from './MessageForm'

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

interface Props {
  tab: TabState
  server: ServerConfig
  schema: GrpcSchema | HttpSchema
  notesExpanded: boolean
  onNotesExpandedChange: (expanded: boolean) => void
  onUpdate: (fn: (tab: TabState) => TabState) => void
}

export function RequestPane({ tab, server, schema, notesExpanded, onNotesExpandedChange, onUpdate }: Props) {
  const [section, setSection] = useState<'request' | 'metadata'>('request')
  const isGrpc = server.kind === 'grpc'
  const enabledMetadata = tab.metadata.filter((m) => m.enabled && m.key).length

  return (
    <section className="pane request-pane">
      <div className="pane-tabs">
        <button className={`pane-tab ${section === 'request' ? 'active' : ''}`} onClick={() => setSection('request')}>
          Request
        </button>
        <button className={`pane-tab ${section === 'metadata' ? 'active' : ''}`} onClick={() => setSection('metadata')}>
          {isGrpc ? 'Metadata' : 'Headers'}
          {enabledMetadata > 0 && <span className="count">{enabledMetadata}</span>}
        </button>
        <span className="spacer" />
        {isGrpc && section === 'request' && (
          <span className="view-switch">
            <button className={tab.view === 'form' ? 'active' : ''} onClick={() => onUpdate((t) => ({ ...t, view: 'form' }))}>
              Form
            </button>
            <span className="muted">·</span>
            <button className={tab.view === 'json' ? 'active' : ''} onClick={() => onUpdate((t) => ({ ...t, view: 'json' }))}>
              JSON
            </button>
          </span>
        )}
      </div>
      {tab.description && (
        <TabDescription
          description={tab.description}
          byAgent={isAgentRequest(tab)}
          expanded={notesExpanded}
          onExpandedChange={onNotesExpandedChange}
        />
      )}
      <div className="pane-body">
        {section === 'metadata' ? (
          <KeyValueEditor
            entries={tab.metadata}
            keyPlaceholder={isGrpc ? 'key' : 'header'}
            hint={isGrpc ? 'Keys ending in -bin take base64 values.' : undefined}
            onChange={(metadata: MetadataEntry[]) => onUpdate((t) => ({ ...t, metadata }))}
          />
        ) : schema.kind === 'grpc' ? (
          <GrpcRequest tab={tab} schema={schema} onUpdate={onUpdate} />
        ) : (
          <HttpRequest tab={tab} schema={schema} onUpdate={onUpdate} />
        )}
      </div>
    </section>
  )
}

function GrpcRequest({ tab, schema, onUpdate }: { tab: TabState; schema: GrpcSchema; onUpdate: Props['onUpdate'] }) {
  const method = findMethod(schema, tab.service, tab.method)
  if (!method) return <div className="empty">Pick a method.</div>
  const key = methodKey(tab.service!, method.name)
  const text = tab.drafts[key] ?? defaultGrpcBody(method)
  const setText = (value: string) => onUpdate((t) => ({ ...t, drafts: { ...t.drafts, [key]: value } }))

  if (tab.view === 'json') {
    return (
      <div className="editor-fill">
        <JsonEditor value={text} onChange={setText} />
      </div>
    )
  }
  return (
    <div className="form-scroll">
      <div className="muted small type-line mono">{method.requestType}</div>
      <RequestForm schema={schema} method={method} text={text} onChange={setText} />
    </div>
  )
}

function HttpRequest({ tab, schema, onUpdate }: { tab: TabState; schema: HttpSchema; onUpdate: Props['onUpdate'] }) {
  const opId = tab.method ?? CUSTOM_OPERATION
  const op = opId === CUSTOM_OPERATION ? undefined : findOperation(schema, tab.service, opId)
  const key = methodKey(tab.service ?? '', opId)
  const draft = tab.httpDrafts[key] ?? defaultHttpDraft(op)
  const update = (patch: Partial<HttpDraft>) =>
    onUpdate((t) => ({ ...t, httpDrafts: { ...t.httpDrafts, [key]: { ...draft, ...patch } } }))
  const hasBody = draft.method !== 'GET' && draft.method !== 'HEAD'

  return (
    <div className="form-scroll http-request">
      {op ? (
        <div className="http-op">
          <span className={`method-tag m-${draft.method.toLowerCase()}`}>{draft.method}</span>
          <span className="mono">{draft.path}</span>
          {op.summary && <div className="muted small">{op.summary}</div>}
        </div>
      ) : (
        <div className="input-row">
          <Select
            className="method-select"
            value={draft.method}
            options={HTTP_METHODS.map((m) => ({ value: m }))}
            onChange={(method) => update({ method })}
          />
          <input
            className="input mono"
            value={draft.path}
            placeholder="/v1/items?limit=10"
            spellCheck={false}
            onChange={(e) => update({ path: e.target.value })}
          />
        </div>
      )}

      {op && op.params.length > 0 && (
        <div className="fields">
          {op.params.map((p) => (
            <div className="field" key={`${p.in}:${p.name}`}>
              <div className="field-label" title={p.description}>
                <span className="field-name">
                  {p.name}
                  {p.required && <span className="required">*</span>}
                </span>
                <span className="field-type">{p.in}</span>
              </div>
              <input
                className="input mono"
                value={draft.params[p.name] ?? ''}
                placeholder={p.description ?? ''}
                spellCheck={false}
                onChange={(e) => update({ params: { ...draft.params, [p.name]: e.target.value } })}
              />
            </div>
          ))}
        </div>
      )}

      {hasBody && (
        <div className="http-body">
          <div className="section-title">Body</div>
          <div className="editor-box">
            <JsonEditor value={draft.body} onChange={(body) => update({ body })} />
          </div>
        </div>
      )}
    </div>
  )
}
