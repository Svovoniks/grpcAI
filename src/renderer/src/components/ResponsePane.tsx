import type { ResponseState } from '../model'
import { JsonView } from './JsonView'

interface Props {
  response?: ResponseState
  streaming: boolean
  onCancel: () => void
}

function time(at: number): string {
  const d = new Date(at)
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

function Status({ response, onCancel }: { response: ResponseState; onCancel: () => void }) {
  if (response.running) {
    return (
      <span className="status running">
        <span className="spinner" /> Running
        <button className="link" onClick={onCancel}>
          Cancel
        </button>
      </span>
    )
  }
  const end = response.end
  if (!end) return null
  const label = end.code >= 100 ? `${end.code} ${end.codeName}` : end.codeName
  return (
    <span className="status">
      <span className={end.ok ? 'ok' : 'bad'}>{label}</span>
      <span className="muted"> · {end.durationMs} ms</span>
    </span>
  )
}

export function ResponsePane({ response, streaming, onCancel }: Props) {
  const metadata = [
    ...(response?.headers ?? []).map((e) => ({ ...e, trailer: false })),
    ...(response?.end?.trailers ?? []).map((e) => ({ ...e, trailer: true }))
  ]
  const many = streaming || (response?.messages.length ?? 0) > 1

  return (
    <section className="pane response-pane">
      <div className="pane-tabs">
        <span className="pane-tab active">Response</span>
        <span className="spacer" />
        {response && <Status response={response} onCancel={onCancel} />}
      </div>
      <div className="response-body">
        {!response && <div className="empty">Send a request to see the response here.</div>}
        {response?.end && !response.end.ok && response.end.message && (
          <div className="error-box">{response.end.message}</div>
        )}
        {response && !many && response.messages[0] && <JsonView text={response.messages[0].body} />}
        {response &&
          many &&
          response.messages.map((m, i) => (
            <div className="stream-item" key={i}>
              <div className="stream-item-head muted small">
                #{i + 1} · {time(m.at)}
              </div>
              <JsonView text={m.body} />
            </div>
          ))}
        {response && many && response.messages.length === 0 && !response.running && (
          <div className="muted small">No messages received.</div>
        )}
      </div>
      <div className="response-metadata">
        <div className="section-title">Metadata</div>
        {metadata.length === 0 ? (
          <div className="muted small">{response ? 'No metadata received.' : 'Response headers and trailers appear here.'}</div>
        ) : (
          <table className="metadata-table">
            <tbody>
              {metadata.map((m, i) => (
                <tr key={i}>
                  <td className="mono muted">{m.key}</td>
                  <td className="mono">{m.value}</td>
                  <td>{m.trailer && <span className="tag">trailer</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}
