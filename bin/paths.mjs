// Locations shared by the grpcai command line tool and the MCP bridge. They must
// match what the Electron app uses (app.getPath('userData') for "grpcAI").

import os from 'node:os'
import path from 'node:path'

const APP_NAME = 'grpcAI'

export function userDataDir() {
  if (process.env.GRPCAI_USER_DATA) return path.resolve(process.env.GRPCAI_USER_DATA)
  const home = os.homedir()
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', APP_NAME)
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), APP_NAME)
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, '.config'), APP_NAME)
}

export function controlSocketPath() {
  if (process.platform === 'win32') return `\\\\.\\pipe\\grpcai-${os.userInfo().username}`
  return path.join(userDataDir(), 'control.sock')
}
