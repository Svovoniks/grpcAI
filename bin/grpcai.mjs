#!/usr/bin/env node
// grpcai command line: add, list and remove servers of the grpcAI desktop app.
//
// Changes are written as small JSON files into an inbox folder next to the app's
// workspace. The running app picks them up immediately; otherwise they are
// applied the next time it starts. The app stays the only writer of its
// workspace file, so edits from the terminal never race with edits in the UI.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { controlSocketPath, userDataDir } from './paths.mjs'

const HELP = `grpcai: manage grpcAI servers from the terminal

Usage:
  grpcai add <host:port | http(s)://url> [options]
  grpcai list [--json]
  grpcai remove <name | address | id>
  grpcai mcp               Run the MCP server for AI agents (stdio)

Options for add:
  --name <name>            Display name (defaults to the address)
  --http                   HTTP server (implied by an http:// or https:// target)
  --spec <url | file>      OpenAPI or Swagger document for an HTTP server
  --tls                    Use TLS for a gRPC server
  --ca <file>              CA certificate (default: system certificates)
  --cert <file>            Client certificate
  --key <file>             Client key
  --skip-hostname-check    Do not verify the server hostname
  --authority <host>       Override the :authority header
  --proto <file>           Load services from .proto files instead of reflection (repeatable)
  --import-path <dir>      Import root for --proto files (repeatable)
  --timeout <seconds>      Request timeout, 0 for none (default 30)

Adding an address that already exists updates that server instead.

Examples:
  grpcai add my-service.example.com:50051 --name "my service"
  grpcai add localhost:50051 --proto ./api/service.proto --import-path ./api
  grpcai add https://api.example.com --spec https://api.example.com/swagger.json
`

function fail(message) {
  console.error(`grpcai: ${message}`)
  process.exit(1)
}

function existingFile(file, flag) {
  const full = path.resolve(file)
  if (!existsSync(full)) fail(`${flag} ${file}: file not found`)
  return full
}

function buildServer(target, v) {
  const timeoutSeconds = v.timeout === undefined ? 30 : Number(v.timeout)
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 0) fail('--timeout must be a number of seconds')
  const timeoutMs = Math.round(timeoutSeconds * 1000)
  const isHttp = v.http || /^https?:\/\//i.test(target)

  if (isHttp) {
    for (const flag of ['tls', 'ca', 'cert', 'key', 'skip-hostname-check', 'authority', 'proto', 'import-path']) {
      if (v[flag] !== undefined && v[flag] !== false && !(Array.isArray(v[flag]) && !v[flag].length)) {
        fail(`--${flag} only applies to gRPC servers`)
      }
    }
    let spec = v.spec
    if (spec && !/^https?:\/\//i.test(spec)) spec = existingFile(spec, '--spec')
    return { id: randomUUID(), kind: 'http', name: v.name ?? '', baseUrl: target, ...(spec ? { spec } : {}), timeoutMs }
  }

  if (v.spec) fail('--spec only applies to HTTP servers')
  if (!/^[^\s/]+:\d+$/.test(target.replace(/^[a-z]+:\/\//i, ''))) {
    fail(`"${target}" does not look like host:port`)
  }
  if ((v.cert && !v.key) || (v.key && !v.cert)) fail('--cert and --key must be used together')
  const usesTlsFiles = v.ca || v.cert || v['skip-hostname-check']
  if (usesTlsFiles && !v.tls) fail('--ca, --cert, --key and --skip-hostname-check need --tls')

  const tls = { enabled: Boolean(v.tls) }
  if (v.ca) tls.caPath = existingFile(v.ca, '--ca')
  if (v.cert) tls.certPath = existingFile(v.cert, '--cert')
  if (v.key) tls.keyPath = existingFile(v.key, '--key')
  if (v['skip-hostname-check']) tls.skipHostnameCheck = true
  if (v.authority) tls.authority = v.authority

  const protos = v.proto ?? []
  if (!protos.length && v['import-path']?.length) fail('--import-path needs at least one --proto file')
  const schema = protos.length
    ? {
        type: 'proto',
        files: protos.map((f) => existingFile(f, '--proto')),
        importPaths: (v['import-path'] ?? []).map((d) => existingFile(d, '--import-path'))
      }
    : { type: 'reflection' }

  return { id: randomUUID(), kind: 'grpc', name: v.name ?? '', address: target, tls, schema, timeoutMs }
}

function writeCommand(command) {
  const inbox = path.join(userDataDir(), 'inbox')
  mkdirSync(inbox, { recursive: true })
  const base = `${Date.now()}-${randomUUID()}`
  const tmp = path.join(inbox, `${base}.tmp`)
  writeFileSync(tmp, JSON.stringify({ version: 1, ...command }, null, 2))
  const file = path.join(inbox, `${base}.json`)
  renameSync(tmp, file)
  return file
}

// Waits briefly to see whether a running app consumes the command.
async function waitForPickup(file, ms = Number(process.env.GRPCAI_PICKUP_WAIT_MS ?? 2000)) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (!existsSync(file)) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

function readServers() {
  const file = path.join(userDataDir(), 'workspace.json')
  if (!existsSync(file)) return []
  try {
    return JSON.parse(readFileSync(file, 'utf8')).servers ?? []
  } catch {
    fail(`could not read ${file}`)
  }
}

function pendingCount() {
  const inbox = path.join(userDataDir(), 'inbox')
  if (!existsSync(inbox)) return 0
  return readdirSync(inbox).filter((f) => f.endsWith('.json')).length
}

function label(server) {
  return server.name || (server.kind === 'grpc' ? server.address : server.baseUrl)
}

async function main(argv) {
  const [command, ...rest] = argv
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP)
    return
  }

  if (command === 'mcp') {
    // The MCP server is part of the app's main process build (out/main/mcp.js).
    const here = path.dirname(fileURLToPath(import.meta.url))
    const built = path.join(here, '..', 'out', 'main', 'mcp.js')
    if (!existsSync(built)) fail('the app is not built yet; run npm run build in the grpcAI folder')
    const mod = await import(pathToFileURL(built).href)
    const { runMcpServer } = mod.runMcpServer ? mod : mod.default
    const { version } = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8'))
    await runMcpServer(controlSocketPath(), version)
    return
  }

  if (command === 'add') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        name: { type: 'string' },
        http: { type: 'boolean' },
        spec: { type: 'string' },
        tls: { type: 'boolean' },
        ca: { type: 'string' },
        cert: { type: 'string' },
        key: { type: 'string' },
        'skip-hostname-check': { type: 'boolean' },
        authority: { type: 'string' },
        proto: { type: 'string', multiple: true },
        'import-path': { type: 'string', multiple: true },
        timeout: { type: 'string' }
      }
    })
    if (positionals.length !== 1) fail('add needs exactly one address, see grpcai help')
    const server = buildServer(positionals[0], values)
    const file = writeCommand({ action: 'add', server })
    const picked = await waitForPickup(file)
    const where = server.kind === 'grpc' ? server.address : server.baseUrl
    console.log(
      picked
        ? `Added ${label(server)} (${where}) to grpcAI.`
        : `Queued ${label(server)} (${where}). grpcAI is not running; it will be added on the next start.`
    )
    return
  }

  if (command === 'remove' || command === 'rm') {
    const { positionals } = parseArgs({ args: rest, allowPositionals: true, options: {} })
    if (positionals.length !== 1) fail('remove needs the server name, address or id')
    const match = positionals[0]
    const servers = readServers()
    const found = servers.filter((s) => [s.id, s.name, s.address, s.baseUrl].includes(match))
    if (servers.length && !found.length) fail(`no server named "${match}", see grpcai list`)
    if (found.length > 1) fail(`"${match}" matches ${found.length} servers, use the id from grpcai list`)
    const file = writeCommand({ action: 'remove', match: found[0]?.id ?? match })
    const picked = await waitForPickup(file)
    console.log(picked ? `Removed ${found[0] ? label(found[0]) : match}.` : `Queued removal of ${match}; it applies on the next start of grpcAI.`)
    return
  }

  if (command === 'list' || command === 'ls') {
    const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' } } })
    const servers = readServers()
    if (values.json) {
      console.log(JSON.stringify(servers, null, 2))
      return
    }
    if (!servers.length) console.log('No servers yet. Add one with: grpcai add <host:port>')
    const rows = servers.map((s) => [
      label(s),
      s.kind === 'grpc' ? `gRPC${s.tls?.enabled ? ' TLS' : ''}` : 'HTTP',
      s.kind === 'grpc' ? s.address : s.baseUrl,
      s.kind === 'grpc' ? (s.schema?.type === 'proto' ? `${s.schema.files.length} .proto` : 'reflection') : s.spec ? 'spec' : '',
      s.id
    ])
    const widths = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => r[i].length), 0))
    for (const r of rows) console.log(r.map((c, i) => (i < 4 ? c.padEnd(widths[i]) : c)).join('  '))
    const pending = pendingCount()
    if (pending) console.log(`\n${pending} change(s) waiting for grpcAI to start.`)
    return
  }

  fail(`unknown command "${command}", see grpcai help`)
}

main(process.argv.slice(2)).catch((e) => fail(e.message))
