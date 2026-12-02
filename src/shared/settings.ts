// User preferences, saved as settings.json in the app's data folder.

export type Appearance = 'system' | 'dark' | 'light'
export type TabView = 'form' | 'json'

export interface Settings {
  // General
  appearance: Appearance
  restoreTabs: boolean
  autoUpdate: boolean
  // Version the user chose to skip in the update dialog; a newer one is offered again.
  skippedUpdate: string
  // Requests
  defaultTimeoutSecs: number
  newTabView: TabView
  codeFontSize: number
  // Agents
  agentsCanRun: boolean
  agentsCanAddServers: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  appearance: 'system',
  restoreTabs: true,
  autoUpdate: true,
  skippedUpdate: '',
  defaultTimeoutSecs: 30,
  newTabView: 'form',
  codeFontSize: 12,
  agentsCanRun: true,
  agentsCanAddServers: true
}

export const TIMEOUT_OPTIONS = [0, 5, 15, 30, 60, 300]
export const FONT_SIZE_OPTIONS = [11, 12, 13, 14, 15, 16]

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
const int = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback

// A damaged or older settings file never breaks the app: unknown values fall back to defaults.
export function normalizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS
  if (!isRecord(raw)) return { ...d }
  return {
    appearance: oneOf(raw.appearance, ['system', 'dark', 'light'], d.appearance),
    restoreTabs: bool(raw.restoreTabs, d.restoreTabs),
    autoUpdate: bool(raw.autoUpdate, d.autoUpdate),
    skippedUpdate: typeof raw.skippedUpdate === 'string' ? raw.skippedUpdate.slice(0, 40) : d.skippedUpdate,
    defaultTimeoutSecs: int(raw.defaultTimeoutSecs, 0, 86_400, d.defaultTimeoutSecs),
    newTabView: oneOf(raw.newTabView, ['form', 'json'], d.newTabView),
    codeFontSize: int(raw.codeFontSize, 10, 20, d.codeFontSize),
    agentsCanRun: bool(raw.agentsCanRun, d.agentsCanRun),
    agentsCanAddServers: bool(raw.agentsCanAddServers, d.agentsCanAddServers)
  }
}

export const sameVersion = (a: string, b: string) => a.replace(/^v/, '') === b.replace(/^v/, '')

// ---------- app info and updates ----------

export interface AppInfo {
  version: string
  packaged: boolean
  dataDir: string
  // How an agent starts the MCP server for this installation.
  mcp: { command: string; args: string[]; env?: Record<string, string> }
}

export interface UpdateInfo {
  version: string
  currentVersion: string
  notes: string | null
  date: string | null
}

// Fraction 0..1 of the download, or null when the size is unknown.
export type UpdateProgress = { fraction: number | null }
