import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

const { parseSpec } = await import('../src/main/http/openapi')
const { buildUrl } = await import('../src/main/http/call')

const OPENAPI = `
openapi: 3.0.0
paths:
  /v1/users/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema: { type: string }
    get:
      operationId: getUser
      tags: [users]
      summary: Get one user
      parameters:
        - name: fields
          in: query
          schema: { type: string }
  /v1/users:
    post:
      tags: [users]
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/User'
  /health:
    get: {}
components:
  schemas:
    User:
      type: object
      properties:
        name: { type: string, example: Ann }
        age: { type: integer }
        tags: { type: array, items: { type: string } }
        friend: { $ref: '#/components/schemas/User' }
`

const SWAGGER = JSON.stringify({
  swagger: '2.0',
  paths: {
    '/v2/orders': {
      post: {
        parameters: [{ name: 'body', in: 'body', schema: { type: 'object', properties: { id: { type: 'integer' } } } }]
      }
    }
  }
})

describe('OpenAPI import', () => {
  it('groups operations by tag and reads parameters and bodies', () => {
    const groups = parseSpec(OPENAPI)
    expect(groups.map((g) => g.name)).toEqual(['/health', 'users'])
    const users = groups.find((g) => g.name === 'users')!
    const get = users.operations.find((o) => o.id === 'getUser')!
    expect(get).toMatchObject({ method: 'GET', path: '/v1/users/{id}', summary: 'Get one user' })
    expect(get.params).toEqual([
      { name: 'id', in: 'path', required: true },
      { name: 'fields', in: 'query', required: false }
    ])
    const post = users.operations.find((o) => o.method === 'POST')!
    expect(post.id).toBe('POST /v1/users')
    expect(JSON.parse(post.bodyTemplate!)).toEqual({ name: 'Ann', age: 0, tags: [''], friend: {} })
  })

  it('reads Swagger 2 body parameters', () => {
    const [group] = parseSpec(SWAGGER)
    expect(group.name).toBe('/v2/orders')
    expect(JSON.parse(group.operations[0].bodyTemplate!)).toEqual({ id: 0 })
  })

  it('rejects documents without paths', () => {
    expect(() => parseSpec('openapi: 3.0.0')).toThrow('no "paths"')
  })
})

describe('HTTP URLs', () => {
  const base = { id: 's', kind: 'http' as const, name: '', baseUrl: 'api.local:8080/', timeoutMs: 0 }
  it('fills path parameters and appends query parameters', () => {
    const url = buildUrl({
      callId: 'c',
      server: base,
      method: 'GET',
      path: '/v1/users/{id}?x=1',
      pathParams: { id: 'a b/c' },
      query: [{ key: 'fields', value: 'name' }],
      headers: []
    })
    expect(url).toBe('http://api.local:8080/v1/users/a%20b%2Fc?x=1&fields=name')
  })
})
