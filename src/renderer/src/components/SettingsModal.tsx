import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Select } from './Select'
import {
  DEFAULT_SETTINGS,
  FONT_SIZE_OPTIONS,
  TIMEOUT_OPTIONS,
  type AppInfo,
  type Settings
} from '@shared/settings'

export type SettingsSection = 'general' | 'requests' | 'agents' | 'data' | 'about'

type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

type Control =
  | { type: 'switch'; key: BoolKey }
  | { type: 'seg'; key: keyof Settings; options: { value: string; label: string }[] }
  | { type: 'select'; key: keyof Settings; options: { value: string; label: string }[]; numeric?: boolean }
  | { type: 'button'; text: string; action: 'copyClaude' | 'copyCodex' | 'copyJson' | 'openData' | 'checkUpdate' | 'restart' }

interface Row {
  id: string
  label: string
  desc: string
  control: Control
}

interface Section {
  id: SettingsSection
  title: string
  sub?: string
  rows: Row[]
}

// Shell quoting for the MCP setup commands.
function quote(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `"${text.replace(/(["\\$`])/g, '\\$1')}"`
}

export function mcpSetup(info: AppInfo): { claude: string; codex: string; json: string } {
  const command = [info.mcp.command, ...info.mcp.args].map(quote).join(' ')
  const env = Object.entries(info.mcp.env ?? {}).map(([k, v]) => quote(`${k}=${v}`))
  const claudeEnv = env.map((e) => ` -e ${e}`).join('')
  const codexEnv = env.map((e) => ` --env ${e}`).join('')
  const entry = { command: info.mcp.command, args: info.mcp.args, ...(info.mcp.env ? { env: info.mcp.env } : {}) }
  return {
    claude: `claude mcp add grpcai${claudeEnv} -- ${command}`,
    codex: `codex mcp add grpcai${codexEnv} -- ${command}`,
    json: JSON.stringify({ mcpServers: { grpcai: entry } }, null, 2)
  }
}

function sections(info: AppInfo | null): Section[] {
  return [
    {
      id: 'general',
      title: 'General',
      rows: [
        {
          id: 'appearance',
          label: 'Appearance',
          desc: 'System follows the macOS or Windows setting.',
          control: {
            type: 'seg',
            key: 'appearance',
            options: [
              { value: 'system', label: 'System' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' }
            ]
          }
        },
        {
          id: 'restoreTabs',
          label: 'Restore tabs on launch',
          desc: 'Reopen your request tabs as you left them. Servers, pages and linked requests are always kept.',
          control: { type: 'switch', key: 'restoreTabs' }
        },
        {
          id: 'autoUpdate',
          label: 'Check for updates automatically',
          desc: 'Looks for a new release on GitHub shortly after launch and asks before installing.',
          control: { type: 'switch', key: 'autoUpdate' }
        }
      ]
    },
    {
      id: 'requests',
      title: 'Requests',
      rows: [
        {
          id: 'defaultTimeoutSecs',
          label: 'Default timeout for new servers',
          desc: 'Deadline for calls. Each server can change it; 0 means no timeout.',
          control: {
            type: 'select',
            key: 'defaultTimeoutSecs',
            numeric: true,
            options: TIMEOUT_OPTIONS.map((s) => ({ value: String(s), label: s === 0 ? 'None' : `${s} s` }))
          }
        },
        {
          id: 'newTabView',
          label: 'New tabs open in',
          desc: 'How a gRPC request is edited at first; switch any time with Form · JSON.',
          control: {
            type: 'seg',
            key: 'newTabView',
            options: [
              { value: 'form', label: 'Form' },
              { value: 'json', label: 'JSON' }
            ]
          }
        },
        {
          id: 'codeFontSize',
          label: 'Code font size',
          desc: 'Request fields, the JSON editor and responses.',
          control: {
            type: 'select',
            key: 'codeFontSize',
            numeric: true,
            options: FONT_SIZE_OPTIONS.map((s) => ({ value: String(s), label: `${s} px` }))
          }
        }
      ]
    },
    {
      id: 'agents',
      title: 'Agents',
      sub: 'AI agents use grpcAI over MCP and work in the same tabs you see. Tabs they open are marked with ✦.',
      rows: [
        {
          id: 'agentsCanRun',
          label: 'Agents can run queries',
          desc: 'When off, agents can prepare requests and report links only open them. You choose when to send.',
          control: { type: 'switch', key: 'agentsCanRun' }
        },
        {
          id: 'agentsCanAddServers',
          label: 'Agents can add servers',
          desc: 'When off, agents work with the servers you added.',
          control: { type: 'switch', key: 'agentsCanAddServers' }
        },
        {
          id: 'mcpClaude',
          label: 'Add to Claude Code',
          desc: info ? mcpSetup(info).claude : '',
          control: { type: 'button', text: 'Copy command', action: 'copyClaude' }
        },
        {
          id: 'mcpCodex',
          label: 'Add to Codex',
          desc: info ? mcpSetup(info).codex : '',
          control: { type: 'button', text: 'Copy command', action: 'copyCodex' }
        },
        {
          id: 'mcpJson',
          label: 'Add to another agent',
          desc: "Copies an mcpServers entry for the agent's MCP config file.",
          control: { type: 'button', text: 'Copy JSON', action: 'copyJson' }
        }
      ]
    },
    {
      id: 'data',
      title: 'Data',
      rows: [
        {
          id: 'dataDir',
          label: 'App data folder',
          desc: info ? `Servers, tabs, reports, saved responses and settings live in ${info.dataDir}` : 'Servers, tabs, reports, saved responses and settings live here.',
          control: { type: 'button', text: 'Open folder', action: 'openData' }
        }
      ]
    },
    {
      id: 'about',
      title: 'About',
      rows: [
        {
          id: 'version',
          label: `grpcAI ${info ? `v${info.version}` : ''}`,
          desc: info?.packaged === false ? 'Development build: updates work in the installed app.' : 'gRPC and HTTP client',
          control: { type: 'button', text: 'Check for updates', action: 'checkUpdate' }
        }
      ]
    }
  ]
}

interface Props {
  settings: Settings
  info: AppInfo | null
  initialSection?: SettingsSection
  // Result of the last update check, shown under the version.
  updateStatus: string
  checkingUpdate: boolean
  updateReady: boolean
  onChange: (patch: Partial<Settings>) => void
  onReset: () => void
  onCheckUpdate: () => void
  onRestart: () => void
  onClose: () => void
}

export function SettingsModal(props: Props) {
  const { settings, onChange } = props
  const all = useMemo(() => sections(props.info), [props.info])
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<SettingsSection>(props.initialSection ?? 'general')
  const [confirmReset, setConfirmReset] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()

  const visible = all
    .map((section) => ({
      section,
      rows: section.rows.filter((row) => !q || `${row.label} ${row.desc} ${section.title}`.toLowerCase().includes(q))
    }))
    .filter((v) => v.rows.length > 0)

  const scrollTo = (id: SettingsSection) => {
    setActive(id)
    const body = bodyRef.current
    const el = body?.querySelector<HTMLElement>(`[data-section="${id}"]`)
    if (body && el) body.scrollTo({ top: el.offsetTop - body.offsetTop - 8, behavior: 'smooth' })
  }

  useEffect(() => {
    if (props.initialSection) scrollTo(props.initialSection)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  // The section list follows scrolling.
  const onScroll = () => {
    const body = bodyRef.current
    if (!body) return
    let current = visible[0]?.section.id
    for (const { section } of visible) {
      const el = body.querySelector<HTMLElement>(`[data-section="${section.id}"]`)
      if (el && el.offsetTop - body.offsetTop - 40 <= body.scrollTop) current = section.id
    }
    if (current) setActive(current)
  }

  const highlight = (text: string): ReactNode => {
    if (!q) return text
    const at = text.toLowerCase().indexOf(q)
    if (at < 0) return text
    return (
      <>
        {text.slice(0, at)}
        <mark className="settings-hit">{text.slice(at, at + q.length)}</mark>
        {text.slice(at + q.length)}
      </>
    )
  }

  const isChanged = (row: Row) => 'key' in row.control && settings[row.control.key] !== DEFAULT_SETTINGS[row.control.key]

  const copy = (id: string, text: string) => {
    void window.api.copyText(text)
    setCopied(id)
    window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500)
  }

  const runAction = (row: Row, action: Extract<Control, { type: 'button' }>['action']) => {
    const setup = props.info ? mcpSetup(props.info) : null
    if (action === 'copyClaude' && setup) copy(row.id, setup.claude)
    else if (action === 'copyCodex' && setup) copy(row.id, setup.codex)
    else if (action === 'copyJson' && setup) copy(row.id, setup.json)
    else if (action === 'openData') void window.api.openDataDir()
    else if (action === 'checkUpdate') props.onCheckUpdate()
    else if (action === 'restart') props.onRestart()
  }

  const renderControl = (row: Row): ReactNode => {
    const c = row.control
    switch (c.type) {
      case 'switch':
        return (
          <button
            role="switch"
            aria-checked={settings[c.key]}
            aria-label={row.label}
            className={`switch ${settings[c.key] ? 'on' : ''}`}
            onClick={() => onChange({ [c.key]: !settings[c.key] } as Partial<Settings>)}
          >
            <i />
          </button>
        )
      case 'seg':
        return (
          <span className="segmented" role="group" aria-label={row.label}>
            {c.options.map((o) => (
              <button
                key={o.value}
                aria-pressed={settings[c.key] === o.value}
                className={settings[c.key] === o.value ? 'active' : ''}
                onClick={() => onChange({ [c.key]: o.value } as Partial<Settings>)}
              >
                {o.label}
              </button>
            ))}
          </span>
        )
      case 'select':
        return (
          <Select
            className="settings-select"
            aria-label={row.label}
            value={String(settings[c.key])}
            options={c.options.map((o) => ({ value: String(o.value), label: o.label }))}
            onChange={(v) => onChange({ [c.key]: c.numeric ? Number(v) : v } as Partial<Settings>)}
          />
        )
      case 'button': {
        if (row.id === 'version' && props.updateReady) {
          return (
            <button className="btn primary" onClick={props.onRestart}>
              Restart to update
            </button>
          )
        }
        const busy = row.id === 'version' && props.checkingUpdate
        return (
          <button className="btn" disabled={busy} onClick={() => runAction(row, c.action)}>
            {copied === row.id ? 'Copied' : busy ? 'Checking…' : c.text}
          </button>
        )
      }
    }
  }

  const describe = (row: Row) => (row.id === 'version' && props.updateStatus ? `${row.desc} · ${props.updateStatus}` : row.desc)

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal settings-modal" role="dialog" aria-label="Settings">
        <div className="settings-head">
          <input
            autoFocus
            className="input settings-search"
            placeholder="Search settings…"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <strong>Settings</strong>
          <button className="icon-btn" aria-label="Close settings" onClick={props.onClose}>
            ×
          </button>
        </div>
        <div className="settings-wrap">
          <nav className="settings-nav" aria-label="Settings sections">
            {all.map((section) => {
              const hits = visible.find((v) => v.section.id === section.id)?.rows.length ?? 0
              return (
                <button
                  key={section.id}
                  className={active === section.id ? 'active' : ''}
                  disabled={q !== '' && hits === 0}
                  onClick={() => scrollTo(section.id)}
                >
                  {section.title}
                  {q && hits > 0 && <span className="count">{hits}</span>}
                </button>
              )
            })}
          </nav>
          <div className="settings-body" ref={bodyRef} onScroll={onScroll}>
            {visible.length === 0 && <p className="muted">No settings match “{query}”.</p>}
            {visible.map(({ section, rows }) => (
              <section key={section.id} data-section={section.id}>
                <h4>{section.title}</h4>
                {section.sub && !q && <p className="settings-sub">{section.sub}</p>}
                {rows.map((row) => (
                  <div key={row.id} className={`settings-row ${isChanged(row) ? 'is-changed' : ''}`}>
                    <div className="settings-label">
                      <span className="lbl">{highlight(row.label)}</span>
                      <span className={`desc ${row.id.startsWith('mcp') ? 'mono' : ''}`}>{describe(row)}</span>
                    </div>
                    <div className="settings-control">{renderControl(row)}</div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
        <div className="settings-foot">
          {confirmReset ? (
            <>
              <span className="error">Reset every setting to its default?</span>
              <span className="spacer" />
              <button className="btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  setConfirmReset(false)
                  props.onReset()
                }}
              >
                Reset everything
              </button>
            </>
          ) : (
            <>
              <span className="muted small">Changes apply immediately and are saved automatically.</span>
              <span className="spacer" />
              <button className="btn" onClick={() => setConfirmReset(true)}>
                Reset all to defaults
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
