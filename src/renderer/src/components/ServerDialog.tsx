import { useState } from 'react'
import type { GrpcServerConfig, HttpServerConfig, ServerConfig } from '@shared/types'
import { newId } from '../model'

interface Props {
  initial?: ServerConfig
  defaultTimeoutMs: number
  onSave: (server: ServerConfig) => void
  onDelete?: () => void
  onClose: () => void
}

function blankGrpc(id: string, timeoutMs: number): GrpcServerConfig {
  return {
    id,
    kind: 'grpc',
    name: '',
    address: '',
    tls: { enabled: false },
    schema: { type: 'reflection' },
    timeoutMs
  }
}

function blankHttp(id: string, timeoutMs: number): HttpServerConfig {
  return { id, kind: 'http', name: '', baseUrl: '', timeoutMs }
}

function PathList({
  paths,
  onChange,
  pick,
  addLabel,
  emptyLabel
}: {
  paths: string[]
  onChange: (paths: string[]) => void
  pick: () => Promise<string[]>
  addLabel: string
  emptyLabel: string
}) {
  return (
    <div className="path-list">
      {paths.length === 0 && <div className="muted small">{emptyLabel}</div>}
      {paths.map((p) => (
        <div className="path-item" key={p}>
          <span className="mono small" title={p}>
            {p}
          </span>
          <button className="icon-btn" title="Remove" onClick={() => onChange(paths.filter((x) => x !== p))}>
            ×
          </button>
        </div>
      ))}
      <button
        className="link add"
        onClick={async () => {
          const picked = await pick()
          if (picked.length) onChange([...new Set([...paths, ...picked])])
        }}
      >
        {addLabel}
      </button>
    </div>
  )
}

function FilePicker({ value, onChange, extensions, placeholder }: { value?: string; onChange: (v?: string) => void; extensions?: string[]; placeholder: string }) {
  return (
    <div className="input-row">
      <input className="input mono" value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value || undefined)} />
      <button
        className="btn small"
        onClick={async () => {
          const [file] = await window.api.pickPaths({ extensions })
          if (file) onChange(file)
        }}
      >
        Browse
      </button>
    </div>
  )
}

export function ServerDialog({ initial, defaultTimeoutMs, onSave, onDelete, onClose }: Props) {
  const [id] = useState(() => initial?.id ?? newId())
  const [grpc, setGrpc] = useState<GrpcServerConfig>(() => (initial?.kind === 'grpc' ? initial : blankGrpc(id, defaultTimeoutMs)))
  const [http, setHttp] = useState<HttpServerConfig>(() => (initial?.kind === 'http' ? initial : blankHttp(id, defaultTimeoutMs)))
  const [kind, setKind] = useState<'grpc' | 'http'>(initial?.kind ?? 'grpc')
  const [error, setError] = useState<string | null>(null)

  const server: ServerConfig = kind === 'grpc' ? grpc : http
  const timeoutSeconds = server.timeoutMs / 1000
  const setTimeoutSeconds = (s: string) => {
    const ms = Math.max(0, Math.round(Number(s) * 1000) || 0)
    if (kind === 'grpc') setGrpc({ ...grpc, timeoutMs: ms })
    else setHttp({ ...http, timeoutMs: ms })
  }

  const save = () => {
    if (kind === 'grpc') {
      if (!grpc.address.trim()) return setError('Enter the server address, for example localhost:50051.')
      if (grpc.schema.type === 'proto' && grpc.schema.files.length === 0) return setError('Add at least one .proto file.')
      onSave({ ...grpc, address: grpc.address.trim(), name: grpc.name.trim() })
    } else {
      if (!http.baseUrl.trim()) return setError('Enter the base URL, for example https://api.example.com.')
      onSave({ ...http, baseUrl: http.baseUrl.trim(), name: http.name.trim(), spec: http.spec?.trim() || undefined })
    }
  }

  const schema = grpc.schema
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="modal-head">
          <h2>{initial ? 'Edit server' : 'Add server'}</h2>
          {!initial && (
            <span className="segmented">
              <button className={kind === 'grpc' ? 'active' : ''} onClick={() => setKind('grpc')}>
                gRPC
              </button>
              <button className={kind === 'http' ? 'active' : ''} onClick={() => setKind('http')}>
                HTTP
              </button>
            </span>
          )}
        </div>

        <div className="modal-body">
          {kind === 'grpc' ? (
            <>
              <label className="form-row">
                <span>Address</span>
                <input
                  autoFocus
                  className="input mono"
                  placeholder="localhost:50051"
                  value={grpc.address}
                  onChange={(e) => setGrpc({ ...grpc, address: e.target.value })}
                />
              </label>
              <label className="form-row">
                <span>Name</span>
                <input className="input" placeholder="Optional, defaults to the address" value={grpc.name} onChange={(e) => setGrpc({ ...grpc, name: e.target.value })} />
              </label>

              <div className="form-row">
                <span>Services from</span>
                <span className="segmented">
                  <button className={schema.type === 'reflection' ? 'active' : ''} onClick={() => setGrpc({ ...grpc, schema: { type: 'reflection' } })}>
                    Server reflection
                  </button>
                  <button
                    className={schema.type === 'proto' ? 'active' : ''}
                    onClick={() => setGrpc({ ...grpc, schema: schema.type === 'proto' ? schema : { type: 'proto', files: [], importPaths: [] } })}
                  >
                    .proto files
                  </button>
                </span>
              </div>
              {schema.type === 'proto' && (
                <>
                  <div className="form-row top">
                    <span>Files</span>
                    <PathList
                      paths={schema.files}
                      onChange={(files) => setGrpc({ ...grpc, schema: { ...schema, files } })}
                      pick={() => window.api.pickPaths({ multiple: true, extensions: ['proto'], title: 'Choose .proto files' })}
                      addLabel="+ Add files"
                      emptyLabel="No files yet"
                    />
                  </div>
                  <div className="form-row top">
                    <span>Import paths</span>
                    <PathList
                      paths={schema.importPaths}
                      onChange={(importPaths) => setGrpc({ ...grpc, schema: { ...schema, importPaths } })}
                      pick={() => window.api.pickPaths({ directory: true, multiple: true, title: 'Choose import roots' })}
                      addLabel="+ Add folder"
                      emptyLabel="The folders of the files are used"
                    />
                  </div>
                </>
              )}

              <label className="form-row">
                <span>TLS</span>
                <span className="check">
                  <input type="checkbox" checked={grpc.tls.enabled} onChange={(e) => setGrpc({ ...grpc, tls: { ...grpc.tls, enabled: e.target.checked } })} />
                  Use TLS
                </span>
              </label>
              {grpc.tls.enabled && (
                <>
                  <div className="form-row">
                    <span>CA certificate</span>
                    <FilePicker value={grpc.tls.caPath} placeholder="System certificates" onChange={(caPath) => setGrpc({ ...grpc, tls: { ...grpc.tls, caPath } })} />
                  </div>
                  <div className="form-row">
                    <span>Client cert</span>
                    <FilePicker value={grpc.tls.certPath} placeholder="Optional" onChange={(certPath) => setGrpc({ ...grpc, tls: { ...grpc.tls, certPath } })} />
                  </div>
                  <div className="form-row">
                    <span>Client key</span>
                    <FilePicker value={grpc.tls.keyPath} placeholder="Optional" onChange={(keyPath) => setGrpc({ ...grpc, tls: { ...grpc.tls, keyPath } })} />
                  </div>
                  <label className="form-row">
                    <span />
                    <span className="check">
                      <input
                        type="checkbox"
                        checked={Boolean(grpc.tls.skipHostnameCheck)}
                        onChange={(e) => setGrpc({ ...grpc, tls: { ...grpc.tls, skipHostnameCheck: e.target.checked } })}
                      />
                      Skip hostname verification
                    </span>
                  </label>
                </>
              )}
              <label className="form-row">
                <span>Authority</span>
                <input
                  className="input mono"
                  placeholder="Optional :authority override"
                  value={grpc.tls.authority ?? ''}
                  onChange={(e) => setGrpc({ ...grpc, tls: { ...grpc.tls, authority: e.target.value || undefined } })}
                />
              </label>
            </>
          ) : (
            <>
              <label className="form-row">
                <span>Base URL</span>
                <input
                  autoFocus
                  className="input mono"
                  placeholder="https://api.example.com"
                  value={http.baseUrl}
                  onChange={(e) => setHttp({ ...http, baseUrl: e.target.value })}
                />
              </label>
              <label className="form-row">
                <span>Name</span>
                <input className="input" placeholder="Optional, defaults to the URL" value={http.name} onChange={(e) => setHttp({ ...http, name: e.target.value })} />
              </label>
              <div className="form-row">
                <span>OpenAPI spec</span>
                <FilePicker
                  value={http.spec}
                  extensions={['json', 'yaml', 'yml']}
                  placeholder="Optional URL or file, e.g. …/swagger.json"
                  onChange={(spec) => setHttp({ ...http, spec })}
                />
              </div>
            </>
          )}
          <label className="form-row">
            <span>Timeout</span>
            <span className="input-row">
              <input className="input mono timeout" type="number" min={0} step={1} value={timeoutSeconds} onChange={(e) => setTimeoutSeconds(e.target.value)} />
              <span className="muted small">seconds, 0 for none</span>
            </span>
          </label>
          {error && <div className="error-box">{error}</div>}
        </div>

        <div className="modal-foot">
          {onDelete && (
            <button className="btn danger" onClick={onDelete}>
              Remove server
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            {initial ? 'Save' : 'Add'}
          </button>
        </div>
      </div>
    </div>
  )
}
