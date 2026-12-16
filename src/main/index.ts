import path from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type {
  CallEvent,
  FilePickOptions,
  GrpcCallRequest,
  GrpcValidateRequest,
  HttpCallRequest,
  SchemaResult,
  ServerConfig,
  Workspace
} from '@shared/types'
import { cancelGrpcCall, forgetSchema, loadGrpcSchema, startGrpcCall, validateGrpcRequest } from './grpc/call'
import { controlSocketPath, failPendingRequests, startControlServer, stopControlServer } from './control'
import { closeAllClients, closeClient } from './grpc/client'
import { cancelHttpCall, startHttpCall } from './http/call'
import { loadHttpSchema } from './http/openapi'
import type { AppInfo, Settings } from '@shared/settings'
import { attachInbox, closeInbox } from './inbox'
import { runMcpServer } from './mcp'
import { applySettings, loadSettings, saveSettings } from './settings'
import { registerUpdater } from './updater'
import { loadWorkspace, saveWorkspace } from './store'

const isMac = process.platform === 'darwin'

// The renderer that loaded the workspace and can answer agent requests.
let readyRenderer: WebContents | null = null
const watchedRenderers = new WeakSet<WebContents>()

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'grpcAI',
    // Linux and Windows dev runs use this for the window and taskbar icon.
    ...(!isMac && !app.isPackaged ? { icon: path.join(app.getAppPath(), 'build/icon.png') } : {}),
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 13 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())
  // Use physical keys even when focus is in an editor or a report iframe.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return
    if (input.code !== 'Comma' && input.code !== 'Period') return
    event.preventDefault()
    win.webContents.send('menu:command', input.code === 'Comma' ? 'previous-tab' : 'next-tab')
  })
  win.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && event.url !== 'about:srcdoc') event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  return win
}

function sendMenuCommand(command: string): void {
  BrowserWindow.getFocusedWindow()?.webContents.send('menu:command', command)
}

function buildMenu(): void {
  const settingsItem: MenuItemConstructorOptions = {
    label: 'Settings…',
    accelerator: isMac ? 'Cmd+,' : 'Ctrl+Alt+,',
    click: () => sendMenuCommand('open-settings')
  }
  const updatesItem: MenuItemConstructorOptions = { label: 'Check for Updates…', click: () => sendMenuCommand('check-updates') }
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              updatesItem,
              { type: 'separator' as const },
              settingsItem,
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        ...(isMac ? [] : [settingsItem, updatesItem, { type: 'separator' as const }]),
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => sendMenuCommand('new-tab') },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => sendMenuCommand('close-tab') },
        { type: 'separator' },
        { label: 'Add Server…', accelerator: 'CmdOrCtrl+Shift+N', click: () => sendMenuCommand('add-server') },
        { type: 'separator' },
        isMac ? { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: () => sendMenuCommand('toggle-sidebar') },
        { label: 'Find Method…', accelerator: 'CmdOrCtrl+P', click: () => sendMenuCommand('find-method') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerIpc(): void {
  ipcMain.handle('workspace:load', () => loadWorkspace())
  ipcMain.handle('settings:load', () => loadSettings())
  ipcMain.handle('settings:save', (_e, settings: Settings) => saveSettings(settings))
  ipcMain.handle('app:info', (): AppInfo => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    dataDir: app.getPath('userData'),
    // The installed app serves MCP from its own binary in Node mode (see mcpServer.ts);
    // a development checkout goes through the grpcai command.
    mcp: app.isPackaged
      ? {
          command: process.execPath,
          args: [path.join(__dirname, 'mcpServer.js'), controlSocketPath()],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      : { command: 'grpcai', args: ['mcp'] }
  }))
  ipcMain.handle('app:copy', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('app:open-data-dir', () => shell.openPath(app.getPath('userData')))
  ipcMain.handle('workspace:save', (_e, ws: Workspace) => saveWorkspace(ws))

  ipcMain.handle('schema:load', async (_e, server: ServerConfig): Promise<SchemaResult> => {
    try {
      if (server.kind === 'grpc') {
        closeClient(server.id)
        forgetSchema(server.id)
        return { ok: true, schema: await loadGrpcSchema(server) }
      }
      return { ok: true, schema: await loadHttpSchema(server) }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  ipcMain.handle('call:grpc', (event, req: GrpcCallRequest) => {
    const emit = (ev: CallEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('call:event', ev)
    }
    void startGrpcCall(req, emit)
  })

  ipcMain.handle('call:http', (event, req: HttpCallRequest) => {
    const emit = (ev: CallEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('call:event', ev)
    }
    void startHttpCall(req, emit)
  })

  ipcMain.handle('call:cancel', (_e, callId: string) => {
    if (!cancelGrpcCall(callId)) cancelHttpCall(callId)
  })

  ipcMain.handle('inbox:ready', (event) => {
    const contents = event.sender
    if (!watchedRenderers.has(contents)) {
      watchedRenderers.add(contents)
      // A reload or crash drops the page that was answering agent requests.
      const lost = (reason: string) => {
        if (readyRenderer !== contents) return
        readyRenderer = null
        failPendingRequests(reason)
      }
      contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) lost('grpcAI reloaded its window before answering. Try again.')
      })
      contents.on('render-process-gone', () => lost('grpcAI window crashed before answering. Try again.'))
      contents.once('destroyed', () => lost('grpcAI window was closed before answering.'))
    }
    readyRenderer = contents
    attachInbox(contents)
  })

  ipcMain.handle('grpc:validate', (_e, req: GrpcValidateRequest) => validateGrpcRequest(req))

  ipcMain.handle('dialog:pick', async (event, options: FilePickOptions) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const properties: ('openFile' | 'openDirectory' | 'multiSelections')[] = [
      options.directory ? 'openDirectory' : 'openFile'
    ]
    if (options.multiple) properties.push('multiSelections')
    const dialogOptions = {
      title: options.title,
      properties,
      filters: options.extensions?.length ? [{ name: 'Files', extensions: options.extensions }] : undefined
    }
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    return result.canceled ? [] : result.filePaths
  })
}

function startApp(): void {
  app.whenReady().then(() => {
    applySettings(loadSettings())
    // Packaged builds get the icon from the bundle; a dev run would show the stock Electron icon.
    if (isMac && !app.isPackaged) app.dock?.setIcon(path.join(app.getAppPath(), 'build/icon.png'))
    buildMenu()
    registerIpc()
    registerUpdater()
    createWindow()
    void startControlServer(() => (readyRenderer && !readyRenderer.isDestroyed() ? readyRenderer : null))
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    closeAllClients()
    if (!isMac) app.quit()
  })

  app.on('will-quit', () => {
    closeInbox()
    stopControlServer()
  })
}

// "grpcAI --mcp" runs the MCP server over stdio for an agent instead of the app
// window; it forwards to the app the user has open. Settings now offer mcpServer.js
// in Node mode instead (see there why); this stays for existing agent configs.
if (process.argv.includes('--mcp')) {
  app.dock?.hide()
  runMcpServer(controlSocketPath(), app.getVersion()).catch((e: Error) => {
    process.stderr.write(`grpcAI MCP server failed: ${e.message}\n`)
    app.exit(1)
  })
  // Leave once the agent closes stdin.
  process.stdin.on('close', () => app.exit(0))
} else {
  startApp()
}
