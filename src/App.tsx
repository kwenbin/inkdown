import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import type { EditorView } from "@codemirror/view";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Columns2,
  Eye,
  FilePlus2,
  FileText,
  FileUp,
  FolderOpen,
  HardDrive,
  Info,
  Keyboard,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Save,
  SaveAll,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { EditorPane, type EditorScrollMetrics } from "./components/EditorPane";
import { MarkdownPreview } from "./components/MarkdownPreview";
import { MarkdownToolbar } from "./components/MarkdownToolbar";
import { ReadingView } from "./components/ReadingView";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { Sidebar } from "./components/Sidebar";
import { Welcome } from "./components/Welcome";
import { applyMarkdownCommand, type MarkdownCommand } from "./formatting";
import type {
  DocumentState,
  FileMetadata,
  FolderContents,
  MarkdownDocument,
  ToastState,
  ViewMode,
  Workspace,
  WorkspaceState,
} from "./types";

const MARKDOWN_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function countWords(content: string): number {
  const latinWords = content.match(/[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/g)?.length ?? 0;
  const cjkCharacters = content.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  return latinWords + cjkCharacters;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLocaleLowerCase();
}

function isPathInside(filePath: string, rootPath: string): boolean {
  const file = normalizePath(filePath);
  const root = normalizePath(rootPath);
  return file === root || file.startsWith(`${root}/`);
}

export default function App() {
  const [document, setDocument] = useState<DocumentState | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspacePath, setActiveWorkspacePath] = useState<string | null>(null);
  const [workspacesHydrated, setWorkspacesHydrated] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [busy, setBusy] = useState<"open" | "save" | "folder" | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const documentRef = useRef<DocumentState | null>(null);
  const dirtyRef = useRef(false);
  const allowCloseRef = useRef(false);
  const editorViewRef = useRef<EditorView | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSyncRef = useRef<{ source: "editor" | "preview"; until: number } | null>(null);

  const isDirty = document ? document.content !== document.savedContent : false;

  useEffect(() => {
    documentRef.current = document;
    dirtyRef.current = isDirty;
  }, [document, isDirty]);

  const showToast = useCallback((message: string, type: ToastState["type"] = "info") => {
    setToast({ id: Date.now(), message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.type === "error" ? 6000 : 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    const title = document ? `${isDirty ? "● " : ""}${document.name} — Inkdown` : "Inkdown — Markdown 编辑器";
    void appWindow.setTitle(title).catch(() => undefined);
  }, [document, isDirty]);

  const confirmDiscard = useCallback(async () => {
    if (!document || !isDirty) return true;
    return ask(`“${document.name}”有尚未保存的修改。\n继续操作将丢失这些修改。`, {
      title: "未保存的更改",
      kind: "warning",
      okLabel: "放弃修改",
      cancelLabel: "继续编辑",
    });
  }, [document, isDirty]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    const unlisten = appWindow.onCloseRequested(async (event) => {
      if (allowCloseRef.current) return;

      if (!documentRef.current || !dirtyRef.current) {
        allowCloseRef.current = true;
        await appWindow.destroy();
        return;
      }

      event.preventDefault();
      const discard = await ask("当前文档有未保存的修改，确定要关闭吗？", {
        title: "关闭 Inkdown",
        kind: "warning",
        okLabel: "放弃并关闭",
        cancelLabel: "继续编辑",
      });
      if (discard) {
        allowCloseRef.current = true;
        await appWindow.destroy();
      }
    });
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const restoreWorkspaces = async () => {
      try {
        const saved = await invoke<WorkspaceState>("load_workspace_state");
        const restored = await Promise.all(
          saved.workspaces.map(async (workspace): Promise<Workspace | null> => {
            try {
              const contents = await invoke<FolderContents>("list_markdown_files", { path: workspace.path });
              return {
                path: contents.path,
                name: contents.name,
                files: contents.files,
                truncated: contents.truncated,
              };
            } catch {
              return null;
            }
          }),
        );
        if (cancelled) return;

        const available = restored.filter((workspace): workspace is Workspace => workspace !== null);
        setWorkspaces(available);
        const preferred = available.find((workspace) => workspace.path === saved.activeWorkspacePath);
        setActiveWorkspacePath(preferred?.path ?? available[0]?.path ?? null);
        if (available.length < saved.workspaces.length) {
          showToast(`${saved.workspaces.length - available.length} 个工作区无法访问，已跳过`, "info");
        }
      } catch (error) {
        if (!cancelled) showToast(`恢复工作区失败：${errorMessage(error)}`, "error");
      } finally {
        if (!cancelled) setWorkspacesHydrated(true);
      }
    };

    void restoreWorkspaces();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    if (!workspacesHydrated) return;
    const state: WorkspaceState = {
      workspaces: workspaces.map(({ path, name }) => ({ path, name })),
      activeWorkspacePath: workspaces.some((workspace) => workspace.path === activeWorkspacePath)
        ? activeWorkspacePath
        : null,
    };
    void invoke("save_workspace_state", { state }).catch((error) => {
      showToast(`保存工作区记录失败：${errorMessage(error)}`, "error");
    });
  }, [workspaces, activeWorkspacePath, workspacesHydrated, showToast]);

  const refreshWorkspace = useCallback(async (workspacePath: string) => {
    try {
      const contents = await invoke<FolderContents>("list_markdown_files", { path: workspacePath });
      setWorkspaces((current) =>
        current.map((workspace) =>
          workspace.path === workspacePath
            ? {
                path: contents.path,
                name: contents.name,
                files: contents.files,
                truncated: contents.truncated,
              }
            : workspace,
        ),
      );
    } catch {
      // Keep the previous file list when a background refresh fails.
    }
  }, []);

  const loadDocument = useCallback(async (path: string, checkUnsaved = true) => {
    if (checkUnsaved && !(await confirmDiscard())) return;
    setBusy("open");
    try {
      const loaded = await invoke<MarkdownDocument>("read_markdown_file", { path });
      setDocument({
        path: loaded.path,
        name: loaded.name,
        content: loaded.content,
        savedContent: loaded.content,
        size: loaded.size,
        modified: loaded.modified,
      });
      const owner = workspaces.find((workspace) => isPathInside(loaded.path, workspace.path));
      if (owner) setActiveWorkspacePath(owner.path);
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }, [confirmDiscard, showToast, workspaces]);

  const openFile = useCallback(async () => {
    if (busy || !(await confirmDiscard())) return;
    try {
      const selected = await open({
        title: "打开 Markdown 文件",
        multiple: false,
        directory: false,
        filters: MARKDOWN_FILTERS,
      });
      if (typeof selected === "string") await loadDocument(selected, false);
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  }, [busy, confirmDiscard, loadDocument, showToast]);

  const openFolder = useCallback(async () => {
    if (busy || !workspacesHydrated) return;
    try {
      const selected = await open({
        title: "添加 Markdown 工作区",
        multiple: false,
        directory: true,
      });
      if (typeof selected !== "string") return;
      setBusy("folder");
      const contents = await invoke<FolderContents>("list_markdown_files", { path: selected });
      const existing = workspaces.find(
        (workspace) => normalizePath(workspace.path) === normalizePath(contents.path),
      );
      if (existing) {
        setActiveWorkspacePath(existing.path);
        showToast("这个文件夹已经在工作区列表中", "info");
        return;
      }
      setWorkspaces((current) => [...current, { ...contents }]);
      setActiveWorkspacePath(contents.path);
      showToast(`已添加工作区「${contents.name}」，发现 ${contents.files.length} 个文档`, "success");
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }, [busy, showToast, workspaces, workspacesHydrated]);

  const removeWorkspace = useCallback((workspacePath: string) => {
    const index = workspaces.findIndex((workspace) => workspace.path === workspacePath);
    if (index < 0) return;
    const removed = workspaces[index];
    const remaining = workspaces.filter((workspace) => workspace.path !== workspacePath);
    setWorkspaces(remaining);
    if (activeWorkspacePath === workspacePath) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      setActiveWorkspacePath(next?.path ?? null);
    }
    showToast(`已从列表移除「${removed.name}」，本地文件不受影响`, "info");
  }, [activeWorkspacePath, showToast, workspaces]);

  const newDocument = useCallback(async () => {
    if (busy || !(await confirmDiscard())) return;
    setDocument({
      path: null,
      name: "未命名.md",
      content: "",
      savedContent: "",
      size: null,
      modified: null,
    });
    setViewMode("split");
  }, [busy, confirmDiscard]);

  const saveDocument = useCallback(async (saveAs = false) => {
    if (!document || busy) return;
    setBusy("save");
    try {
      let targetPath = document.path;
      if (saveAs || !targetPath) {
        const selected = await save({
          title: saveAs ? "Markdown 另存为" : "保存 Markdown 文件",
          defaultPath: document.path ?? document.name,
          filters: MARKDOWN_FILTERS,
        });
        if (!selected) return;
        targetPath = selected;
      }

      const contentToSave = document.content;
      const metadata = await invoke<FileMetadata>("write_markdown_file", {
        path: targetPath,
        content: contentToSave,
      });
      setDocument((current) => current ? {
        ...current,
        path: metadata.path,
        name: metadata.name,
        savedContent: contentToSave,
        size: metadata.size,
        modified: metadata.modified,
      } : current);
      showToast(`已保存 ${metadata.name}`, "success");

      const owner = workspaces.find((workspace) => isPathInside(metadata.path, workspace.path));
      if (owner) {
        await refreshWorkspace(owner.path);
        setActiveWorkspacePath(owner.path);
      }
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }, [busy, document, refreshWorkspace, showToast, workspaces]);

  const handleFormat = useCallback((command: MarkdownCommand) => {
    const view = editorViewRef.current;
    if (view) applyMarkdownCommand(view, command);
  }, []);

  const syncScroll = useCallback((
    source: "editor" | "preview",
    from: { scrollTop: number; scrollHeight: number; clientHeight: number },
    to: HTMLElement,
  ) => {
    const now = performance.now();
    const lock = scrollSyncRef.current;
    if (lock && lock.source !== source && now < lock.until) return;

    const maxFrom = from.scrollHeight - from.clientHeight;
    const maxTo = to.scrollHeight - to.clientHeight;
    if (maxFrom <= 0 || maxTo <= 0) return;

    const ratio = Math.min(1, Math.max(0, from.scrollTop / maxFrom));
    scrollSyncRef.current = { source, until: now + 160 };
    to.scrollTop = ratio * maxTo;
  }, []);

  const handleEditorScroll = useCallback((metrics: EditorScrollMetrics) => {
    if (viewMode !== "split") return;
    const preview = previewScrollRef.current;
    if (preview) syncScroll("editor", metrics, preview);
  }, [syncScroll, viewMode]);

  const handlePreviewScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    if (viewMode !== "split") return;
    const editor = editorViewRef.current?.scrollDOM;
    if (editor) syncScroll("preview", event.currentTarget, editor);
  }, [syncScroll, viewMode]);

  const handleEditorReady = useCallback((view: EditorView | null) => {
    editorViewRef.current = view;
    if (!view || viewMode !== "split") return;
    window.requestAnimationFrame(() => {
      if (editorViewRef.current === view && previewScrollRef.current) {
        syncScroll("editor", view.scrollDOM, previewScrollRef.current);
      }
    });
  }, [syncScroll, viewMode]);

  const scrollToPreviewAnchor = useCallback((anchorId: string) => {
    const container = previewScrollRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`#${CSS.escape(anchorId)}`);
    if (!target) return;
    const targetTop =
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      24;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (viewMode !== "split") return;
    let outerFrame = 0;
    let innerFrame = 0;
    outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        const editor = editorViewRef.current?.scrollDOM;
        const preview = previewScrollRef.current;
        if (editor && preview) syncScroll("editor", editor, preview);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      window.cancelAnimationFrame(innerFrame);
    };
  }, [syncScroll, viewMode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShortcutsOpen(false);
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLocaleLowerCase();
      if (key === "n") {
        event.preventDefault();
        void newDocument();
      } else if (key === "o") {
        event.preventDefault();
        void openFile();
      } else if (key === "s") {
        event.preventDefault();
        void saveDocument(event.shiftKey);
      } else if (key === "1" || key === "2" || key === "3" || key === "4") {
        event.preventDefault();
        setViewMode(key === "1" ? "edit" : key === "2" ? "split" : key === "3" ? "preview" : "reading");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [newDocument, openFile, saveDocument]);

  const statistics = useMemo(() => ({
    lines: document?.content ? document.content.split(/\r\n|\r|\n/).length : 0,
    words: countWords(document?.content ?? ""),
    characters: document?.content.length ?? 0,
  }), [document?.content]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className={`brand-block ${sidebarCollapsed ? "compact" : ""}`}>
          <span className="brand-symbol"><PenLine size={19} strokeWidth={2.2} /></span>
          <span className="brand-name">inkdown<span>.</span></span>
          <button
            className="icon-button sidebar-toggle"
            onClick={() => setSidebarCollapsed((value) => !value)}
            title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>

        <div className="topbar">
          <div className="topbar-actions">
            <button className="toolbar-button" onClick={() => void newDocument()} disabled={busy !== null} title="新建文档 (Ctrl+N)">
              <FilePlus2 size={16} /><span>新建</span>
            </button>
            <button className="toolbar-button" onClick={() => void openFile()} disabled={busy !== null} title="打开文件 (Ctrl+O)">
              <FileUp size={16} /><span>打开</span>
            </button>
            <button className="toolbar-button toolbar-folder" onClick={() => void openFolder()} disabled={busy !== null || !workspacesHydrated}>
              <FolderOpen size={16} /><span>打开文件夹</span>
            </button>
          </div>
          <div className="topbar-actions topbar-right">
            <button className="icon-button help-button" onClick={() => setShortcutsOpen(true)} title="键盘快捷键" aria-label="键盘快捷键">
              <Keyboard size={18} />
            </button>
            <span className="toolbar-separator" />
            <button className="icon-button" onClick={() => void saveDocument(true)} disabled={!document || busy !== null} title="另存为 (Ctrl+Shift+S)" aria-label="另存为">
              <SaveAll size={17} />
            </button>
            <button className="save-button" onClick={() => void saveDocument()} disabled={!document || busy !== null || (!isDirty && !!document.path)}>
              {busy === "save" ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}
              <span>{busy === "save" ? "保存中" : "保存"}</span>
              <kbd>Ctrl S</kbd>
            </button>
          </div>
        </div>
      </header>

      <div className="app-body">
        {!sidebarCollapsed && (
          <Sidebar
            workspaces={workspaces}
            activeWorkspacePath={activeWorkspacePath}
            activePath={document?.path ?? null}
            loadingWorkspaces={!workspacesHydrated}
            onSelectWorkspace={setActiveWorkspacePath}
            onOpenFolder={() => void openFolder()}
            onRemoveWorkspace={removeWorkspace}
            onOpenFile={(path) => void loadDocument(path)}
          />
        )}

        <main className="main-area">
          {document ? (
            <>
              <div className="document-header">
                <div className="document-identity">
                  <span className="document-icon"><FileText size={20} /></span>
                  <div>
                    <div className="document-title-row">
                      <h1>{document.name}</h1>
                      <span className={`document-state ${isDirty ? "dirty" : ""}`}>
                        {isDirty ? "未保存" : document.path ? "已保存" : "草稿"}
                      </span>
                    </div>
                    <div className="document-path" title={document.path ?? "尚未保存到磁盘"}>
                      {document.path ?? "新文档"}<ChevronRight size={11} /><span>Markdown</span>
                    </div>
                  </div>
                </div>
                <div className="view-switcher" aria-label="视图模式">
                  <button className={viewMode === "edit" ? "active" : ""} onClick={() => setViewMode("edit")} title="编辑视图 (Ctrl+1)">
                    <Code2 size={15} /><span>编辑</span>
                  </button>
                  <button className={viewMode === "split" ? "active" : ""} onClick={() => setViewMode("split")} title="分屏视图 (Ctrl+2)">
                    <Columns2 size={15} /><span>分屏</span>
                  </button>
                  <button className={viewMode === "preview" ? "active" : ""} onClick={() => setViewMode("preview")} title="预览视图 (Ctrl+3)">
                    <Eye size={15} /><span>预览</span>
                  </button>
                  <button className={viewMode === "reading" ? "active" : ""} onClick={() => setViewMode("reading")} title="阅读模式 (Ctrl+4)">
                    <BookOpen size={15} /><span>阅读</span>
                  </button>
                </div>
              </div>

              <section className={`editor-workspace mode-${viewMode}`}>
                {(viewMode === "edit" || viewMode === "split") && (
                  <div className="workspace-pane editor-pane">
                    <div className="pane-heading">
                      <span><Code2 size={13} /> MARKDOWN</span>
                      <span className="pane-hint">Ctrl F 查找</span>
                    </div>
                    <MarkdownToolbar onCommand={handleFormat} />
                    <div className="editor-container">
                      <EditorPane
                        content={document.content}
                        onChange={(content) => setDocument((current) => current ? { ...current, content } : current)}
                        onScroll={handleEditorScroll}
                        onViewReady={handleEditorReady}
                      />
                    </div>
                  </div>
                )}
                {(viewMode === "split" || viewMode === "preview") && (
                  <div className="workspace-pane preview-pane">
                    <div className="pane-heading">
                      <span><Eye size={13} /> 实时预览</span>
                      <span className="preview-live"><i /> LIVE</span>
                    </div>
                    <div
                      className="preview-scroll"
                      ref={previewScrollRef}
                      onScroll={handlePreviewScroll}
                    >
                      <MarkdownPreview
                        content={document.content}
                        onInternalLinkClick={scrollToPreviewAnchor}
                      />
                    </div>
                  </div>
                )}
                {viewMode === "reading" && (
                  <ReadingView
                    key={document.path ?? "untitled"}
                    content={document.content}
                  />
                )}
              </section>
            </>
          ) : (
            <Welcome
              onNew={() => void newDocument()}
              onOpen={() => void openFile()}
              onOpenFolder={() => void openFolder()}
              onShowShortcuts={() => setShortcutsOpen(true)}
            />
          )}

          <footer className="statusbar">
            <div className="status-left">
              <span className={`save-status ${isDirty ? "dirty" : ""}`}>
                {busy ? <LoaderCircle className="spin" size={12} /> : isDirty ? <Info size={12} /> : <Check size={12} />}
                {busy === "open" ? "正在打开…" : busy === "folder" ? "正在扫描文件夹…" : busy === "save" ? "正在保存…" : isDirty ? "有未保存的修改" : "一切就绪"}
              </span>
              <span className="status-local"><HardDrive size={12} /> 本地文件</span>
            </div>
            <div className="status-right">
              <span>{statistics.lines} 行</span>
              <span>{statistics.words} 字</span>
              <span>{statistics.characters} 字符</span>
              <i />
              <span>UTF-8</span>
              <span>Markdown</span>
            </div>
          </footer>
        </main>
      </div>

      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {toast && (
        <div className={`toast toast-${toast.type}`} role="status">
          {toast.type === "success" ? <CheckCircle2 size={18} /> : toast.type === "error" ? <AlertCircle size={18} /> : <Info size={18} />}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} aria-label="关闭提示"><X size={15} /></button>
        </div>
      )}
    </div>
  );
}
