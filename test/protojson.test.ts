import { describe, expect, it } from 'vitest'
import { decodeToJson, encodeJson, formatTimestamp, parseDuration, parseTimestamp } from '../src/main/grpc/protojson'
import { FULL_REQUEST, loadTestRoot } from './helpers'

const { root } = loadTestRoot()
const Echo = root.lookupType('demo.v1.EchoRequest')

function roundTrip(value: unknown) {
  return decodeToJson(Echo, encodeJson(Echo, value)) as Record<string, unknown>
}

describe('protojson', () => {
  it('round trips every field kind', () => {
    const out = roundTrip(FULL_REQUEST)
    expect(out).toMatchObject({
      name: 'wallet',
      big: '9007199254740993',
      small: 42,
      ratio: 0.25,
      flag: true,
      blob: 'aGVsbG8=',
      color: 'COLOR_BLUE',
      inner: { label: 'in', numbers: [1, 2, 3] },
      items: [
        { label: 'a', numbers: [] },
        { label: 'b', numbers: [7] }
      ],
      counts: { x: 1, y: 2 },
      by_id: { '5': { label: 'five', numbers: [] } },
      text: 'chosen',
      nickname: '',
      at: '2026-11-01T10:20:30.123456789Z',
      wait: '1.500s',
      maybe_big: '-12',
      maybe_text: 'wrapped',
      extra: { a: 1, b: [true, null, 'x'], c: { d: 'e' } },
      any_value: [1, 'two'],
      packed: { '@type': 'type.googleapis.com/demo.v1.Inner', label: 'packed', numbers: [9] },
      mask: 'name,inner.label',
      colors: ['COLOR_RED', 'COLOR_BLUE']
    })
    expect(out).not.toHaveProperty('nested')
  })

  it('shows defaults for plain fields and leaves unset optional fields out', () => {
    const out = roundTrip({})
    expect(out).toMatchObject({ name: '', big: '0', flag: false, color: 'COLOR_UNSPECIFIED', items: [] })
    expect(out).not.toHaveProperty('inner')
    expect(out).not.toHaveProperty('nickname')
    expect(out).not.toHaveProperty('text')
  })

  it('accepts camelCase keys, enum numbers and numeric strings', () => {
    const out = roundTrip({ maybeText: 'x', color: 1, small: '7', ratio: 'NaN' })
    expect(out).toMatchObject({ maybe_text: 'x', color: 'COLOR_RED', small: 7, ratio: 'NaN' })
  })

  it('treats null as unset', () => {
    const out = roundTrip({ inner: null, name: null })
    expect(out).toMatchObject({ name: '' })
    expect(out).not.toHaveProperty('inner')
  })

  it.each([
    [{ nope: 1 }, 'unknown field "nope" in demo.v1.EchoRequest'],
    [{ color: 'GREEN' }, 'color: unknown value "GREEN" for enum demo.v1.Color'],
    [{ small: -1 }, 'small: value out of range for uint32'],
    [{ small: 1.5 }, 'small: expected an integer'],
    [{ big: 'abc' }, 'big: expected an integer'],
    [{ inner: { numbers: 'x' } }, 'inner.numbers: expected an array for a repeated field'],
    [{ items: [{ label: 3 }] }, 'items[0].label: expected a string'],
    [{ at: 'yesterday' }, 'at: expected an RFC 3339 timestamp'],
    [{ wait: '5m' }, 'wait: expected a duration'],
    [{ packed: { label: 'x' } }, 'packed: Any needs an "@type" key'],
    [{ packed: { '@type': 'x/demo.v1.Missing' } }, 'packed: unknown type demo.v1.Missing']
  ])('rejects %j', (value, message) => {
    expect(() => encodeJson(Echo, value)).toThrow(message)
  })

  it('parses and formats timestamps and durations', () => {
    expect(parseTimestamp('1970-01-01T00:00:01.5+01:00')).toEqual({ seconds: -3599, nanos: 500000000 })
    expect(formatTimestamp(0, 0)).toBe('1970-01-01T00:00:00Z')
    expect(formatTimestamp(1, 120000000)).toBe('1970-01-01T00:00:01.120Z')
    expect(parseDuration('-1.25s')).toEqual({ seconds: -1, nanos: -250000000 })
    expect(parseDuration('10')).toBeNull()
  })
})
