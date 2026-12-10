import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export interface SelectOption {
  value: string
  label?: string
}

interface Props {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  // Shows a filter box above the list; otherwise typing jumps to a matching option.
  searchable?: boolean
  className?: string
  title?: string
  'aria-label'?: string
}

const GAP = 4
const MARGIN = 8
const MAX_HEIGHT = 320

const labelOf = (o: SelectOption) => o.label ?? o.value

// Keeps options whose label contains every word of the query, in any order.
function filterOptions(options: SelectOption[], query: string): SelectOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return options
  return options.filter((o) => {
    const label = labelOf(o).toLowerCase()
    return words.every((w) => label.includes(w))
  })
}

// Replaces the native select: on macOS Electron opens its popup as a native menu that lands
// in the wrong place on secondary displays, so the list is drawn in the page instead.
export function Select({ value, options, onChange, searchable, className, title, 'aria-label': ariaLabel }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  // Transparent rather than hidden while measuring, so the search box can take focus.
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 })
  const [up, setUp] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const current = options.find((o) => o.value === value)
  const shown = useMemo(() => (searchable ? filterOptions(options, query) : options), [options, query, searchable])

  const show = (initialQuery = '') => {
    const list = filterOptions(options, initialQuery)
    setQuery(initialQuery)
    setActive(Math.max(0, list.findIndex((o) => o.value === value)))
    setStyle({ opacity: 0 })
    setOpen(true)
  }
  const close = () => setOpen(false)
  const choose = (option?: SelectOption) => {
    if (option && option.value !== value) onChange(option.value)
    setOpen(false)
    buttonRef.current?.focus({ preventScroll: true })
  }

  // Opens below the field, or above it when there is more room there, within the window.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !popRef.current) return
    const r = buttonRef.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom - GAP - MARGIN
    const above = r.top - GAP - MARGIN
    const natural = Math.min(popRef.current.scrollHeight, MAX_HEIGHT)
    const up = natural > below && above > below
    setUp(up)
    const maxHeight = Math.min(MAX_HEIGHT, up ? above : below)
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - MARGIN - r.width))
    setStyle({
      left,
      minWidth: r.width,
      maxWidth: window.innerWidth - left - MARGIN,
      maxHeight,
      ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP })
    })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!popRef.current?.contains(t) && !buttonRef.current?.contains(t)) close()
    }
    // Scrolling the form would leave the list floating away from its field.
    const onScroll = (e: Event) => {
      if (!popRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    popRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open, style])

  // Jumps to the next option starting with the typed letters, like the native select.
  const typeahead = (key: string): number => {
    const now = Date.now()
    const t = typed.current
    t.text = now - t.at < 700 ? t.text + key.toLowerCase() : key.toLowerCase()
    t.at = now
    const from = open ? active : Math.max(0, options.findIndex((o) => o.value === value))
    const start = t.text.length === 1 ? from + 1 : from
    for (let i = 0; i < options.length; i++) {
      const idx = (start + i) % options.length
      if (labelOf(options[idx]).toLowerCase().startsWith(t.text)) return idx
    }
    return -1
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const printable = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey
    if (searchable && open && printable) return
    if (searchable && !open && printable && e.key !== ' ') {
      e.preventDefault()
      show(e.key)
      return
    }
    if (printable && e.key !== ' ') {
      const idx = typeahead(e.key)
      if (idx < 0) return
      e.preventDefault()
      if (open) setActive(idx)
      else onChange(options[idx].value)
      return
    }
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        show()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(shown.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      setActive(e.key === 'Home' ? 0 : shown.length - 1)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      choose(shown[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      buttonRef.current?.focus({ preventScroll: true })
    } else if (e.key === 'Tab') {
      // Tab then moves on from the field, not from the search box at the end of the page.
      close()
      buttonRef.current?.focus({ preventScroll: true })
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`input select-button ${className ?? ''}`}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault()
          buttonRef.current?.focus({ preventScroll: true })
          if (open) close()
          else show()
        }}
        onKeyDown={onKeyDown}
      >
        <span className="select-value">{current ? labelOf(current) : value}</span>
        <span className="select-caret">▾</span>
      </button>
      {open &&
        createPortal(
          <div ref={popRef} className={`select-pop ${up ? 'up' : ''}`} style={style}>
            {searchable && (
              <input
                autoFocus
                className="input select-search"
                placeholder="Search…"
                value={query}
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
              />
            )}
            <div className="select-list" role="listbox">
              {shown.map((o, i) => (
                <div
                  key={o.value}
                  data-index={i}
                  role="option"
                  aria-selected={o.value === value}
                  className={`select-item ${i === active ? 'active' : ''} ${o.value === value ? 'selected' : ''}`}
                  onMouseMove={() => i !== active && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                >
                  <span className="select-check">{o.value === value ? '✓' : ''}</span>
                  {labelOf(o)}
                </div>
              ))}
              {shown.length === 0 && <div className="select-empty">Nothing matches “{query}”</div>}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
