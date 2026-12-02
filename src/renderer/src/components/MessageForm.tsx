import { useEffect, useState, type JSX } from 'react'
import type { FieldInfo, GrpcSchema, MethodInfo } from '@shared/types'
import {
  WKT_JSON_TYPES,
  WRAPPER_SCALARS,
  defaultValue,
  fieldTypeLabel,
  isInt64,
  nowTimestamp,
  scalarDefault
} from '../model'

type Obj = Record<string, unknown>

interface FormProps {
  schema: GrpcSchema
  method: MethodInfo
  text: string
  onChange: (text: string) => void
}

// Form view of the request JSON. The JSON text stays the source of truth.
export function RequestForm({ schema, method, text, onChange }: FormProps) {
  let value: unknown
  try {
    value = text.trim() ? JSON.parse(text) : method.clientStreaming ? [] : {}
  } catch (e) {
    return (
      <div className="form-error">
        The request is not valid JSON, so the form cannot show it. Switch to JSON to fix it.
        <div className="muted small">{(e as Error).message}</div>
      </div>
    )
  }
  const emit = (v: unknown) => onChange(JSON.stringify(v, null, 2))

  if (method.clientStreaming) {
    if (!Array.isArray(value)) {
      return <div className="form-error">A client streaming request must be a JSON array of messages.</div>
    }
    const list = value as unknown[]
    return (
      <div className="stream-messages">
        {list.map((item, i) => (
          <div className="stream-message" key={i}>
            <div className="stream-message-head">
              <span>Message {i + 1}</span>
              <button className="link" onClick={() => emit(list.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
            <MessageFields
              schema={schema}
              typeName={method.requestType}
              value={asObject(item)}
              onChange={(v) => emit(list.map((x, j) => (j === i ? v : x)))}
            />
          </div>
        ))}
        <button className="link add" onClick={() => emit([...list, {}])}>
          + Add message
        </button>
      </div>
    )
  }

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return <div className="form-error">The request must be a JSON object.</div>
  }
  return <MessageFields schema={schema} typeName={method.requestType} value={value as Obj} onChange={emit} />
}

function asObject(v: unknown): Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {}
}

interface MessageFieldsProps {
  schema: GrpcSchema
  typeName: string
  value: Obj
  onChange: (v: Obj) => void
}

function MessageFields({ schema, typeName, value, onChange }: MessageFieldsProps) {
  const msg = schema.messages[typeName]
  if (!msg) return <div className="muted small">Unknown message type {typeName}</div>
  if (!msg.fields.length) return <div className="muted small">No fields</div>

  const setField = (name: string, v: unknown) => {
    const next = { ...value }
    if (v === undefined) delete next[name]
    else next[name] = v
    onChange(next)
  }

  const renderedOneofs = new Set<string>()
  const rows: JSX.Element[] = []
  for (const field of msg.fields) {
    if (field.oneof) {
      if (renderedOneofs.has(field.oneof)) continue
      renderedOneofs.add(field.oneof)
      const members = msg.fields.filter((f) => f.oneof === field.oneof)
      rows.push(
        <OneofRow
          key={`oneof:${field.oneof}`}
          name={field.oneof}
          members={members}
          schema={schema}
          value={value}
          onChange={onChange}
        />
      )
      continue
    }
    rows.push(
      <FieldRow key={field.name} field={field} schema={schema} value={value[field.name]} onChange={(v) => setField(field.name, v)} />
    )
  }
  return <div className="fields">{rows}</div>
}

function FieldLabel({ field, onClear }: { field: FieldInfo; onClear?: () => void }) {
  return (
    <div className="field-label" title={field.comment}>
      <span className="field-name">{field.name}</span>
      <span className="field-type">
        {fieldTypeLabel(field)}
        {onClear && (
          <button className="icon-btn clear" title="Unset" onClick={onClear}>
            ×
          </button>
        )}
      </span>
    </div>
  )
}

interface FieldRowProps {
  field: FieldInfo
  schema: GrpcSchema
  value: unknown
  onChange: (v: unknown) => void
}

// A field has presence when unset differs from its default: messages, optional
// scalars and members of a oneof.
function hasPresence(field: FieldInfo): boolean {
  return field.kind === 'message' || field.optional
}

function FieldRow({ field, schema, value, onChange }: FieldRowProps) {
  const unset = value === undefined || value === null

  if (field.mapKey) {
    return (
      <div className="field">
        <FieldLabel field={field} onClear={!unset ? () => onChange(undefined) : undefined} />
        <MapEditor field={field} schema={schema} value={asObject(value)} onChange={onChange} />
      </div>
    )
  }
  if (field.repeated) {
    return (
      <div className="field">
        <FieldLabel field={field} onClear={!unset ? () => onChange(undefined) : undefined} />
        <ListEditor field={field} schema={schema} value={Array.isArray(value) ? value : []} onChange={onChange} />
      </div>
    )
  }
  if (hasPresence(field)) {
    return (
      <div className="field">
        <FieldLabel field={field} onClear={!unset ? () => onChange(undefined) : undefined} />
        {unset ? (
          <button className="unset" onClick={() => onChange(defaultValue(field, schema))}>
            not set
          </button>
        ) : (
          <ValueEditor field={field} schema={schema} value={value} onChange={onChange} />
        )}
      </div>
    )
  }
  // Plain proto3 scalars: leaving the default removes the key to keep the JSON short.
  const plainDefault = field.kind === 'enum' ? schema.enums[field.typeName!]?.values[0]?.name : scalarDefault(field.scalar!)
  return (
    <div className="field">
      <FieldLabel field={field} />
      <ValueEditor
        field={field}
        schema={schema}
        value={unset && field.kind === 'enum' ? plainDefault : value}
        onChange={(v) => onChange(v === plainDefault || v === '' ? undefined : v)}
      />
    </div>
  )
}

function OneofRow({
  name,
  members,
  schema,
  value,
  onChange
}: {
  name: string
  members: FieldInfo[]
  schema: GrpcSchema
  value: Obj
  onChange: (v: Obj) => void
}) {
  const active = members.find((f) => value[f.name] !== undefined && value[f.name] !== null)
  const select = (fieldName: string) => {
    const next = { ...value }
    for (const f of members) delete next[f.name]
    const field = members.find((f) => f.name === fieldName)
    if (field) next[field.name] = defaultValue(field, schema)
    onChange(next)
  }
  return (
    <div className="field oneof">
      <div className="field-label">
        <span className="field-name">{name}</span>
        <span className="field-type">oneof</span>
      </div>
      <select className="input" value={active?.name ?? ''} onChange={(e) => select(e.target.value)}>
        <option value="">not set</option>
        {members.map((f) => (
          <option key={f.name} value={f.name}>
            {f.name} ({fieldTypeLabel(f)})
          </option>
        ))}
      </select>
      {active && (
        <div className="nested">
          <ValueEditor
            field={active}
            schema={schema}
            value={value[active.name]}
            onChange={(v) => onChange({ ...value, [active.name]: v ?? defaultValue(active, schema) })}
          />
        </div>
      )}
    </div>
  )
}

function ListEditor({ field, schema, value, onChange }: { field: FieldInfo; schema: GrpcSchema; value: unknown[]; onChange: (v: unknown) => void }) {
  const update = (next: unknown[]) => onChange(next.length ? next : undefined)
  return (
    <div className="list">
      {value.map((item, i) => (
        <div className="list-item" key={i}>
          <div className="list-item-body">
            <ValueEditor field={field} schema={schema} value={item} onChange={(v) => update(value.map((x, j) => (j === i ? v : x)))} />
          </div>
          <button className="icon-btn" title="Remove" onClick={() => update(value.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button className="link add" onClick={() => update([...value, defaultValue(field, schema)])}>
        + Add
      </button>
    </div>
  )
}

function MapEditor({ field, schema, value, onChange }: { field: FieldInfo; schema: GrpcSchema; value: Obj; onChange: (v: unknown) => void }) {
  const entries = Object.entries(value)
  const update = (next: [string, unknown][]) => onChange(next.length ? Object.fromEntries(next) : undefined)
  const addEntry = () => {
    let key = field.mapKey === 'string' ? 'key' : '0'
    let n = 1
    while (key in value) key = field.mapKey === 'string' ? `key${n++}` : String(n++)
    update([...entries, [key, defaultValue(field, schema)]])
  }
  return (
    <div className="list">
      {entries.map(([k, v], i) => (
        <div className="list-item map-item" key={i}>
          <input
            className="input map-key"
            value={k}
            placeholder="key"
            onChange={(e) => update(entries.map(([ek, ev], j) => (j === i ? [e.target.value, ev] : [ek, ev])))}
          />
          <div className="list-item-body">
            <ValueEditor field={field} schema={schema} value={v} onChange={(nv) => update(entries.map(([ek, ev], j) => (j === i ? [ek, nv] : [ek, ev])))} />
          </div>
          <button className="icon-btn" title="Remove" onClick={() => update(entries.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button className="link add" onClick={addEntry}>
        + Add entry
      </button>
    </div>
  )
}

// Editor for one value of the field's element type.
function ValueEditor({ field, schema, value, onChange }: FieldRowProps) {
  if (field.kind === 'enum') {
    const values = schema.enums[field.typeName!]?.values ?? []
    const current = typeof value === 'number' ? (values.find((v) => v.number === value)?.name ?? String(value)) : String(value ?? '')
    return (
      <select className="input" value={current} onChange={(e) => onChange(e.target.value)}>
        {values.map((v) => (
          <option key={v.name} value={v.name}>
            {v.name}
          </option>
        ))}
        {!values.some((v) => v.name === current) && <option value={current}>{current}</option>}
      </select>
    )
  }
  if (field.kind === 'scalar') {
    return <ScalarInput type={field.scalar!} value={value} onChange={onChange} />
  }
  const t = field.typeName!
  if (t in WRAPPER_SCALARS) return <ScalarInput type={WRAPPER_SCALARS[t]} value={value} onChange={onChange} />
  switch (t) {
    case 'google.protobuf.Timestamp':
      return (
        <div className="input-row">
          <TextInput value={String(value ?? '')} placeholder="2026-01-02T15:04:05Z" onChange={onChange} />
          <button className="btn small" onClick={() => onChange(nowTimestamp())}>
            Now
          </button>
        </div>
      )
    case 'google.protobuf.Duration':
      return <TextInput value={String(value ?? '')} placeholder="1.5s" onChange={onChange} />
    case 'google.protobuf.FieldMask':
      return <TextInput value={String(value ?? '')} placeholder="field_a,field_b.sub" onChange={onChange} />
    case 'google.protobuf.Empty':
      return <div className="muted small mono">{'{}'}</div>
  }
  if (WKT_JSON_TYPES.has(t)) return <JsonValueInput value={value} onChange={onChange} />
  return (
    <div className="nested">
      <MessageFields schema={schema} typeName={t} value={asObject(value)} onChange={onChange} />
    </div>
  )
}

function TextInput({ value, placeholder, onChange }: { value: string; placeholder?: string; onChange: (v: string) => void }) {
  return <input className="input mono" value={value} placeholder={placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
}

const INT_RE = /^-?\d+$/
const FLOAT_RE = /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function ScalarInput({ type, value, onChange }: { type: string; value: unknown; onChange: (v: unknown) => void }) {
  // Keep the typed text locally so partial input like "1." or "-" is not lost.
  const external = value === undefined || value === null ? '' : String(value)
  const [text, setText] = useState(external)
  useEffect(() => {
    setText((current) => (toValue(type, current) === value ? current : external))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [external])

  if (type === 'bool') {
    return (
      <label className="toggle">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span className="track" />
        <span className="muted small">{value === true ? 'true' : 'false'}</span>
      </label>
    )
  }
  const placeholder = type === 'bytes' ? 'base64' : type === 'string' ? '' : String(scalarDefault(type))
  return (
    <input
      className="input mono"
      value={text}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value)
        onChange(toValue(type, e.target.value))
      }}
    />
  )
}

function toValue(type: string, text: string): unknown {
  if (type === 'string' || type === 'bytes') return text
  const t = text.trim()
  if (t === '') return ''
  if (isInt64(type)) return t
  if (type === 'double' || type === 'float') return FLOAT_RE.test(t) ? Number(t) : t
  return INT_RE.test(t) ? Number(t) : t
}

function JsonValueInput({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const external = JSON.stringify(value ?? null, null, 2)
  const [text, setText] = useState(external)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setText((current) => {
      try {
        if (JSON.stringify(JSON.parse(current)) === JSON.stringify(value ?? null)) return current
      } catch {
        // Local text is mid edit and invalid; keep it.
        return current
      }
      return external
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [external])
  return (
    <div>
      <textarea
        className="input mono json-input"
        value={text}
        spellCheck={false}
        rows={Math.min(8, Math.max(2, text.split('\n').length))}
        onChange={(e) => {
          setText(e.target.value)
          try {
            onChange(JSON.parse(e.target.value))
            setError(null)
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      />
      {error && <div className="error small">{error}</div>}
    </div>
  )
}
