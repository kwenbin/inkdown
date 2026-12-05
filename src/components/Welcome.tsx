import { FilePlus2, FileUp, FolderOpen, Keyboard, PenLine } from "lucide-react";

interface WelcomeProps {
  onNew: () => void;
  onOpen: () => void;
  onOpenFolder: () => void;
  onShowShortcuts: () => void;
}

export function Welcome({ onNew, onOpen, onOpenFolder, onShowShortcuts }: WelcomeProps) {
  return (
    <section className="welcome">
      <div className="welcome-decoration" aria-hidden="true">#</div>
      <div className="welcome-content">
        <div className="welcome-eyebrow"><PenLine size={15} /> 一处安静的写作空间</div>
        <h1>专注文字，<br /><span>其余交给 Inkdown。</span></h1>
        <p className="welcome-description">轻量、纯粹的本地 Markdown 编辑器。<br />左侧管理文档，右侧让想法即刻成形。</p>
        <div className="welcome-actions">
          <button className="welcome-primary" onClick={onOpen}>
            <FileUp size={18} /> 打开 Markdown 文件
          </button>
          <button className="welcome-secondary" onClick={onNew}>
            <FilePlus2 size={18} /> 新建文档
          </button>
        </div>
        <button className="welcome-folder" onClick={onOpenFolder}>
          <FolderOpen size={15} /> 或选择一个本地文件夹
        </button>
        <button className="welcome-shortcuts" onClick={onShowShortcuts}>
          <Keyboard size={14} /> 查看键盘快捷键
        </button>
      </div>
      <div className="welcome-note" aria-hidden="true">
        <span className="note-label">MARKDOWN, WITHOUT DISTRACTIONS.</span>
        <div className="note-card note-card-back" />
        <div className="note-card note-card-front">
          <span className="note-hash">#</span>
          <div className="note-line note-line-long" />
          <div className="note-line" />
          <div className="note-line note-line-short" />
          <blockquote>“写作是把混沌的想法，<br />变成清晰的表达。”</blockquote>
          <div className="note-code"><i /> const idea = <b>"write"</b>;</div>
        </div>
      </div>
    </section>
  );
}
