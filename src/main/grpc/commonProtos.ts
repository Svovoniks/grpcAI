// protobufjs bundles only some well-known types for imports. Register the rest it
// ships as JSON, most importantly google/protobuf/descriptor.proto which every
// google/api/annotations.proto imports. This mirrors what @grpc/proto-loader does.

import protobuf from 'protobufjs'
import api from 'protobufjs/google/protobuf/api.json'
import descriptor from 'protobufjs/google/protobuf/descriptor.json'
import sourceContext from 'protobufjs/google/protobuf/source_context.json'
import type from 'protobufjs/google/protobuf/type.json'

type Bundled = { nested: { google: { nested: { protobuf: { nested: Record<string, unknown> } } } } }

let registered = false

export function registerCommonProtos(): void {
  if (registered) return
  registered = true
  const add = (name: string, json: unknown) =>
    protobuf.common(name, (json as Bundled).nested.google.nested.protobuf.nested as Record<string, protobuf.INamespace>)
  add('api', api)
  add('descriptor', descriptor)
  add('source_context', sourceContext)
  add('type', type)
}
