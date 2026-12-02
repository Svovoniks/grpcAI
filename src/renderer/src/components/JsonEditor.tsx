import { json } from '@codemirror/lang-json'
import CodeMirror from '@uiw/react-codemirror'
import { useColorScheme } from '../useColorScheme'

const extensions = [json()]

export function JsonEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const scheme = useColorScheme()
  return (
    <CodeMirror
      className="json-editor"
      value={value}
      height="100%"
      theme={scheme}
      extensions={extensions}
      basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false, foldGutter: true }}
      onChange={onChange}
    />
  )
}
