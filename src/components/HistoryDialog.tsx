import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { Clock3, FileText, LoaderCircle, RotateCcw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { DocumentVersion } from "../types";

interface HistoryDialogProps {
  path: string;
  onRestore: (version: DocumentVersion) => Promise<void>;
  onClose: () => void;
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "medium" }).format(timestamp);
}

export function HistoryDialog({ path, onRestore, onClose }: HistoryDialogProps) {
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DocumentVersion | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try { setVersions(await invoke<DocumentVersion[]>("list_document_versions", { path })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  const remove = async (version: DocumentVersion) => {
    if (!await ask(`确定删除 ${formatTime(version.createdAt)} 的这一版吗？此操作不可恢复。`, { title: "删除历史版本", kind: "warning", okLabel: "删除", cancelLabel: "取消" })) return;
    try {
      await invoke("delete_document_version", { path, id: version.id });
      setVersions((current) => current.filter((item) => item.id !== version.id));
      if (selected?.id === version.id) setSelected(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const restore = async (version: DocumentVersion) => {
    if (!await ask("恢复前会为当前内容保留一个新快照。确定恢复这一版吗？", { title: "恢复历史版本", okLabel: "恢复", cancelLabel: "取消" })) return;
    await onRestore(version);
    onClose();
  };

  return <div className="dialog-backdrop" onMouseDown={onClose}><section className="history-dialog" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
    <header className="history-header"><div><span>DOCUMENT HISTORY</span><h2>历史版本</h2></div><button onClick={onClose} aria-label="关闭历史版本"><X size={19} /></button></header>
    <div className="history-body">
      <div className="history-list">{loading ? <div className="history-loading"><LoaderCircle className="spin" size={20} />正在读取…</div> : versions.length === 0 ? <div className="history-empty"><Clock3 size={28} /><p>还没有历史版本</p><small>手动保存或应用 AI 修改时会自动保留快照。</small></div> : versions.map((version) => <button className={`history-item ${selected?.id === version.id ? "active" : ""}`} key={version.id} onClick={() => setSelected(version)}><FileText size={15} /><span><strong>{version.source}</strong><small>{formatTime(version.createdAt)}</small></span><b>{version.content.length} 字符</b></button>)}</div>
      <div className="history-preview">{selected ? <><div className="history-preview-meta"><div><strong>{selected.name}</strong><span>{formatTime(selected.createdAt)} · {selected.source}</span></div><button className="icon-button danger" onClick={() => void remove(selected)} title="删除这一版"><Trash2 size={15} /></button></div><pre>{selected.content || "（空文档）"}</pre><footer><button className="secondary-button" onClick={() => setSelected(null)}>返回列表</button><button className="primary-button" onClick={() => void restore(selected)}><RotateCcw size={14} />恢复这一版</button></footer></> : <div className="history-empty"><FileText size={28} /><p>选择一版查看内容</p></div>}</div>
    </div>
    {error && <p className="history-error">{error}</p>}
  </section></div>;
}
