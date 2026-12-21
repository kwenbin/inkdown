import { X } from "lucide-react";

interface ShortcutsDialogProps {
  onClose: () => void;
}

const shortcuts = [
  ["新建文档", "Ctrl + N"],
  ["打开文件", "Ctrl + O"],
  ["保存", "Ctrl + S"],
  ["另存为", "Ctrl + Shift + S"],
  ["关闭当前文件", "Ctrl + W"],
  ["查找与替换", "Ctrl + F"],
  ["编辑视图", "Ctrl + 1"],
  ["分屏视图", "Ctrl + 2"],
  ["预览视图", "Ctrl + 3"],
  ["阅读模式", "Ctrl + 4"],
  ["显示 / 隐藏 AI 助手", "Ctrl + /"],
  ["打开设置", "Ctrl + ,"],
];

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <section className="shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span>WORK FASTER</span><h2 id="shortcuts-title">键盘快捷键</h2></div>
          <button onClick={onClose} aria-label="关闭快捷键窗口"><X size={19} /></button>
        </header>
        <div className="shortcuts-list">
          {shortcuts.map(([label, keys]) => (
            <div className="shortcut-row" key={label}>
              <span>{label}</span><kbd>{keys}</kbd>
            </div>
          ))}
        </div>
        <p>提示：在编辑器中按 Esc 可关闭查找面板。</p>
      </section>
    </div>
  );
}
