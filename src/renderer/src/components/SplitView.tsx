import { useRef, type ReactNode } from 'react'

interface Props {
  ratio: number
  onChange: (ratio: number) => void
  left: ReactNode
  right: ReactNode
}

const MIN = 0.2
const MAX = 0.8

// Two panes side by side with a draggable divider. Double click resets to half.
export function SplitView({ ratio, onChange, left, right }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing')
    const move = (ev: PointerEvent) => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0) return
      onChange(Math.min(MAX, Math.max(MIN, (ev.clientX - rect.left) / rect.width)))
    }
    const up = () => {
      document.body.classList.remove('resizing')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  return (
    <div className="split" ref={rootRef} style={{ gridTemplateColumns: `minmax(0, ${ratio}fr) 1px minmax(0, ${1 - ratio}fr)` }}>
      {left}
      <div className="split-divider" onPointerDown={onPointerDown} onDoubleClick={() => onChange(0.5)} title="Drag to resize, double click to reset" />
      {right}
    </div>
  )
}
