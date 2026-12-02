// Loads service definitions from local .proto files.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import protobuf from 'protobufjs'
import type { Root } from 'protobufjs'
import { registerCommonProtos } from './commonProtos'

const STUB_DIR = path.join(os.tmpdir(), 'grpcai-missing-imports')

// Imports that cannot be found are replaced by an empty file so that option only
// imports such as google/api/annotations.proto do not block loading. Types that
// really come from a missing file still fail later with a clear "no such type".
function stubFor(target: string): string {
  const file = path.join(STUB_DIR, target.replace(/\.\.+/g, '_'))
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, 'syntax = "proto3";\n')
  }
  return file
}

export function loadFromProtoFiles(files: string[], importPaths: string[]): { root: Root; warnings: string[] } {
  if (!files.length) throw new Error('No .proto files configured for this server.')
  registerCommonProtos()
  const warnings: string[] = []
  const roots = [...new Set([...importPaths, ...files.map((f) => path.dirname(f))])]

  const root = new protobuf.Root()
  root.resolvePath = (origin: string, target: string): string => {
    if (path.isAbsolute(target) && existsSync(target)) return target
    if (origin) {
      const relative = path.resolve(path.dirname(origin), target)
      if (existsSync(relative)) return relative
    }
    for (const dir of roots) {
      const candidate = path.resolve(dir, target)
      if (existsSync(candidate)) return candidate
    }
    if (!origin) return target
    warnings.push(`Import "${target}" was not found in the import paths and was skipped.`)
    return stubFor(target)
  }

  for (const file of files) {
    if (!existsSync(file)) throw new Error(`File not found: ${file}`)
  }
  root.loadSync(files, { keepCase: true, alternateCommentMode: true })
  root.resolveAll()
  return { root, warnings }
}
