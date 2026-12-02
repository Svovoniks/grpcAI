// Local demo backend for trying grpcAI: a gRPC service with server reflection on
// port 50051 and a small HTTP API with an OpenAPI document on port 50052.
// Run with: npm run demo-server

import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as grpc from '@grpc/grpc-js'
import * as protoLoader from '@grpc/proto-loader'
import { ReflectionService } from '@grpc/reflection'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.join(here, '..', 'test', 'fixtures')
const grpcPort = Number(process.env.GRPC_PORT ?? 50051)
const httpPort = Number(process.env.HTTP_PORT ?? 50052)

const definition = protoLoader.loadSync(path.join(fixtures, 'test.proto'), { keepCase: true, includeDirs: [fixtures] })
const pkg = grpc.loadPackageDefinition(definition)

const server = new grpc.Server()
server.addService(pkg.demo.v1.DemoService.service, {
  Echo(call, callback) {
    const headers = new grpc.Metadata()
    headers.set('x-request-id', Math.random().toString(16).slice(2, 14))
    call.sendMetadata(headers)
    const trailers = new grpc.Metadata()
    trailers.set('x-served-by', 'demo-server')
    callback(null, call.request, trailers)
  },
  Count(call) {
    const n = Math.min(call.request.n || 5, 1000)
    let i = 0
    const timer = setInterval(() => {
      call.write({ i: ++i })
      if (i >= n) {
        clearInterval(timer)
        call.end()
      }
    }, 300)
    call.on('cancelled', () => clearInterval(timer))
  },
  Sum(call, callback) {
    let total = 0
    call.on('data', (m) => (total += m.i))
    call.on('end', () => callback(null, { n: total }))
  },
  Chat(call) {
    call.on('data', (m) => call.write({ i: m.i * 2 }))
    call.on('end', () => call.end())
  },
  Wrap(call, callback) {
    callback(null, call.request)
  },
  Fail(_call, callback) {
    const md = new grpc.Metadata()
    md.set('x-reason', 'demo failure')
    callback({ code: grpc.status.NOT_FOUND, details: 'nothing here', metadata: md })
  }
})
// Advertise only the registered service, like real servers do.
new ReflectionService(definition, { services: ['demo.v1.DemoService'] }).addToServer(server)
server.bindAsync(`127.0.0.1:${grpcPort}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
  if (err) throw err
  console.log(`gRPC demo server on 127.0.0.1:${port} (reflection enabled)`)
})

const spec = {
  openapi: '3.0.0',
  info: { title: 'Demo users', version: '1' },
  paths: {
    '/v1/users/{id}': {
      get: {
        tags: ['users'],
        operationId: 'getUser',
        summary: 'Get a user',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'verbose', in: 'query', schema: { type: 'boolean' } }
        ]
      }
    },
    '/v1/users': {
      post: {
        tags: ['users'],
        operationId: 'createUser',
        summary: 'Create a user',
        requestBody: {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { name: { type: 'string', example: 'Ann' }, age: { type: 'integer' } } }
            }
          }
        }
      }
    }
  }
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'x-demo': 'yes' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/openapi.json') return send(200, spec)
    const user = /^\/v1\/users\/([^/]+)$/.exec(url.pathname)
    if (req.method === 'GET' && user) {
      return send(200, { id: decodeURIComponent(user[1]), name: 'Ann', verbose: url.searchParams.get('verbose') === 'true' })
    }
    if (req.method === 'POST' && url.pathname === '/v1/users') {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        try {
          send(200, { id: 'u_1', ...JSON.parse(body || '{}') })
        } catch {
          send(400, { code: 'bad_json', message: 'Body is not valid JSON' })
        }
      })
      return
    }
    send(404, { code: 'not_found', message: 'No such route' })
  })
  .listen(httpPort, '127.0.0.1', () => console.log(`HTTP demo server on http://127.0.0.1:${httpPort} (spec at /openapi.json)`))
