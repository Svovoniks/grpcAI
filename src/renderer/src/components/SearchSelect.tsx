import { useEffect, useMemo, useRef, useState } from 'react'

export interface PickerOption {
  value: string
  label: string
  hint?: string
}

interface Props {
  options: PickerOption[]
  value: string
  placeholder: string
  searchPlaceholder: string
  // Plural noun for the footer count, like "methods".
  noun: string
  // Muted text shown before the value, like the server name.
  prefix?: string
  title?: string
  onChange: (value: string) => void
  // Incrementing this number opens the picker, used by the menu shortcut.
  openRequest?: number
}

// Ranks name prefix matches first, then matches inside the name, then hint matches.
function filterOptions(options: PickerOption[], query: string): PickerOption[] {
  const q = query.trim().toLowerCase()
  if (!q) return options
  const prefix: PickerOption[] = []
  const inside: PickerOption[] = []
  const hinted: PickerOption[] = []
  for (const o of options) {
    const label = o.label.toLowerCase()
    if (label.startsWith(q)) prefix.push(o)
    else if (label.includes(q)) inside.push(o)
    else if (o.hint?.toLowerCase().includes(q)) hinted.push(o)
  }
  return [...prefix, ...inside, ...hinted]
}

export function SearchSelect({ options, value, placeholder, searchPlaceholder, noun, prefix, title, onChange, openRequest }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const filtered = useMemo(() => filterOptions(options, query), [options, query])
  const current = options.find((o) => o.value === value)

  const show = () => {
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const choose = (option?: PickerOption) => {
    if (option) onChange(option.value)
    setOpen(false)
  }

  useEffect(() => {
    if (openRequest) show()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(filtered[active])
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="picker" ref={rootRef}>
      <button className="input picker-button" onClick={() => (open ? setOpen(false) : show())} title={title}>
        {prefix && <span className="picker-prefix mono">{prefix} /</span>}
        <span className={`picker-value mono ${current ? '' : 'muted'}`}>{current?.label ?? placeholder}</span>
        {current?.hint && <span className="picker-hint">{current.hint}</span>}
        <span className="picker-caret">▾</span>
      </button>
      {open && (
        <div className="picker-pop">
          <input
            autoFocus
            className="input mono"
            placeholder={searchPlaceholder}
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          <div className="picker-list" ref={listRef}>
            {filtered.map((o, i) => (
              <div
                key={o.value}
                data-index={i}
                className={`picker-item ${i === active ? 'active' : ''} ${o.value === value ? 'selected' : ''}`}
                onMouseMove={() => i !== active && setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(o)
                }}
              >
                <span className="mono">{o.label}</span>
                {o.hint && <span className="picker-hint">{o.hint}</span>}
              </div>
            ))}
            {filtered.length === 0 && <div className="picker-empty muted small">Nothing matches “{query}”</div>}
          </div>
          <div className="picker-foot muted small">
            {filtered.length === options.length
              ? `${options.length} ${options.length === 1 ? noun.replace(/s$/, '') : noun}`
              : `${filtered.length} of ${options.length}`}
            <span>↑↓ to move · ↵ to pick · esc to close</span>
          </div>
        </div>
      )}
    </div>
  )
}
