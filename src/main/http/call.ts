// Runs HTTP requests through Chromium's network stack, which honours the system
// proxy settings and certificate store.

import { net } from 'electron'
import { httpBody, type CallEvent, type HttpCallRequest } from '@shared/types'

type Emit = (event: CallEvent) => void

const active = new Map<string, AbortController>()

export function cancelHttpCall(callId: string): boolean {
  const controller = active.get(callId)
  if (!controller) return false
  controller.abort('cancelled')
  return true
}

export function buildUrl(req: HttpCallRequest): string {
  let base = req.server.baseUrl.trim().replace(/\/+$/, '')
  if (!/^[a-z]+:\/\//i.test(base)) base = `http://${base}`
  let path = req.path.trim().replace(/\{([^}]+)\}/g, (_, name: string) =>
    encodeURIComponent(req.pathParams[name] ?? '')
  )
  if (path && !path.startsWith('/') && !path.startsWith('?')) path = `/${path}`
  const url = new URL(base + path)
  for (const { key, value } of req.query) {
    if (key.trim()) url.searchParams.append(key.trim(), value)
  }
  return url.toString()
}

function prettyBody(text: string, contentType: string): string {
  const looksJson = contentType.includes('json') || /^\s*[[{]/.test(text)
  if (!looksJson) return text
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

export async function startHttpCall(req: HttpCallRequest, emit: Emit): Promise<void> {
  const started = Date.now()
  const end = (code: number, codeName: string, ok: boolean, message?: string) =>
    emit({
      callId: req.callId,
      type: 'end',
      ok,
      code,
      codeName,
      message,
      trailers: [],
      durationMs: Date.now() - started
    })

  let url: string
  try {
    url = buildUrl(req)
  } catch (e) {
    end(-1, 'CLIENT_ERROR', false, `Invalid URL: ${(e as Error).message}`)
    return
  }

  const method = req.method.toUpperCase()
  const headers = new Headers()
  try {
    for (const { key, value } of req.headers) {
      if (key.trim()) headers.append(key.trim(), value)
    }
  } catch (e) {
    end(-1, 'CLIENT_ERROR', false, (e as Error).message)
    return
  }
  const body = httpBody(req)
  if (body && !headers.has('content-type')) headers.set('content-type', 'application/json')

  const controller = new AbortController()
  active.set(req.callId, controller)
  const timer =
    req.server.timeoutMs > 0 ? setTimeout(() => controller.abort('timeout'), req.server.timeoutMs) : undefined

  try {
    const res = await net.fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal
    })
    emit({ callId: req.callId, type: 'headers', entries: [...res.headers.entries()].map(([key, value]) => ({ key, value })) })
    const text = await res.text()
    if (text) {
      emit({ callId: req.callId, type: 'message', body: prettyBody(text, res.headers.get('content-type') ?? ''), at: Date.now() })
    }
    end(res.status, res.statusText || String(res.status), res.ok)
  } catch (e) {
    const reason = controller.signal.reason
    if (reason === 'timeout') end(-1, 'TIMEOUT', false, `No response within ${req.server.timeoutMs} ms`)
    else if (reason === 'cancelled') end(-1, 'CANCELLED', false, 'Cancelled')
    else {
      const err = e as Error & { cause?: Error }
      end(-1, 'NETWORK_ERROR', false, err.cause?.message ?? err.message)
    }
  } finally {
    clearTimeout(timer)
    active.delete(req.callId)
  }
}
