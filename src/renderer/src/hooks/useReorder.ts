import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { dropIndex, type Move } from '../model'

const motion = { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' }

export function useReorder(axis: 'horizontal' | 'vertical', onMove: (move: Move) => void) {
  const horizontal = axis === 'horizontal'
  const start = horizontal ? 'left' : 'top'
  const size = horizontal ? 'width' : 'height'
  const scroll = horizontal ? 'scrollLeft' : 'scrollTop'
  const coordinate = horizontal ? 'clientX' : 'clientY'
  const translate = (distance: number) => `translate${horizontal ? 'X' : 'Y'}(${distance}px)`
  const cancel = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => cancel.current?.(), [])

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const target = e.target as HTMLElement
    if (e.button !== 0 || !e.isPrimary || target.closest('input, .tab-close')) return
    const source = target.closest<HTMLElement>('[data-reorder-id]')
    if (!source) return
    const list: HTMLElement = e.currentTarget
    const items = [...list.querySelectorAll<HTMLElement>('[data-reorder-id]')]
    if (items.length < 2) return
    const from = items.indexOf(source)
    const origin = e[coordinate]
    const initialScroll = list[scroll]
    const controller = new AbortController()
    const { signal } = controller
    let pointer = origin
    let frame = 0
    let to = from
    let bounds: { start: number; size: number }[] = []

    const draw = () => {
      const viewport = list.getBoundingClientRect()
      const edge = pointer - viewport[start]
      const overflow = edge < 28 ? edge - 28 : Math.max(0, edge - viewport[size] + 28)
      const speed = Math.max(-12, Math.min(12, overflow))
      const previous = list[scroll]
      if (speed) list[scroll] += speed
      const current = list[scroll]
      if (previous !== current) frame = requestAnimationFrame(draw)

      const first = bounds[0]
      const last = bounds[bounds.length - 1]
      const held = bounds[from]
      const offset = pointer - origin + current - initialScroll
      const delta = Math.max(first.start - held.start, Math.min(last.start + last.size - held.start - held.size, offset))
      source.style.transform = translate(delta)
      const next = dropIndex(bounds, from, delta)
      if (next === to) return
      to = next
      const slot = bounds[to]
      const gap = to > from ? slot.start + slot.size - held.size : slot.start
      list.style.setProperty('--slot-start', `${gap}px`)
      const shift = held.size + (bounds[1].start - first.start - first.size)
      items.forEach((item, i) => {
        if (i === from) return
        if (i > from && i <= to) item.style.transform = translate(-shift)
        else if (i < from && i >= to) item.style.transform = translate(shift)
        else item.style.transform = ''
      })
    }

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      pointer = ev[coordinate]
      if (!bounds.length) {
        if (Math.abs(pointer - origin) < 4) return
        list.setPointerCapture(ev.pointerId)
        for (const item of items) {
          for (const animation of item.getAnimations()) animation.cancel()
        }
        const offset = list.getBoundingClientRect()[start] - list[scroll]
        // Measure once so the moving neighbors never change the drop thresholds.
        bounds = items.map((item) => {
          const rect = item.getBoundingClientRect()
          return { start: rect[start] - offset, size: rect[size] }
        })
        list.dataset.reordering = axis
        list.style.setProperty('--slot-size', `${bounds[from].size}px`)
        list.style.setProperty('--slot-start', `${bounds[from].start}px`)
        source.dataset.dragging = 'true'
      }
      cancelAnimationFrame(frame)
      draw()
    }

    const finish = (commit: boolean) => {
      controller.abort()
      cancel.current = undefined
      cancelAnimationFrame(frame)
      if (!bounds.length) return
      const animate = list.isConnected && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const before = animate ? items.map((item) => item.getBoundingClientRect()[start]) : []
      delete list.dataset.reordering
      delete source.dataset.dragging
      list.style.removeProperty('--slot-start')
      list.style.removeProperty('--slot-size')
      for (const item of items) item.style.transform = ''
      if (commit && from !== to) {
        const id = source.dataset.reorderId!
        const target = items[to].dataset.reorderId!
        flushSync(() => onMove({ id, target, side: from < to ? 'after' : 'before' }))
      }
      // Finish the remaining travel from the current on-screen positions, even on a quick release.
      const distances = before.map((position, i) => position - items[i].getBoundingClientRect()[start])
      distances.forEach((distance, i) => {
        if (Math.abs(distance) > 0.5) items[i].animate([{ transform: translate(distance) }, { transform: 'none' }], motion)
      })
    }

    cancel.current = () => finish(false)
    target.setPointerCapture(e.pointerId)
    list.addEventListener('pointermove', move, { signal })
    list.addEventListener('pointerup', (ev) => {
      if (ev.pointerId === e.pointerId) finish(true)
    }, { signal })
    list.addEventListener('pointercancel', cancel.current, { signal })
    window.addEventListener('blur', cancel.current, { signal })
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') finish(false)
    }, { signal })
  }

  return { list: { onPointerDown }, item: (id: string) => ({ 'data-reorder-id': id }) }
}
