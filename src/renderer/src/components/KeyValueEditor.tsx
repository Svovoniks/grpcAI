import type { MetadataEntry } from '@shared/types'

interface Props {
  entries: MetadataEntry[]
  onChange: (entries: MetadataEntry[]) => void
  keyPlaceholder?: string
  hint?: string
}

// Editable list of key/value pairs; an empty row is always shown at the end.
export function KeyValueEditor({ entries, onChange, keyPlaceholder = 'key', hint }: Props) {
  const rows = [...entries, { key: '', value: '', enabled: true }]
  const update = (i: number, patch: Partial<MetadataEntry>) => {
    const next = rows.map((r, j) => (j === i ? { ...r, ...patch } : r))
    onChange(next.filter((r, j) => j < next.length - 1 || r.key || r.value))
  }
  return (
    <div className="kv">
      {rows.map((row, i) => {
        const last = i === rows.length - 1
        return (
          <div className={`kv-row ${row.enabled ? '' : 'disabled'}`} key={i}>
            <input
              type="checkbox"
              checked={row.enabled}
              disabled={last}
              title="Send this entry"
              onChange={(e) => update(i, { enabled: e.target.checked })}
            />
            <input
              className="input mono"
              value={row.key}
              placeholder={keyPlaceholder}
              spellCheck={false}
              onChange={(e) => update(i, { key: e.target.value })}
            />
            <input
              className="input mono"
              value={row.value}
              placeholder="value"
              spellCheck={false}
              onChange={(e) => update(i, { value: e.target.value })}
            />
            <button
              className="icon-btn"
              title="Remove"
              style={{ visibility: last ? 'hidden' : 'visible' }}
              onClick={() => onChange(entries.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        )
      })}
      {hint && <div className="muted small">{hint}</div>}
    </div>
  )
}
