import CodeMirror from "@uiw/react-codemirror";
import { editorExtensions } from "../editorTheme";

interface EditorPaneProps {
  content: string;
  onChange: (value: string) => void;
}

export function EditorPane({ content, onChange }: EditorPaneProps) {
  return (
    <CodeMirror
      value={content}
      height="100%"
      theme="light"
      extensions={editorExtensions}
      onChange={onChange}
      autoFocus
      placeholder="从这里开始书写…"
      basicSetup={{
        lineNumbers: true,
        foldGutter: false,
        highlightActiveLine: true,
        highlightActiveLineGutter: true,
        autocompletion: false,
        searchKeymap: true,
      }}
    />
  );
}
