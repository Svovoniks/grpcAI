import type { JSX } from 'react'

const TOKEN = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g

// Read only JSON with light syntax highlighting. Non JSON text is shown as is.
export function JsonView({ text }: { text: string }) {
  const parts: (string | JSX.Element)[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(TOKEN)) {
    const start = m.index ?? 0
    if (start > last) parts.push(text.slice(last, start))
    let cls = 'j-num'
    if (m[1]) cls = m[2] ? 'j-key' : 'j-str'
    else if (m[3]) cls = 'j-lit'
    parts.push(
      <span key={i++} className={cls}>
        {m[1] ?? m[0]}
      </span>
    )
    if (m[1] && m[2]) parts.push(m[2])
    last = start + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <pre className="json-view">{parts}</pre>
}
