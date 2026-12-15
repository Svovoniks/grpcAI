import { expect, it } from 'vitest'
import { dropIndex, reorder } from '../../src/renderer/src/model'

it('moves requests in either direction by id without losing hidden tabs', () => {
  const first = { id: 'a' }
  const hidden = { id: 'hidden', hidden: true }
  const second = { id: 'b' }
  const third = { id: 'c' }
  const tabs = [first, hidden, second, third]
  const moved = reorder(tabs, { id: 'a', target: 'b', side: 'after' })
  expect(moved).toEqual([hidden, second, first, third])
  expect(reorder(moved, { id: 'c', target: 'b', side: 'before' })).toEqual([hidden, third, second, first])
})

it('ignores a drop if the target was closed during the drag', () => {
  const tabs = [{ id: 'a' }, { id: 'b' }]
  expect(reorder(tabs, { id: 'a', target: 'gone', side: 'after' })).toBe(tabs)
})

it('slides each neighbor when the leading edge crosses its midpoint', () => {
  const bounds = [{ start: 0, size: 120 }, { start: 122, size: 60 }, { start: 184, size: 80 }]
  expect(dropIndex(bounds, 1, -61)).toBe(1)
  expect(dropIndex(bounds, 1, -63)).toBe(0)
  expect(dropIndex(bounds, 1, 41)).toBe(1)
  expect(dropIndex(bounds, 1, 43)).toBe(2)
  expect(dropIndex(bounds, 0, 144)).toBe(2)
  expect(dropIndex(bounds, 2, -184)).toBe(0)
})
