import path from 'node:path'
import { loadFromProtoFiles } from '../src/main/grpc/protoFiles'

export const FIXTURES = path.join(__dirname, 'fixtures')
export const TEST_PROTO = path.join(FIXTURES, 'test.proto')

export function loadTestRoot() {
  return loadFromProtoFiles([TEST_PROTO], [FIXTURES])
}

// A request touching every field shape, written the way a user would type it.
export const FULL_REQUEST = {
  name: 'wallet',
  big: '9007199254740993',
  small: 42,
  ratio: 0.25,
  flag: true,
  blob: 'aGVsbG8=',
  color: 'COLOR_BLUE',
  inner: { label: 'in', numbers: [1, 2, 3] },
  items: [{ label: 'a' }, { label: 'b', numbers: [7] }],
  counts: { x: 1, y: 2 },
  by_id: { '5': { label: 'five' } },
  text: 'chosen',
  nickname: '',
  at: '2026-11-01T10:20:30.123456789Z',
  wait: '1.5s',
  maybe_big: '-12',
  maybe_text: 'wrapped',
  extra: { a: 1, b: [true, null, 'x'], c: { d: 'e' } },
  any_value: [1, 'two'],
  packed: { '@type': 'type.googleapis.com/demo.v1.Inner', label: 'packed', numbers: [9] },
  mask: 'name,inner.label',
  colors: ['COLOR_RED', 'COLOR_BLUE']
}
