import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import type { EditorView } from "@codemirror/view";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Eye,
  FileCode2,
  FileDown,
  FilePlus2,
  FileText,
  FileUp,
  FileX,
  FolderOpen,
  HardDrive,
  History,
  Image as ImageIcon,
  Info,
  Keyboard,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plus,
  Save,
  SaveAll,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type UIEvent } from "react";
import { AiPanel } from "./components/AiPanel";
import { EditorPane, type EditorScrollMetrics } from "./components/EditorPane";
import { HistoryDialog } from "./components/HistoryDialog";
import { ImageInsertDialog } from "./components/ImageInsertDialog";
import { MarkdownPreview } from "./components/MarkdownPreview";
import { MarkdownToolbar } from "./components/MarkdownToolbar";
import { ReadingView } from "./components/ReadingView";
import { SettingsDialog } from "./components/SettingsDialog";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { Sidebar } from "./components/Sidebar";
import { TableEditorDialog } from "./components/TableEditorDialog";
import { Welcome } from "./components/Welcome";
import { applyMarkdownCommand, insertImageMarkdown, insertMarkdownBlock, type MarkdownCommand } from "./formatting";
import { normalizeDocumentName } from "./ai/agent";
import type {
  AiEditProposal,
  AppSettings,
  DocumentState,
  DocumentVersion,
  FileMetadata,
  FolderContents,
  MarkdownDocument,
  ToastState,
  ViewMode,
  Workspace,
  WorkspaceState,
} from "./types";

const MARKDOWN_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];
const DEFAULT_SETTINGS: AppSettings = {
  providers: [], activeProviderId: null, confirmAiEdits: true, fontScale: 100, maxVersions: 10,
  aiPanelOpen: false, aiFloating: false, aiFloatingPosition: null, aiFloatingSize: null, webSearchKey: "",
};
const newDocumentId = () => crypto.randomUUID();
function isDocumentDirty(document: DocumentState) {
  return document.content !== document.savedContent || document.name !== document.savedName;
}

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

function siblingPath(filePath: string, name: string): string {
  const index = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return `${filePath.slice(0, index + 1)}${name}`;
}

export default function App() {
  const [documents, setDocuments] = useState<DocumentState[]>([]);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspacePath, setActiveWorkspacePath] = useState<string | null>(null);
  const [workspacesHydrated, setWorkspacesHydrated] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [splitRatio, setSplitRatio] = useState(() => {
    const saved = Number(window.localStorage.getItem("inkdown.splitRatio"));
    return saved >= 0.25 && saved <= 0.75 ? saved : 0.5;
  });
  const [splitDragging, setSplitDragging] = useState(false);
  const [busy, setBusy] = useState<"open" | "save" | "folder" | "pdf" | "html" | "image" | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [tableEditorOpen, setTableEditorOpen] = useState(false);
  const [imageEditorOpen, setImageEditorOpen] = useState(false);
  const [imageInitialAlt, setImageInitialAlt] = useState("");
  const [renameState, setRenameState] = useState<{ id: string; target: "tab" | "header" } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [cursorLine, setCursorLine] = useState(1);
  const [editorReadyTick, setEditorReadyTick] = useState(0);
  const document = useMemo(
    () => documents.find((item) => item.id === activeDocumentId) ?? null,
    [activeDocumentId, documents],
  );
  const documentsRef = useRef<DocumentState[]>([]);
  const renameStateRef = useRef<{ id: string; target: "tab" | "header" } | null>(null);
  const renameValueRef = useRef("");
  const allowCloseRef = useRef(false);
  const editorViewRef = useRef<EditorView | null>(null);
  const editorWorkspaceRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSyncRef = useRef<{ source: "editor" | "preview"; until: number } | null>(null);

  const isDirty = document ? isDocumentDirty(document) : false;

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  const updateDocument = useCallback((id: string, update: (current: DocumentState) => DocumentState) => {
    setDocuments((current) => current.map((item) => item.id === id ? update(item) : item));
  }, []);
  const updateActiveDocument = useCallback((update: (current: DocumentState) => DocumentState) => {
    setDocuments((current) => current.map((item) => item.id === activeDocumentId ? update(item) : item));
  }, [activeDocumentId]);

  const showToast = useCallback((message: string, type: ToastState["type"] = "info") => {
    setToast({ id: Date.now(), message, type });
  }, []);

  const startRename = useCallback((item: DocumentState, target: "tab" | "header") => {
    const state = { id: item.id, target };
    renameStateRef.current = state;
    renameValueRef.current = item.name;
    setRenameState(state);
    setRenameValue(item.name);
  }, []);

  const updateRenameValue = useCallback((value: string) => {
    renameValueRef.current = value;
    setRenameValue(value);
  }, []);

  const finishRename = useCallback((cancel: boolean) => {
    const state = renameStateRef.current;
    if (!state) return;
    renameStateRef.current = null;
    setRenameState(null);
    if (cancel) return;
    const target = documentsRef.current.find((item) => item.id === state.id);
    if (!target) return;
    const result = normalizeDocumentName(renameValueRef.current);
    if ("error" in result) {
      showToast(result.error, "error");
      return;
    }
    if (result.name === target.name) return;
    updateDocument(state.id, (current) => ({ ...current, name: result.name }));
    showToast(target.path ? `文件名已改为“${result.name}”，保存后将重命名磁盘文件` : `文件名已改为“${result.name}”`, "success");
  }, [showToast, updateDocument]);

  const handleRenameKeyDown = useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finishRename(false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finishRename(true);
    }
  }, [finishRename]);

  useEffect(() => {
    let cancelled = false;
    void invoke<AppSettings>("load_app_settings")
      .then((loaded) => { if (!cancelled) setSettings({ ...DEFAULT_SETTINGS, ...loaded }); })
      .catch((error) => { if (!cancelled) showToast(`读取设置失败：${errorMessage(error)}`, "error"); })
      .finally(() => { if (!cancelled) setSettingsHydrated(true); });
    return () => { cancelled = true; };
  }, [showToast]);

  const persistSettings = useCallback(async (next: AppSettings) => {
    await invoke("save_app_settings", { settings: next });
    setSettings(next);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      void invoke("save_app_settings", { settings: next }).catch((error) => showToast(`保存设置失败：${errorMessage(error)}`, "error"));
      return next;
    });
  }, [showToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.type === "error" ? 6000 : 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const closeMenu = (event: MouseEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", closeMenu);
    return () => window.removeEventListener("mousedown", closeMenu);
  }, [exportMenuOpen]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    const title = document ? `${isDirty ? "● " : ""}${document.name} — Inkdown` : "Inkdown — Markdown 编辑器";
    void appWindow.setTitle(title).catch(() => undefined);
  }, [document, isDirty]);

  useEffect(() => {
    if (!document?.path) setHistoryOpen(false);
  }, [document?.path]);

  useEffect(() => {
    setCursorLine(1);
  }, [activeDocumentId]);

  const confirmDiscard = useCallback(async (target: DocumentState | null = document) => {
    if (!target || !isDocumentDirty(target)) return true;
    return ask(`“${target.name}”有尚未保存的修改。\n继续操作将丢失这些修改。`, {
      title: "未保存的更改",
      kind: "warning",
      okLabel: "放弃修改",
      cancelLabel: "继续编辑",
    });
  }, [document]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    const unlisten = appWindow.onCloseRequested(async (event) => {
      if (allowCloseRef.current) return;
      const dirty = documentsRef.current.filter(isDocumentDirty);
      if (dirty.length === 0) {
        allowCloseRef.current = true;
        await appWindow.destroy();
        return;
      }

      event.preventDefault();
      const discard = await ask(dirty.length === 1
        ? `“${dirty[0].name}”有未保存的修改，确定要关闭吗？`
        : `还有 ${dirty.length} 个文档未保存，确定要放弃修改并关闭吗？`, {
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

  const loadDocument = useCallback(async (path: string) => {
    if (busy) return;
    const existing = documentsRef.current.find((item) => item.path && normalizePath(item.path) === normalizePath(path));
    if (existing) {
      setActiveDocumentId(existing.id);
      const owner = workspaces.find((workspace) => existing.path && isPathInside(existing.path, workspace.path));
      if (owner) setActiveWorkspacePath(owner.path);
      return;
    }
    setBusy("open");
    try {
      const loaded = await invoke<MarkdownDocument>("read_markdown_file", { path });
      const opened: DocumentState = {
        id: newDocumentId(),
        path: loaded.path,
        name: loaded.name,
        savedName: loaded.name,
        content: loaded.content,
        savedContent: loaded.content,
        size: loaded.size,
        modified: loaded.modified,
      };
      setDocuments((current) => [...current, opened]);
      setActiveDocumentId(opened.id);
      const owner = workspaces.find((workspace) => isPathInside(loaded.path, workspace.path));
      if (owner) setActiveWorkspacePath(owner.path);
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }, [busy, showToast, workspaces]);

  const openFile = useCallback(async () => {
    if (busy) return;
    try {
      const selected = await open({
        title: "打开 Markdown 文件",
        multiple: false,
        directory: false,
        filters: MARKDOWN_FILTERS,
      });
      if (typeof selected === "string") await loadDocument(selected);
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  }, [busy, loadDocument, showToast]);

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
    if (busy) return;
    const created: DocumentState = {
      id: newDocumentId(),
      path: null,
      name: "未命名.md",
      savedName: "未命名.md",
      content: "",
      savedContent: "",
      size: null,
      modified: null,
    };
    setDocuments((current) => [...current, created]);
    setActiveDocumentId(created.id);
    setViewMode("split");
  }, [busy]);

  const closeDocumentById = useCallback(async (id: string) => {
    if (busy) return;
    const list = documentsRef.current;
    const index = list.findIndex((item) => item.id === id);
    const target = list[index];
    if (!target) return;
    if (!(await confirmDiscard(target))) return;
    const remaining = list.filter((item) => item.id !== id);
    setDocuments(remaining);
    if (activeDocumentId === id) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      setActiveDocumentId(next?.id ?? null);
      setCursorLine(1);
    }
  }, [activeDocumentId, busy, confirmDiscard]);

  const closeDocument = useCallback(async () => {
    if (document) await closeDocumentById(document.id);
  }, [closeDocumentById, document]);

  const selectDocument = useCallback((id: string) => {
    setActiveDocumentId(id);
    const target = documentsRef.current.find((item) => item.id === id);
    const owner = target?.path ? workspaces.find((workspace) => isPathInside(target.path!, workspace.path)) : null;
    if (owner) setActiveWorkspacePath(owner.path);
  }, [workspaces]);

  const saveDocument = useCallback(async (saveAs = false) => {
    if (!document || busy) return;
    setBusy("save");
    try {
      const originalPath = document.path;
      let targetPath = saveAs ? null : document.name !== document.savedName && originalPath
        ? siblingPath(originalPath, document.name)
        : originalPath;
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
      if (originalPath && (document.savedContent !== contentToSave || document.savedName !== document.name)) {
        await invoke("save_document_version", {
          path: originalPath, name: document.savedName, content: document.savedContent,
          source: "手动保存前", maxVersions: settings.maxVersions,
        }).catch(() => undefined);
      }
      const isRenameSave = Boolean(originalPath && !saveAs && document.name !== document.savedName);
      const metadata = await invoke<FileMetadata>("write_markdown_file", {
        path: targetPath,
        content: contentToSave,
        createNew: isRenameSave,
      });
      let removalWarning = "";
      const sameFolder = originalPath && normalizePath(siblingPath(originalPath, metadata.name)) === normalizePath(metadata.path);
      if (originalPath && normalizePath(originalPath) !== normalizePath(metadata.path) && sameFolder) {
        try {
          await invoke("remove_replaced_markdown_file", { oldPath: originalPath, newPath: metadata.path });
          await invoke("move_document_history", { oldPath: originalPath, newPath: metadata.path });
          await invoke("move_ai_chat", { oldPath: originalPath, newPath: metadata.path });
        } catch (removeError) {
          removalWarning = `；重命名收尾失败：${errorMessage(removeError)}`;
        }
      }
      updateDocument(document.id, (current) => ({
        ...current,
        path: metadata.path,
        name: metadata.name,
        savedName: metadata.name,
        savedContent: contentToSave,
        size: metadata.size,
        modified: metadata.modified,
      }));
      if (removalWarning) showToast(`已保存 ${metadata.name}${removalWarning}`, "error");
      else showToast(`已保存 ${metadata.name}`, "success");

      const owner = workspaces.find((workspace) => isPathInside(metadata.path, workspace.path));
      if (owner) await refreshWorkspace(owner.path);
      if (originalPath && sameFolder) {
        const oldOwner = workspaces.find((workspace) => isPathInside(originalPath, workspace.path));
        if (oldOwner && oldOwner.path !== owner?.path) await refreshWorkspace(oldOwner.path);
      }
      if (owner) setActiveWorkspacePath(owner.path);
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  }, [busy, document, refreshWorkspace, settings.maxVersions, showToast, updateDocument, workspaces]);

  const saveDocumentAsPdf = useCallback(async () => {
    if (!document || busy) return;
    const baseName = document.name.replace(/\.(md|markdown)$/i, "") || "未命名";
    let targetPath: string;
    try {
      const selected = await save({
        title: "导出为 PDF",
        defaultPath: `${baseName}.pdf`,
        filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
      });
      if (typeof selected !== "string" || !selected) return;
      targetPath = /\.pdf$/i.test(selected) ? selected : `${selected}.pdf`;
    } catch (error) {
      showToast(errorMessage(error), "error");
      return;
    }

    setBusy("pdf");
    let cleanupPrintDocument: (() => void) | null = null;
    try {
      const { mountPrintDocument } = await import("./pdfPrint");
      cleanupPrintDocument = await mountPrintDocument(document.content, document.path);
      const metadata = await invoke<FileMetadata>("export_webview_pdf", {
        path: targetPath,
      });
      cleanupPrintDocument();
      cleanupPrintDocument = null;
      showToast(`已导出文本与矢量 PDF：${metadata.name}`, "success");
    } catch (error) {
      showToast(`导出 PDF 失败：${errorMessage(error)}`, "error");
    } finally {
      cleanupPrintDocument?.();
      setBusy(null);
    }
  }, [busy, document, showToast]);

  const exportDocumentHtml = useCallback(async () => {
    if (!document || busy) return;
    const baseName = document.name.replace(/\.(md|markdown)$/i, "") || "未命名";
    let targetPath: string;
    try {
      const selected = await save({
        title: "导出为独立 HTML",
        defaultPath: `${baseName}.html`,
        filters: [{ name: "HTML 网页", extensions: ["html", "htm"] }],
      });
      if (typeof selected !== "string" || !selected) return;
      targetPath = /\.(html?)$/i.test(selected) ? selected : `${selected}.html`;
    } catch (error) {
      showToast(errorMessage(error), "error");
      return;
    }
    setBusy("html");
    try {
      const { generateStandaloneHtml } = await import("./exportDocument");
      const html = await generateStandaloneHtml(document.name, document.content, document.path);
      const metadata = await invoke<FileMetadata>("write_export_html", { path: targetPath, content: html });
      showToast(`已导出独立 HTML（图片已内嵌）：${metadata.name}`, "success");
    } catch (error) {
      showToast(`导出 HTML 失败：${errorMessage(error)}`, "error");
    } finally {
      setBusy(null);
    }
  }, [busy, document, showToast]);

  const exportDocumentImage = useCallback(async () => {
    if (!document || busy) return;
    const baseName = document.name.replace(/\.(md|markdown)$/i, "") || "未命名";
    let targetPath: string;
    try {
      const selected = await save({
        title: "导出为长图 PNG",
        defaultPath: `${baseName}.png`,
        filters: [{ name: "PNG 图片", extensions: ["png"] }],
      });
      if (typeof selected !== "string" || !selected) return;
      targetPath = /\.png$/i.test(selected) ? selected : `${selected}.png`;
    } catch (error) {
      showToast(errorMessage(error), "error");
      return;
    }
    setBusy("image");
    try {
      const { generateLongImage } = await import("./exportDocument");
      const image = await generateLongImage(document.content, document.path);
      const pngBase64 = image.dataUrl.replace(/^data:image\/png;base64,/, "");
      const metadata = await invoke<FileMetadata>("write_export_png", { path: targetPath, pngBase64 });
      showToast(`已导出长图 PNG：${metadata.name}`, "success");
    } catch (error) {
      showToast(`导出长图失败：${errorMessage(error)}`, "error");
    } finally {
      setBusy(null);
    }
  }, [busy, document, showToast]);

  const handleFormat = useCallback((command: MarkdownCommand) => {
    if (command === "table") {
      if (editorViewRef.current) setTableEditorOpen(true);
      return;
    }
    if (command === "image") {
      const view = editorViewRef.current;
      if (!view) return;
      const selection = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
      setImageInitialAlt(/[\r\n]/.test(selection) ? "" : selection);
      setImageEditorOpen(true);
      return;
    }
    const view = editorViewRef.current;
    if (view) applyMarkdownCommand(view, command);
  }, []);

  const closeImageEditor = useCallback(() => {
    setImageEditorOpen(false);
    window.requestAnimationFrame(() => editorViewRef.current?.focus());
  }, []);

  const confirmImageInsert = useCallback((alt: string, source: string, width: number | null) => {
    const view = editorViewRef.current;
    if (view) insertImageMarkdown(view, alt, source, width);
    setImageEditorOpen(false);
  }, []);

  const closeTableEditor = useCallback(() => {
    setTableEditorOpen(false);
    window.requestAnimationFrame(() => editorViewRef.current?.focus());
  }, []);

  const confirmTableEditor = useCallback((markdown: string) => {
    const view = editorViewRef.current;
    if (view) insertMarkdownBlock(view, markdown);
    setTableEditorOpen(false);
  }, []);

  const startSplitDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const container = editorWorkspaceRef.current;
    if (!container) return;
    event.preventDefault();
    const rect = container.getBoundingClientRect();
    let latest = splitRatio;
    setSplitDragging(true);
    window.document.body.classList.add("resizing-split");
    const move = (moveEvent: PointerEvent) => {
      const next = Math.min(0.75, Math.max(0.25, (moveEvent.clientX - rect.left) / rect.width));
      latest = Math.round(next * 1000) / 1000;
      setSplitRatio(latest);
    };
    const up = () => {
      setSplitDragging(false);
      window.document.body.classList.remove("resizing-split");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.localStorage.setItem("inkdown.splitRatio", String(latest));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, [splitRatio]);

  const applyAiProposal = useCallback(async (documentId: string, proposal: AiEditProposal) => {
    const target = documentsRef.current.find((item) => item.id === documentId);
    if (!target || target.content !== proposal.baseContent || target.name !== proposal.baseName) {
      showToast("文档在 AI 生成建议后已发生变化，请重新生成修改建议", "error");
      return false;
    }
    try {
      if (target.path) {
        await invoke("save_document_version", {
          path: target.path, name: target.name, content: target.content,
          source: "AI 修改前", maxVersions: settings.maxVersions,
        });
      }
      updateDocument(documentId, (latest) => latest.content === proposal.baseContent && latest.name === proposal.baseName
        ? { ...latest, content: proposal.content, name: proposal.name }
        : latest);
      setActiveDocumentId(documentId);
      setViewMode((mode) => mode === "split" || mode === "edit" ? mode : "split");
      const renamed = proposal.baseName !== proposal.name;
      showToast(renamed ? "AI 修改与文件名建议已应用，保存后将重命名文件" : "AI 修改已应用到编辑器，保存后写入磁盘", "success");
      return true;
    } catch (error) {
      showToast(`应用 AI 修改失败：${errorMessage(error)}`, "error");
      return false;
    }
  }, [settings.maxVersions, showToast, updateDocument]);

  const restoreVersion = useCallback(async (version: DocumentVersion) => {
    const current = documentsRef.current.find((item) => item.id === activeDocumentId);
    if (!current) return;
    try {
      if (current.path) {
        await invoke("save_document_version", {
          path: current.path, name: current.name, content: current.content,
          source: "恢复版本前", maxVersions: settings.maxVersions,
        });
      }
      updateDocument(current.id, (latest) => ({ ...latest, content: version.content }));
      setViewMode("split");
      showToast("历史版本已恢复到编辑器，保存后写入磁盘", "success");
    } catch (error) {
      showToast(`恢复历史版本失败：${errorMessage(error)}`, "error");
      throw error;
    }
  }, [activeDocumentId, settings.maxVersions, showToast, updateDocument]);

  const insertAiAnswer = useCallback((documentId: string, content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const target = documentsRef.current.find((item) => item.id === documentId);
    if (!target) return;
    if (documentId === activeDocumentId && (viewMode === "edit" || viewMode === "split")) {
      const view = editorViewRef.current;
      if (view) {
        insertMarkdownBlock(view, trimmed);
        showToast("AI 回答已加入当前光标位置", "success");
        return;
      }
    }
    updateDocument(documentId, (current) => ({
      ...current,
      content: `${current.content}${current.content.trim() ? "\n\n" : ""}${trimmed}\n`,
    }));
    setActiveDocumentId(documentId);
    setViewMode("split");
    showToast("AI 回答已加入文档末尾", "success");
  }, [activeDocumentId, showToast, updateDocument, viewMode]);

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

  const alignPreviewToCursor = useCallback((line: number) => {
    if (viewMode !== "split") return;
    const container = previewScrollRef.current;
    const view = editorViewRef.current;
    if (!container || !view) return;

    const candidates = Array.from(container.querySelectorAll<HTMLElement>("[data-source-line]"))
      .map((element) => {
        const start = Number(element.dataset.sourceLine);
        const end = Number(element.dataset.sourceEndLine ?? start);
        return {
          element,
          start,
          end: Number.isFinite(end) ? end : start,
          height: element.getBoundingClientRect().height,
        };
      })
      .filter((candidate) => Number.isFinite(candidate.start) && candidate.height > 0);
    if (candidates.length === 0) return;

    const covering = candidates
      .filter((candidate) => candidate.start <= line && candidate.end >= line)
      .sort((left, right) => right.start - left.start || left.height - right.height);
    let target = covering[0];

    if (!target) {
      const preceding = candidates
        .filter((candidate) => candidate.start <= line)
        .sort((left, right) => right.end - left.end || right.start - left.start);
      target = preceding[0] ?? candidates.reduce((first, candidate) =>
        candidate.start < first.start ? candidate : first,
      );
    }

    const fraction = Math.min(1, Math.max(0, (line - target.start) / (target.end - target.start + 1)));
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.element.getBoundingClientRect();
    const targetOffset =
      targetRect.top - containerRect.top + container.scrollTop + fraction * targetRect.height;
    const cursor = view.coordsAtPos(view.state.selection.main.head);
    if (!cursor) return;

    const desiredScrollTop = targetOffset - (cursor.top - containerRect.top);
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const nextScrollTop = Math.min(maxScrollTop, Math.max(0, desiredScrollTop));
    scrollSyncRef.current = { source: "editor", until: performance.now() + 200 };
    container.scrollTop = nextScrollTop;
  }, [viewMode]);

  const handleEditorReady = useCallback((view: EditorView | null) => {
    editorViewRef.current = view;
    if (view) setEditorReadyTick((tick) => tick + 1);
  }, []);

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
    if (viewMode !== "split" || !document) return;
    let outerFrame = 0;
    let innerFrame = 0;
    outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        alignPreviewToCursor(cursorLine);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      window.cancelAnimationFrame(innerFrame);
    };
  }, [alignPreviewToCursor, cursorLine, document?.content, editorReadyTick, viewMode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShortcutsOpen(false); setSettingsOpen(false); setHistoryOpen(false); setExportMenuOpen(false);
      }
      if (tableEditorOpen || imageEditorOpen) return;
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
      } else if (key === "w") {
        event.preventDefault();
        void closeDocument();
      } else if (key === "1" || key === "2" || key === "3" || key === "4") {
        event.preventDefault();
        setViewMode(key === "1" ? "edit" : key === "2" ? "split" : key === "3" ? "preview" : "reading");
      } else if (key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (key === "/") {
        event.preventDefault();
        updateSettings({ aiPanelOpen: !settings.aiPanelOpen });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeDocument, imageEditorOpen, newDocument, openFile, saveDocument, settings.aiPanelOpen, tableEditorOpen, updateSettings]);

  const statistics = useMemo(() => ({
    lines: document?.content ? document.content.split(/\r\n|\r|\n/).length : 0,
    words: countWords(document?.content ?? ""),
    characters: document?.content.length ?? 0,
  }), [document?.content]);

  return (
    <div
      className={`app-shell ${settings.aiPanelOpen && !settings.aiFloating ? "with-ai" : ""}`}
      style={{ "--user-font-scale": String(settings.fontScale / 100) } as CSSProperties}
    >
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
            <button className="toolbar-button toolbar-close-document" onClick={() => void closeDocument()} disabled={!document || busy !== null} title="关闭当前文件 (Ctrl+W)，有未保存修改时会提醒">
              <FileX size={16} /><span>关闭当前文件</span>
            </button>
          </div>
          <div className="topbar-actions topbar-right">
            <div className="export-menu" ref={exportMenuRef}>
              <button className="toolbar-button export-button" onClick={() => setExportMenuOpen((value) => !value)} disabled={!document || busy !== null} title="导出当前预览为 PDF、HTML 或长图" aria-haspopup="menu" aria-expanded={exportMenuOpen}>
                {busy === "pdf" || busy === "html" || busy === "image" ? <LoaderCircle className="spin" size={16} /> : <FileDown size={16} />}
                <span>{busy === "pdf" ? "导出 PDF…" : busy === "html" ? "导出 HTML…" : busy === "image" ? "生成长图…" : "导出"}</span>
                <ChevronDown className="export-chevron" size={13} />
              </button>
              {exportMenuOpen && document && (
                <div className="export-dropdown" role="menu" aria-label="导出格式">
                  <button role="menuitem" onClick={() => { setExportMenuOpen(false); void saveDocumentAsPdf(); }}>
                    <span className="export-option-icon"><FileText size={16} /></span>
                    <span><strong>PDF 文档</strong><small>可选文本与矢量，适合打印</small></span>
                  </button>
                  <button role="menuitem" onClick={() => { setExportMenuOpen(false); void exportDocumentHtml(); }}>
                    <span className="export-option-icon html"><FileCode2 size={16} /></span>
                    <span><strong>HTML 网页</strong><small>单文件离线打开，图片内嵌</small></span>
                  </button>
                  <button role="menuitem" onClick={() => { setExportMenuOpen(false); void exportDocumentImage(); }}>
                    <span className="export-option-icon image"><ImageIcon size={16} /></span>
                    <span><strong>图片（长图 PNG）</strong><small>整篇预览合成为一张长图</small></span>
                  </button>
                </div>
              )}
            </div>
            {!document && (
              <button className={`toolbar-button ai-toggle ${settings.aiPanelOpen ? "active" : ""}`} onClick={() => updateSettings({ aiPanelOpen: !settings.aiPanelOpen })} title="打开或关闭 AI 协作面板 (Ctrl + /)" aria-pressed={settings.aiPanelOpen}>
                <Sparkles size={16} /><span>AI 助手</span>
              </button>
            )}
            <span className="toolbar-separator" />
            <button className="icon-button settings-button" onClick={() => setSettingsOpen(true)} disabled={!settingsHydrated} title="设置 (Ctrl + ,)" aria-label="设置">
              <Settings2 size={18} />
            </button>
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
              <nav className="document-tabs" aria-label="已打开文档">
                <div className="document-tabs-scroll">
                  {documents.map((item) => {
                    const dirty = isDocumentDirty(item);
                    const active = item.id === document.id;
                    return (
                      <div className={`document-tab ${active ? "active" : ""}`} key={item.id}>
                        {renameState?.id === item.id && renameState.target === "tab" ? (
                          <input
                            className="document-tab-rename"
                            value={renameValue}
                            onChange={(event) => updateRenameValue(event.target.value)}
                            onFocus={(event) => event.target.select()}
                            onBlur={() => finishRename(false)}
                            onKeyDown={handleRenameKeyDown}
                            onClick={(event) => event.stopPropagation()}
                            onDoubleClick={(event) => event.stopPropagation()}
                            aria-label="重命名文档"
                            autoFocus
                            spellCheck={false}
                          />
                        ) : (
                          <button
                            className="document-tab-select"
                            onClick={() => selectDocument(item.id)}
                            onDoubleClick={(event) => { event.preventDefault(); startRename(item, "tab"); }}
                            title={`${item.path ?? "尚未保存的新文档"} · 双击重命名`}
                          >
                            <FileText size={13} />
                            <span>{item.name}</span>
                            {dirty && <i aria-label="未保存" />}
                          </button>
                        )}
                        <button className="document-tab-close" onClick={() => void closeDocumentById(item.id)} title={dirty ? "关闭（有未保存修改）" : "关闭"} aria-label={`关闭 ${item.name}`}><X size={12} /></button>
                      </div>
                    );
                  })}
                </div>
                <button className="document-tab-add" onClick={() => void newDocument()} disabled={busy !== null} title="新建文档 (Ctrl+N)"><Plus size={15} /></button>
              </nav>
              <div className="document-header">
                <div className="document-identity">
                  <span className="document-icon"><FileText size={20} /></span>
                  <div>
                    <div className="document-title-row">
                      {renameState?.id === document.id && renameState.target === "header" ? (
                        <input
                          className="document-title-input"
                          value={renameValue}
                          onChange={(event) => updateRenameValue(event.target.value)}
                          onFocus={(event) => event.target.select()}
                          onBlur={() => finishRename(false)}
                          onKeyDown={handleRenameKeyDown}
                          aria-label="重命名文档"
                          autoFocus
                          spellCheck={false}
                        />
                      ) : (
                        <h1 onDoubleClick={() => startRename(document, "header")} title="双击重命名">{document.name}</h1>
                      )}
                      <span className={`document-state ${isDirty ? "dirty" : ""}`}>
                        {isDirty ? "未保存" : document.path ? "已保存" : "草稿"}
                      </span>
                    </div>
                    <div className="document-path" title={document.path ?? "尚未保存到磁盘"}>
                      {document.path ?? "新文档"}<ChevronRight size={11} /><span>Markdown</span>
                    </div>
                  </div>
                </div>
                <div className="document-header-actions">
                  <button className="history-button" onClick={() => setHistoryOpen(true)} disabled={!document.path} title={document.path ? "查看历史版本、恢复或删除快照" : "保存到本地文件后可查看历史版本"}>
                    <History size={15} /><span>历史版本</span>
                  </button>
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
                    <button className={`ai-toggle view-ai-toggle ${settings.aiPanelOpen ? "active" : ""}`} onClick={() => updateSettings({ aiPanelOpen: !settings.aiPanelOpen })} title="打开或关闭 AI 协作面板 (Ctrl + /)" aria-pressed={settings.aiPanelOpen}>
                      <Sparkles size={15} /><span>AI 助手</span>
                    </button>
                  </div>
                </div>
              </div>

              <section
                ref={editorWorkspaceRef}
                className={`editor-workspace mode-${viewMode} ${splitDragging ? "split-dragging" : ""}`}
                style={{ "--editor-split": `${splitRatio * 100}%` } as CSSProperties}
              >
                {(viewMode === "edit" || viewMode === "split") && (
                  <div className="workspace-pane editor-pane">
                    <div className="pane-heading">
                      <span><Code2 size={13} /> MARKDOWN</span>
                      <span className="pane-hint">Ctrl F 查找</span>
                    </div>
                    <MarkdownToolbar onCommand={handleFormat} />
                    <div className="editor-container">
                      <EditorPane
                        key={document.id}
                        content={document.content}
                        onChange={(content) => updateActiveDocument((current) => ({ ...current, content }))}
                        onScroll={handleEditorScroll}
                        onViewReady={handleEditorReady}
                        onCursorLine={setCursorLine}
                      />
                    </div>
                  </div>
                )}
                {viewMode === "split" && (
                  <div
                    className="workspace-splitter"
                    onPointerDown={startSplitDrag}
                    onDoubleClick={() => { setSplitRatio(0.5); window.localStorage.setItem("inkdown.splitRatio", "0.5"); }}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="拖动调整编辑区与预览区宽度"
                    aria-valuemin={25}
                    aria-valuemax={75}
                    aria-valuenow={Math.round(splitRatio * 100)}
                    title="左右拖动调整宽度，双击恢复等宽"
                  ><i /></div>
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
                        basePath={document.path}
                        onInternalLinkClick={scrollToPreviewAnchor}
                        enableBlockActions
                        exportBaseName={document.name.replace(/\.(md|markdown)$/i, "")}
                        onNotify={showToast}
                      />
                    </div>
                  </div>
                )}
                {viewMode === "reading" && (
                  <ReadingView
                    key={document.id}
                    content={document.content}
                    basePath={document.path}
                    exportBaseName={document.name.replace(/\.(md|markdown)$/i, "")}
                    onNotify={showToast}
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
                {busy === "open" ? "正在打开…" : busy === "folder" ? "正在扫描文件夹…" : busy === "save" ? "正在保存…" : busy === "pdf" ? "正在生成 PDF…" : busy === "html" ? "正在生成 HTML…" : busy === "image" ? "正在生成长图…" : isDirty ? "有未保存的修改" : "一切就绪"}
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
        <AiPanel
          visible={settings.aiPanelOpen}
          document={document}
          workspaces={workspaces}
          settings={settings}
          onOpenSettings={() => setSettingsOpen(true)}
          onMinimize={() => updateSettings({ aiPanelOpen: false })}
          onToggleFloating={() => updateSettings({ aiFloating: !settings.aiFloating })}
          onFloatingPosition={(position) => updateSettings({ aiFloatingPosition: position })}
          onFloatingResize={(size) => updateSettings({ aiFloatingSize: size })}
          onApplyProposal={applyAiProposal}
          onInsertAnswer={insertAiAnswer}
          onNotify={showToast}
        />
      </div>

      {settingsOpen && <SettingsDialog settings={settings} onSave={persistSettings} onClose={() => setSettingsOpen(false)} />}
      {historyOpen && document?.path && <HistoryDialog path={document.path} onRestore={restoreVersion} onClose={() => setHistoryOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {tableEditorOpen && (
        <TableEditorDialog onConfirm={confirmTableEditor} onClose={closeTableEditor} />
      )}
      {imageEditorOpen && (
        <ImageInsertDialog
          initialAlt={imageInitialAlt}
          documentPath={document?.path ?? null}
          onConfirm={confirmImageInsert}
          onClose={closeImageEditor}
        />
      )}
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
