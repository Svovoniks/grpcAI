import { useLayoutEffect, useRef, useState } from 'react'

interface Props {
  description: string
  byAgent: boolean
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

// Read-only note on top of the request pane, clamped to a few lines until expanded.
export function TabDescription({ description, byAgent, expanded, onExpandedChange }: Props) {
  const [overflows, setOverflows] = useState(false)
  const textRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = textRef.current
    if (!el) return
    const measure = () => {
      const style = getComputedStyle(el)
      const collapsedHeight = parseFloat(style.lineHeight) * Number(style.webkitLineClamp)
      setOverflows(el.scrollHeight > collapsedHeight + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [description])

  return (
    <div className={`tab-description ${byAgent ? 'by-agent' : ''}`}>
      <div className="tab-description-head">
        {byAgent && <span className="agent-mark">✦</span>}
        <span>{byAgent ? 'Agent note' : 'Note'}</span>
        {overflows && (
          <button className="link tab-description-toggle" onClick={() => onExpandedChange(!expanded)}>
            {expanded ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
      <div ref={textRef} className={`tab-description-text ${expanded ? 'expanded' : ''}`}>
        {description}
      </div>
    </div>
  )
}
