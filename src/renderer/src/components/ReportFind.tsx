import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { reportMatches } from '../pages'

function reportBlocks(doc: Document) {
  const blocks: Text[][] = []
  let nodes: Text[] = []

  function flush() {
    if (!nodes.length) return
    blocks.push(nodes)
    nodes = []
  }

  function visit(el: Element) {
    const style = getComputedStyle(el)
    if (style.display === 'none') return
    const boundary = el.tagName === 'BR' || (style.display !== 'inline' && style.display !== 'contents')
    if (boundary) flush()
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) visit(child as Element)
      else if (child.nodeType === Node.TEXT_NODE && style.visibility === 'visible') nodes.push(child as Text)
    }
    if (boundary) flush()
  }

  visit(doc.body)
  flush()
  return blocks
}

function reveal(range: Range) {
  const parent = range.startContainer.parentElement!
  for (let el = parent.closest('details'); el; el = el.parentElement?.closest('details') ?? null) el.open = true
  // A match can be far inside a scrollable code block.
  for (let el: HTMLElement | null = parent; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue
    const rect = range.getBoundingClientRect()
    const box = el === el.ownerDocument.scrollingElement ? { top: 0, left: 0 } : el.getBoundingClientRect()
    const top = rect.top - box.top
    const left = rect.left - box.left
    el.scrollBy({
      top: top < 0 || top + rect.height > el.clientHeight ? top - el.clientHeight / 2 : 0,
      left: left < 0 || left + rect.width > el.clientWidth ? left - el.clientWidth / 2 : 0,
      behavior: 'instant'
    })
  }
}

export function ReportFind({ doc }: { doc: Document }) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState<string>()
  const [index, setIndex] = useState(0)
  const open = query !== undefined
  const blocks = useMemo(() => open ? reportBlocks(doc) : [], [doc, open])
  const matches = useMemo(() => {
    const ranges: Range[] = []
    if (!query) return ranges
    for (const nodes of blocks) {
      for (const hit of reportMatches(nodes.map((node) => node.data), query)) {
        const range = doc.createRange()
        range.setStart(nodes[hit.start], hit.startOffset)
        range.setEnd(nodes[hit.end], hit.endOffset)
        ranges.push(range)
      }
    }
    return ranges
  }, [doc, blocks, query])
  const current = matches[index] ? index : 0

  function close() {
    setQuery(undefined)
    doc.defaultView?.focus()
  }

  useLayoutEffect(() => {
    function onKey(e: KeyboardEvent) {
      const find = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')
      if (e.defaultPrevented || (!find && e.key !== 'Escape') || document.querySelector('.modal-backdrop')) return
      if (find) {
        e.preventDefault()
        if (input.current) input.current.select()
        else {
          setQuery('')
          setIndex(0)
        }
      } else if (input.current) {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    doc.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      doc.removeEventListener('keydown', onKey)
    }
  }, [doc])

  useLayoutEffect(() => {
    if (!matches.length) return
    const highlights = doc.defaultView!.CSS.highlights
    const hits = new Highlight()
    for (const match of matches) hits.add(match)
    highlights.set('matches', hits)
    return () => { highlights.delete('matches') }
  }, [doc, matches])

  const active = matches[current]
  const previousMatch = useRef<Range | undefined>(undefined)
  useLayoutEffect(() => {
    // Returning to Pages restores highlights without scrolling back to the match.
    const changed = active !== previousMatch.current
    previousMatch.current = active
    if (!active) return
    const highlights = doc.defaultView!.CSS.highlights
    highlights.set('current', new Highlight(active))
    if (changed) reveal(active)
    return () => { highlights.delete('current') }
  }, [doc, active])

  function move(step: number) {
    if (matches.length) setIndex((current + step + matches.length) % matches.length)
    input.current?.focus()
  }

  if (!open) return null
  return (
    <div className="report-bar report-find" role="search">
      <input
        ref={input}
        autoFocus
        spellCheck={false}
        className="input"
        placeholder="Find in report"
        aria-label="Find in report"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          e.stopPropagation()
          move(e.shiftKey ? -1 : 1)
        }}
      />
      <span className="muted small" role="status">
        {query && (matches.length ? `${current + 1} of ${matches.length}` : 'No matches')}
      </span>
      <button className="icon-btn" title="Previous match (Shift+Enter)" aria-label="Previous match" disabled={!matches.length} onClick={() => move(-1)}>↑</button>
      <button className="icon-btn" title="Next match (Enter)" aria-label="Next match" disabled={!matches.length} onClick={() => move(1)}>↓</button>
      <button className="icon-btn" title="Close find (Esc)" aria-label="Close find" onClick={close}>×</button>
    </div>
  )
}
