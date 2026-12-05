import { FileText, FolderOpen, Search, ShieldCheck, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { FileEntry, FolderContents } from "../types";

interface SidebarProps {
  folder: FolderContents | null;
  recentFiles: FileEntry[];
  activePath: string | null;
  onOpenFolder: () => void;
  onOpenFile: (path: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

export function Sidebar({ folder, recentFiles, activePath, onOpenFolder, onOpenFile }: SidebarProps) {
  const [query, setQuery] = useState("");
  const sourceFiles = folder ? folder.files : recentFiles;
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
        <button className="workspace-picker" onClick={onOpenFolder} title="选择要浏览的文件夹">
          <span className="workspace-icon"><FolderOpen size={17} /></span>
          <span className="workspace-copy">
            <strong>{folder?.name ?? "选择本地文件夹"}</strong>
            <small>{folder ? folder.path : "浏览其中的 Markdown 文档"}</small>
          </span>
        </button>
      </div>

      <div className="sidebar-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="筛选文件"
          aria-label="筛选文件"
        />
        {query && (
          <button onClick={() => setQuery("")} aria-label="清空筛选">
            <X size={13} />
          </button>
        )}
      </div>

      <div className="file-list-heading">
        <span>{folder ? "Markdown 文件" : "最近打开"}</span>
        <span className="file-count">{sourceFiles.length}</span>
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
            <p>{query ? "没有匹配的文件" : folder ? "这里还没有 Markdown 文件" : "打开的文件会出现在这里"}</p>
            {!query && !folder && <span>打开文件或选择文件夹开始</span>}
          </div>
        )}
        {folder?.truncated && !query && (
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
