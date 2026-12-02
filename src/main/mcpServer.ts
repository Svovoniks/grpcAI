// Entry point for the MCP server of the installed app, started in Node mode:
//
//   ELECTRON_RUN_AS_NODE=1 grpcAI <app>/out/main/mcpServer.js <control socket>
//
// In Node mode the process never registers with macOS as a running copy of the app.
// "grpcAI --mcp" does register, so macOS activates it (a dock icon without a
// window) when the user opens grpcAI, and the updater waits for it to quit before
// installing. That command keeps working for existing agent configs.
// Like mcp.ts, this module must not import electron.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runMcpServer } from './mcp'

const socketPath = process.argv[2]
if (!socketPath) {
  process.stderr.write('usage: mcpServer.js <control socket>\n')
  process.exit(2)
}
const { version } = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'))

runMcpServer(socketPath, version).catch((e: Error) => {
  process.stderr.write(`grpcAI MCP server failed: ${e.message}\n`)
  process.exit(1)
})
