// Self-update from GitHub releases with electron-updater.
//
// The feed is the generic provider pointed at .../releases/latest/download (see
// electron-builder.yml), so the app only sees a release once CI has published
// it, never a draft that is still being filled. The renderer asks for a check,
// shows what was found, and on confirmation downloads; the new version is
// installed by "Restart now" or on the next quit.

import { app, BrowserWindow, ipcMain } from 'electron'
import { autoUpdater, type UpdateInfo as ElectronUpdateInfo } from 'electron-updater'
import type { UpdateInfo } from '@shared/settings'

function notesText(info: ElectronUpdateInfo): string | null {
  const notes = info.releaseNotes
  if (!notes) return null
  if (typeof notes === 'string') return notes.replace(/<[^>]+>/g, '').trim() || null
  return notes.map((n) => `${n.version}: ${n.note ?? ''}`.trim()).join('\n') || null
}

let downloading = false

// Errors can also arrive after a download finished, when macOS validates the code
// signature of the update before installing it.
function forwardErrors(): void {
  autoUpdater.on('error', (error: Error) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) win.webContents.send('update:error', error.message.split('\n')[0])
    }
  })
}

export function registerUpdater(): void {
  forwardErrors()
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  // Block maps are looked up next to the files of the latest release, which does
  // not work for the old version with the releases/latest/download feed.
  autoUpdater.disableDifferentialDownload = true
  autoUpdater.logger = null

  // For trying the flow against a local feed: GRPCAI_UPDATE_URL=http://localhost:8080/
  const testFeed = process.env.GRPCAI_UPDATE_URL
  if (testFeed) {
    autoUpdater.forceDevUpdateConfig = true
    autoUpdater.setFeedURL({ provider: 'generic', url: testFeed })
  }

  ipcMain.handle('update:check', async (): Promise<UpdateInfo | null> => {
    if (!app.isPackaged && !testFeed) {
      throw new Error('Updates work in the installed app, not in a development build.')
    }
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable) return null
    const info = result.updateInfo
    return { version: info.version, currentVersion: app.getVersion(), notes: notesText(info), date: info.releaseDate ?? null }
  })

  ipcMain.handle('update:install', async (event) => {
    if (downloading) throw new Error('The update is already downloading.')
    downloading = true
    const onProgress = (p: { percent: number; total: number }) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('update:progress', { fraction: p.total > 0 ? Math.min(1, p.percent / 100) : null })
      }
    }
    autoUpdater.on('download-progress', onProgress)
    try {
      await autoUpdater.downloadUpdate()
    } finally {
      autoUpdater.off('download-progress', onProgress)
      downloading = false
    }
  })

  ipcMain.handle('update:restart', () => {
    // isSilent=false shows the Windows installer progress; isForceRunAfter starts the new version.
    setImmediate(() => autoUpdater.quitAndInstall(false, true))
  })
}
