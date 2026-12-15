import type { ResponseState } from '@shared/types'
import { runStatus } from '../requests'

const hints = {
  'Not run': 'No run recorded for this version of the request.',
  Running: 'Waiting for this call to finish.',
  Ran: 'grpcAI received the displayed response for this request. Check the response status for success or failure.',
  Unconfirmed: 'The call ended without a confirmed reply. The server may have received it.',
  Unverified: 'This saved response has no matching run in this app session.'
}

export function RunMark({ response, compact }: { response?: ResponseState; compact?: boolean }) {
  const status = runStatus(response)
  const title = response && status === 'Ran' ? `${hints.Ran} Started ${new Date(response.startedAt).toLocaleString()}` : hints[status]
  const symbol = status === 'Ran' ? '✓' : status === 'Not run' ? '○' : '?'
  return (
    <span className="run-mark" data-status={status} title={`${status} · ${title}`} aria-label={status}>
      {status === 'Running' ? <span className="spinner tiny" /> : <span aria-hidden="true">{symbol}</span>}
      {!compact && status}
    </span>
  )
}
