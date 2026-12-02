import { contextBridge, ipcRenderer } from 'electron'
import type { UpdateProgress } from '@shared/settings'
import type { AgentRequest, CallEvent, GrpcAiApi, InboxCommand } from '@shared/types'

const api: GrpcAiApi = {
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  appInfo: () => ipcRenderer.invoke('app:info'),
  copyText: (text) => ipcRenderer.invoke('app:copy', text),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateProgress: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: UpdateProgress) => listener(progress)
    ipcRenderer.on('update:progress', handler)
    return () => ipcRenderer.removeListener('update:progress', handler)
  },
  restartToUpdate: () => ipcRenderer.invoke('update:restart'),
  onUpdateError: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, message: string) => listener(message)
    ipcRenderer.on('update:error', handler)
    return () => ipcRenderer.removeListener('update:error', handler)
  },
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: (ws) => ipcRenderer.invoke('workspace:save', ws),
  loadSchema: (server) => ipcRenderer.invoke('schema:load', server),
  startGrpcCall: (req) => ipcRenderer.invoke('call:grpc', req),
  startHttpCall: (req) => ipcRenderer.invoke('call:http', req),
  cancelCall: (callId) => ipcRenderer.invoke('call:cancel', callId),
  onCallEvent: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: CallEvent) => listener(ev)
    ipcRenderer.on('call:event', handler)
    return () => ipcRenderer.removeListener('call:event', handler)
  },
  onMenuCommand: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, command: string) => listener(command)
    ipcRenderer.on('menu:command', handler)
    return () => ipcRenderer.removeListener('menu:command', handler)
  },
  pickPaths: (options) => ipcRenderer.invoke('dialog:pick', options),
  inboxReady: () => ipcRenderer.invoke('inbox:ready'),
  onAgentRequest: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, request: AgentRequest) => listener(request)
    ipcRenderer.on('agent:request', handler)
    return () => ipcRenderer.removeListener('agent:request', handler)
  },
  respondAgent: (response) => ipcRenderer.invoke('agent:response', response),
  validateGrpcRequest: (req) => ipcRenderer.invoke('grpc:validate', req),
  onInboxCommand: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, command: InboxCommand) => listener(command)
    ipcRenderer.on('inbox:command', handler)
    return () => ipcRenderer.removeListener('inbox:command', handler)
  }
}

contextBridge.exposeInMainWorld('api', api)
