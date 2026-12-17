import { FileText, Folder, FolderOpen, FolderPlus, Search, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Workspace } from "../types";

interface SidebarProps {
  workspaces: Workspace[];
  activeWorkspacePath: string | null;
  activePath: string | null;
  loadingWorkspaces?: boolean;
  onSelectWorkspace: (path: string) => void;
  onOpenFolder: () => void;
  onRemoveWorkspace: (path: string) => void;
  onOpenFile: (path: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

export function Sidebar({
  workspaces,
  activeWorkspacePath,
  activePath,
  loadingWorkspaces = false,
  onSelectWorkspace,
  onOpenFolder,
  onRemoveWorkspace,
  onOpenFile,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const activeWorkspace = workspaces.find((workspace) => workspace.path === activeWorkspacePath) ?? null;
  const sourceFiles = activeWorkspace?.files ?? [];

  useEffect(() => {
    setQuery("");
  }, [activeWorkspacePath]);

  const files = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    if (!keyword) return sourceFiles;
    return sourceFiles.filter((file) =>
      `${file.name} ${file.parent} ${file.path}`.toLocaleLowerCase().includes(keyword),
    );
  }, [query, sourceFiles]);

  return (
    <aside className="sidebar">
      <div className="sidebar-workspace">
        <div className="sidebar-section-label">当前工作区</div>
        <div className="workspace-list" role="list">
          {workspaces.map((workspace) => {
            const active = workspace.path === activeWorkspacePath;
            return (
              <div
                className={`workspace-row ${active ? "active" : ""}`}
                key={workspace.path}
                role="listitem"
              >
                <button
                  className="workspace-select"
                  onClick={() => onSelectWorkspace(workspace.path)}
                  title={workspace.path}
                  aria-pressed={active}
                >
                  <span className="workspace-icon">
                    {active ? <FolderOpen size={16} /> : <Folder size={16} />}
                  </span>
                  <span className="workspace-copy">
                    <strong>{workspace.name}</strong>
                    <small>{workspace.files.length} 个文档</small>
                  </span>
                </button>
                <button
                  className="workspace-remove"
                  onClick={() => onRemoveWorkspace(workspace.path)}
                  title={`移除工作区「${workspace.name}」`}
                  aria-label={`移除工作区 ${workspace.name}`}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {workspaces.length === 0 && (
            <p className="workspace-empty">
              {loadingWorkspaces ? "正在恢复上次的工作区…" : "还没有工作区，先打开一个本地文件夹。"}
            </p>
          )}
        </div>
        <button className="workspace-add" onClick={onOpenFolder} disabled={loadingWorkspaces}>
          <FolderPlus size={15} />
          <span>打开新文件夹</span>
        </button>
      </div>

      <div className="sidebar-divider" />

      <div className="file-panel-heading">
        <div>
          <span className="file-panel-eyebrow">MARKDOWN 文件</span>
          <strong>{activeWorkspace?.name ?? "未选择工作区"}</strong>
        </div>
        <span className="file-count">{sourceFiles.length}</span>
      </div>

      <div className="sidebar-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="筛选当前工作区"
          aria-label="筛选当前工作区文件"
          disabled={!activeWorkspace}
        />
        {query && (
          <button onClick={() => setQuery("")} aria-label="清空筛选">
            <X size={13} />
          </button>
        )}
      </div>

      <div className="file-list" role="list">
        {files.map((file) => (
          <button
            key={file.path}
            className={`file-item ${activePath === file.path ? "active" : ""}`}
            onClick={() => onOpenFile(file.path)}
            title={file.path}
            role="listitem"
          >
            <FileText className="file-item-icon" size={17} />
            <span className="file-item-copy">
              <span className="file-item-name">
                {file.name}
                {activePath === file.path && <i />}
              </span>
              <small>{file.parent || formatFileSize(file.size)}</small>
            </span>
          </button>
        ))}

        {files.length === 0 && (
          <div className="file-list-empty">
            <FileText size={25} strokeWidth={1.4} />
            <p>
              {!activeWorkspace
                ? "从上方选择一个工作区"
                : query
                  ? "没有匹配的文件"
                  : "这个工作区还没有 Markdown 文件"}
            </p>
            {!query && (
              <span>
                {activeWorkspace
                  ? "在文件夹中添加 .md 文件后重新选择它"
                  : "点击「打开新文件夹」添加本地文件夹"}
              </span>
            )}
          </div>
        )}
        {activeWorkspace?.truncated && !query && (
          <p className="file-list-limit">仅显示前 500 个文件</p>
        )}
      </div>

      <div className="sidebar-footer">
        <ShieldCheck size={15} />
        <span><strong>只保存在本地</strong><small>你的文字不会上传到云端</small></span>
      </div>
    </aside>
  );
}
