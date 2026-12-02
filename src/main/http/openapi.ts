// Reads an OpenAPI 3 or Swagger 2 document into HTTP operation groups.

import { readFileSync } from 'node:fs'
import { net } from 'electron'
import YAML from 'yaml'
import type { HttpGroup, HttpOperation, HttpParam, HttpSchema, HttpServerConfig } from '@shared/types'

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const

type Doc = Record<string, any>

function resolveRef(doc: Doc, value: any, depth = 0): any {
  let current = value
  while (current && typeof current === 'object' && typeof current.$ref === 'string' && depth < 32) {
    const ref: string = current.$ref
    if (!ref.startsWith('#/')) return {}
    current = ref
      .slice(2)
      .split('/')
      .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce((node: any, key) => (node == null ? undefined : node[key]), doc)
    depth++
  }
  return current ?? {}
}

export function exampleFromSchema(doc: Doc, schema: any, depth = 0, seen = new Set<string>()): unknown {
  if (!schema || depth > 8) return null
  const ref = typeof schema.$ref === 'string' ? schema.$ref : null
  if (ref) {
    if (seen.has(ref)) return {}
    seen = new Set(seen).add(ref)
  }
  const s = resolveRef(doc, schema)
  if (s.example !== undefined) return s.example
  if (s.default !== undefined) return s.default
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0]
  if (Array.isArray(s.allOf)) {
    return Object.assign({}, ...s.allOf.map((part: any) => exampleFromSchema(doc, part, depth + 1, seen) ?? {}))
  }
  const variant = s.oneOf?.[0] ?? s.anyOf?.[0]
  if (variant) return exampleFromSchema(doc, variant, depth + 1, seen)
  const type = Array.isArray(s.type) ? s.type.find((t: string) => t !== 'null') : s.type
  if (type === 'object' || (!type && s.properties)) {
    const out: Record<string, unknown> = {}
    for (const [name, prop] of Object.entries(s.properties ?? {})) {
      out[name] = exampleFromSchema(doc, prop, depth + 1, seen)
    }
    return out
  }
  switch (type) {
    case 'array':
      return [exampleFromSchema(doc, s.items, depth + 1, seen)]
    case 'string':
      if (s.format === 'date-time') return new Date(0).toISOString()
      if (s.format === 'date') return '1970-01-01'
      return ''
    case 'integer':
    case 'number':
      return 0
    case 'boolean':
      return false
    default:
      return null
  }
}

function bodyTemplate(doc: Doc, op: Doc, params: any[], swagger2: boolean): string | undefined {
  let example: unknown
  if (swagger2) {
    const bodyParam = params.find((p) => p.in === 'body')
    if (!bodyParam) return undefined
    example = exampleFromSchema(doc, bodyParam.schema)
  } else {
    const rb = resolveRef(doc, op.requestBody)
    const content = rb?.content
    if (!content || typeof content !== 'object') return undefined
    const media = content['application/json'] ?? Object.values(content)[0]
    if (!media) return undefined
    if (media.example !== undefined) example = media.example
    else if (media.examples && typeof media.examples === 'object') {
      const first: any = Object.values(media.examples)[0]
      example = resolveRef(doc, first)?.value
    } else example = exampleFromSchema(doc, media.schema)
  }
  if (example === undefined) return undefined
  return typeof example === 'string' ? example : JSON.stringify(example, null, 2)
}

function firstSegment(path: string): string {
  const seg = path.split('/').filter(Boolean)
  // Skip version segments so /v1/users groups under /v1/users.
  if (seg.length > 1 && /^v\d+/.test(seg[0])) return `/${seg[0]}/${seg[1]}`
  return seg.length ? `/${seg[0]}` : '/'
}

export function parseSpec(text: string): HttpGroup[] {
  const doc: Doc = YAML.parse(text)
  if (!doc || typeof doc !== 'object' || !doc.paths) throw new Error('The document has no "paths" section.')
  const swagger2 = typeof doc.swagger === 'string' && doc.swagger.startsWith('2')
  const groups = new Map<string, HttpOperation[]>()

  for (const [path, rawItem] of Object.entries<any>(doc.paths)) {
    const item = resolveRef(doc, rawItem)
    const shared: any[] = (item.parameters ?? []).map((p: any) => resolveRef(doc, p))
    for (const method of METHODS) {
      const op = item[method]
      if (!op) continue
      const own: any[] = (op.parameters ?? []).map((p: any) => resolveRef(doc, p))
      const merged = new Map<string, any>()
      for (const p of [...shared, ...own]) merged.set(`${p.in}:${p.name}`, p)
      const all = [...merged.values()]
      const params: HttpParam[] = all
        .filter((p) => p.in === 'path' || p.in === 'query' || p.in === 'header')
        .map((p) => ({
          name: String(p.name),
          in: p.in,
          required: Boolean(p.required || p.in === 'path'),
          ...(p.description ? { description: String(p.description) } : {})
        }))
      const operation: HttpOperation = {
        id: String(op.operationId ?? `${method.toUpperCase()} ${path}`),
        method: method.toUpperCase(),
        path,
        params,
        ...(op.summary ? { summary: String(op.summary) } : {})
      }
      const body = bodyTemplate(doc, op, all, swagger2)
      if (body !== undefined) operation.bodyTemplate = body
      const group = op.tags?.[0] ? String(op.tags[0]) : firstSegment(path)
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group)!.push(operation)
    }
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, operations]) => ({ name, operations }))
}

export async function loadHttpSchema(server: HttpServerConfig): Promise<HttpSchema> {
  const source = server.spec?.trim()
  if (!source) return { kind: 'http', groups: [], warnings: [] }
  let text: string
  if (/^https?:\/\//i.test(source)) {
    const res = await net.fetch(source)
    if (!res.ok) throw new Error(`Could not download the spec: HTTP ${res.status}`)
    text = await res.text()
  } else {
    text = readFileSync(source, 'utf8')
  }
  return { kind: 'http', groups: parseSpec(text), warnings: [] }
}
