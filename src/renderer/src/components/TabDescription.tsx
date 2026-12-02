import { useState } from 'react'

interface Props {
  description: string
  byAgent: boolean
  onChange: (description: string) => void
}

// Note shown under the request bar. Click to edit; clearing it removes the note.
export function TabDescription({ description, byAgent, onChange }: Props) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(description)

  const commit = () => {
    setEditing(false)
    if (text.trim() !== description) onChange(text.trim())
  }

  return (
    <div className="tab-description">
      {byAgent && (
        <span className="agent-mark" title="Opened by an agent">
          ✦
        </span>
      )}
      {editing ? (
        <textarea
          autoFocus
          className="input description-input"
          value={text}
          rows={Math.min(6, Math.max(1, text.split('\n').length))}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              setText(description)
              setEditing(false)
            }
          }}
        />
      ) : (
        <button className="description-text" title="Click to edit" onClick={() => setEditing(true)}>
          {description}
        </button>
      )}
      <button className="icon-btn" title="Remove description" onClick={() => onChange('')}>
        ×
      </button>
    </div>
  )
}
