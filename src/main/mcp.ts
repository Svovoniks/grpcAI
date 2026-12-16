// MCP server for AI agents over stdio, started with "grpcAI --mcp" (installed app)
// or "grpcai mcp" (command line tool).
//
// Every tool call is forwarded to the running grpcAI app through its local
// control socket, so agents work on the same servers and tabs the user sees.
// This module must not import electron: the command line tool loads it in Node.

import net from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const INSTRUCTIONS = `grpcAI is the user's desktop client for gRPC and HTTP services. These tools work on the
servers, request tabs and report pages in the app.

Typical flow:
1. list_servers to see configured servers, or add_server to add one.
2. list_methods to find services and methods, then describe_method for the request format and an example.
3. fill_query to prepare a request in a tab for the user to review without sending it,
   or run_query to send it and get the response. Give tabs a short title and a description
   saying what the query is for.
4. For a test report, create each request with hidden: true. Use link for an inline preview
   (<a href="grpcai://tabs/TAB_ID">Inspect</a>) or open_link to switch straight to Requests
   (<a href="grpcai://requests/TAB_ID">Open draft</a>). Neither sends the request.
   For one-click execution use run_link (<a href="grpcai://run/TAB_ID">Run check</a>).
   Clearly label what clicking will send. Use fill_query to prepare the tab without running it first.
   Run links open the current tab in Requests and send it on user click if agent runs are enabled.
   Call create_page with a title and self-contained HTML. Use update_page to replace the report.
   Inline CSS is supported. Scripts and external resources are blocked.
5. list_tabs and get_tab include hidden requests, their links and the latest responses.
   open_tab reveals an existing draft in Requests for manual sending. Only grpcAI sets run marks.

Requests are JSON in proto3 style: field names as written in the .proto file, enums by name,
64-bit integers as strings, Timestamps as RFC 3339 strings. run_query really sends the request to
the server, so be careful with methods that change data.`

const server = { type: 'string', description: 'Server name, address or id, as shown by list_servers.' }
const tab = { type: 'string', description: 'Tab id from list_tabs, or "active" for the selected tab in Requests.' }

const queryProperties = {
  server: { ...server, description: `${server.description} Required unless "tab" is given.` },
  service: {
    type: 'string',
    description: 'gRPC service (full name like pkg.Service, or short name when unique), or the HTTP operation group.'
  },
  method: {
    type: 'string',
    description: 'gRPC method name, or HTTP operation id / "GET /path" from list_methods, or "custom" for a free form HTTP request.'
  },
  request: {
    description:
      'gRPC: the request message as a JSON object (a JSON array of messages for client streaming methods). ' +
      'HTTP: {"params": {...path, query and header params}, "body": ...}; for "custom" also "method" and "path" (may include a query string).'
  },
  metadata: {
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'gRPC metadata or HTTP headers to send, replacing the tab\'s current ones. Keys ending in -bin take base64 values.'
  },
  hidden: { type: 'boolean', description: 'Create a background request for a page. Hidden tabs ignore focus. Existing tabs keep their visibility.' },
  title: { type: 'string', description: 'Short tab name shown to the user, like "Wallet of user 42".' },
  description: { type: 'string', description: 'Why this query exists or what it checks; shown under the request bar.' },
  tab: {
    type: 'string',
    description: 'Existing tab id (or "active") to fill or run instead of opening a new tab. Omitted fields keep the tab\'s values.'
  }
}

const page = { type: 'string', description: 'Page id from create_page or list_pages.' }
const pageProperties = {
  title: { type: 'string', description: 'Report title in the Pages sidebar.' },
  html: { type: 'string', description: 'Self-contained HTML with optional inline CSS. Use grpcai://tabs/TAB_ID to preview, grpcai://requests/TAB_ID to open, or grpcai://run/TAB_ID to open and send on click. Clearly label run links. Scripts and remote content are blocked.' },
  focus: { type: 'boolean', description: 'Show this page. Defaults to true for creation and false for updates.' }
}

const TOOLS = [
  {
    name: 'list_servers',
    description: 'List the servers configured in grpcAI with their load status and services.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'add_server',
    description:
      'Add a gRPC or HTTP server to grpcAI and load its services. Adding an address that already exists updates that server. ' +
      'gRPC servers use server reflection unless proto_files are given.',
    inputSchema: {
      type: 'object',
      required: ['address'],
      properties: {
        address: { type: 'string', description: 'host:port for gRPC, or an http(s):// base URL for HTTP.' },
        name: { type: 'string', description: 'Display name; defaults to the address.' },
        tls: { type: 'boolean', description: 'gRPC: connect with TLS (system certificates unless ca_file is set).' },
        authority: { type: 'string', description: 'gRPC: override the :authority header and TLS server name.' },
        ca_file: { type: 'string', description: 'gRPC: absolute path of a CA certificate.' },
        cert_file: { type: 'string', description: 'gRPC: absolute path of a client certificate.' },
        key_file: { type: 'string', description: 'gRPC: absolute path of a client key.' },
        skip_hostname_check: { type: 'boolean', description: 'gRPC: do not verify the TLS hostname.' },
        proto_files: { type: 'array', items: { type: 'string' }, description: 'gRPC: absolute paths of .proto files.' },
        import_paths: { type: 'array', items: { type: 'string' }, description: 'gRPC: absolute import roots for proto_files.' },
        spec: { type: 'string', description: 'HTTP: OpenAPI or Swagger document URL or absolute file path.' },
        http: { type: 'boolean', description: 'Force HTTP; implied by an http(s):// address.' },
        timeout_seconds: { type: 'number', description: 'Request timeout, 0 for none. Default 30.' }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'list_methods',
    description: 'List the services and methods of a gRPC server, or the operations of an HTTP server.',
    inputSchema: {
      type: 'object',
      required: ['server'],
      properties: { server, service: { type: 'string', description: 'Only this service or operation group.' } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'describe_method',
    description:
      'Describe a method: request and response message fields with types, enum values, oneofs, and an example request to start from.',
    inputSchema: {
      type: 'object',
      required: ['server', 'method'],
      properties: { server, service: queryProperties.service, method: queryProperties.method }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'create_page',
    description: 'Create a saved HTML report in Pages. Link the hidden requests returned by fill_query or run_query.',
    inputSchema: { type: 'object', required: ['title', 'html'], properties: pageProperties },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'update_page',
    description: 'Replace the HTML or title of an existing report. Omitted fields stay unchanged.',
    inputSchema: { type: 'object', required: ['page'], properties: { page, ...pageProperties } },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'list_pages',
    description: 'List saved reports with their ids and linked request ids.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'get_page',
    description: 'Read a saved report including its HTML.',
    inputSchema: { type: 'object', required: ['page'], properties: { page } },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'list_tabs',
    description: 'List visible and hidden request tabs with their target, title, description, who opened them and the status of their last run.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'open_tab',
    description: 'Reveal an existing request, including a hidden draft, in Requests without changing its contents or sending it.',
    inputSchema: { type: 'object', required: ['tab'], properties: { tab } },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'get_tab',
    description: 'Show a tab: its request, metadata, description and the latest response with messages, headers and trailers.',
    inputSchema: {
      type: 'object',
      properties: {
        tab: { ...tab, description: `${tab.description} Defaults to "active".` },
        max_messages: { type: 'number', description: 'Most response messages to include (default 20).' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'fill_query',
    description:
      'Fill in a request without sending it, in a new tab (or an existing one), so the user can review and send it. ' +
      'Returns a warning when the request does not match the message type.',
    inputSchema: {
      type: 'object',
      properties: {
        ...queryProperties,
        focus: { type: 'boolean', description: 'Switch the app to this tab (default true).' }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'run_query',
    description:
      'Send a request and return the response. Opens a new tab unless "tab" is given; name it with "title" and explain it with "description". ' +
      'This really calls the server, which may change data.',
    inputSchema: {
      type: 'object',
      properties: {
        ...queryProperties,
        focus: { type: 'boolean', description: 'Switch the app to this tab (default false).' },
        wait_seconds: {
          type: 'number',
          description: 'How long to wait for the call to finish (default: server timeout plus 5 s, at most 120). Streams keep running in the tab.'
        },
        max_messages: { type: 'number', description: 'Most response messages to include (default 20).' }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  },
  {
    name: 'update_tab',
    description: 'Rename a tab or change its description. An empty string clears the value.',
    inputSchema: {
      type: 'object',
      required: ['tab'],
      properties: { tab, title: queryProperties.title, description: queryProperties.description }
    },
    annotations: { readOnlyHint: false, destructiveHint: false }
  },
  {
    name: 'close_tab',
    description: 'Close a tab. Requests linked from a page remain available as hidden tabs. Prefer closing only tabs you opened.',
    inputSchema: { type: 'object', required: ['tab'], properties: { tab } },
    annotations: { readOnlyHint: false, destructiveHint: true }
  }
]

class AppUnavailable extends Error {}

interface AppReply {
  ok: boolean
  result?: unknown
  error?: string
}

let nextId = 1

// Sends one request over a fresh connection and resolves with the reply.
function callApp(socketPath: string, tool: string, args: Record<string, unknown>): Promise<AppReply> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath)
    const id = nextId++
    let buffer = ''
    socket.setEncoding('utf8')
    socket.once('connect', () => socket.write(`${JSON.stringify({ id, tool, args })}\n`))
    socket.on('data', (chunk: string) => {
      buffer += chunk
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      socket.end()
      try {
        resolve(JSON.parse(buffer.slice(0, newline)))
      } catch (e) {
        reject(e)
      }
    })
    socket.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') {
        reject(new AppUnavailable('grpcAI is not running. Ask the user to start the grpcAI app, then try again.'))
      } else reject(e)
    })
    socket.once('close', () => reject(new AppUnavailable('grpcAI closed the connection without answering.')))
  })
}

export async function runMcpServer(socketPath: string, version: string): Promise<void> {
  const mcp = new Server({ name: 'grpcai', version }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS })

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))

  mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params
    if (!TOOLS.some((t) => t.name === name)) {
      return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] }
    }
    try {
      const reply = await callApp(socketPath, name, args as Record<string, unknown>)
      if (!reply.ok) return { isError: true, content: [{ type: 'text', text: reply.error ?? 'Unknown error' }] }
      return { content: [{ type: 'text', text: JSON.stringify(reply.result, null, 2) }] }
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }
    }
  })

  await mcp.connect(new StdioServerTransport())
}
