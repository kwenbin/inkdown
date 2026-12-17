import type { EditorView, ViewUpdate } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useEffect, useRef } from "react";
import { editorExtensions } from "../editorTheme";

export interface EditorScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

interface EditorPaneProps {
  content: string;
  onChange: (value: string) => void;
  onScroll?: (metrics: EditorScrollMetrics) => void;
  onViewReady?: (view: EditorView | null) => void;
  onCursorLine?: (line: number) => void;
}

export function EditorPane({ content, onChange, onScroll, onViewReady, onCursorLine }: EditorPaneProps) {
  const onScrollRef = useRef(onScroll);
  const onViewReadyRef = useRef(onViewReady);
  const onCursorLineRef = useRef(onCursorLine);
  const scrollCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onScrollRef.current = onScroll;
    onViewReadyRef.current = onViewReady;
    onCursorLineRef.current = onCursorLine;
  }, [onScroll, onViewReady, onCursorLine]);

  useEffect(() => () => {
    scrollCleanupRef.current?.();
    scrollCleanupRef.current = null;
    onViewReadyRef.current?.(null);
  }, []);

  const handleCreateEditor = useCallback((view: EditorView) => {
    scrollCleanupRef.current?.();
    const handleScroll = () => {
      onScrollRef.current?.({
        scrollTop: view.scrollDOM.scrollTop,
        scrollHeight: view.scrollDOM.scrollHeight,
        clientHeight: view.scrollDOM.clientHeight,
      });
    };
    view.scrollDOM.addEventListener("scroll", handleScroll, { passive: true });
    scrollCleanupRef.current = () => view.scrollDOM.removeEventListener("scroll", handleScroll);
    onCursorLineRef.current?.(view.state.doc.lineAt(view.state.selection.main.head).number);
    onViewReadyRef.current?.(view);
  }, []);

  const handleUpdate = useCallback((update: ViewUpdate) => {
    if (!update.selectionSet && !update.docChanged) return;
    const { state } = update;
    onCursorLineRef.current?.(state.doc.lineAt(state.selection.main.head).number);
  }, []);

  return (
    <CodeMirror
      value={content}
      height="100%"
      theme="light"
      extensions={editorExtensions}
      onChange={onChange}
      onCreateEditor={handleCreateEditor}
      onUpdate={handleUpdate}
      autoFocus
      placeholder="从这里开始书写…"
      basicSetup={{
        lineNumbers: true,
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: true,
        highlightSelectionMatches: false,
        autocompletion: false,
        drawSelection: true,
        searchKeymap: true,
      }}
    />
  );
}
