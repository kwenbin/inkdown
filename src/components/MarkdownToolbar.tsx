import {
  Bold,
  CheckCheck,
  ChevronDown,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  SquareCode,
  Strikethrough,
  Table2,
} from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { MarkdownCommand } from "../formatting";

interface MarkdownToolbarProps {
  onCommand: (command: MarkdownCommand) => void;
}

function keepEditorFocus(event: MouseEvent) {
  event.preventDefault();
}

export function MarkdownToolbar({ onCommand }: MarkdownToolbarProps) {
  const [headingOpen, setHeadingOpen] = useState(false);
  const headingMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!headingOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!headingMenuRef.current?.contains(event.target as Node)) setHeadingOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHeadingOpen(false);
    };
    window.addEventListener("pointerdown", closeOnOutsideClick);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsideClick);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [headingOpen]);

  const run = (command: MarkdownCommand) => {
    onCommand(command);
    setHeadingOpen(false);
  };

  const button = (command: MarkdownCommand, label: string, icon: ReactNode) => (
    <button
      className="format-button"
      title={label}
      aria-label={label}
      onMouseDown={keepEditorFocus}
      onClick={() => run(command)}
    >
      {icon}
    </button>
  );

  return (
    <div className="format-toolbar" role="toolbar" aria-label="Markdown 格式工具栏">
      <div className="format-group format-heading-group" ref={headingMenuRef}>
        <button
          className={`format-heading-trigger ${headingOpen ? "open" : ""}`}
          title="标题级别"
          aria-haspopup="menu"
          aria-expanded={headingOpen}
          onMouseDown={keepEditorFocus}
          onClick={() => setHeadingOpen((open) => !open)}
        >
          <Heading2 size={16} />
          <span>标题</span>
          <ChevronDown size={13} />
        </button>
        {headingOpen && (
          <div className="format-menu" role="menu">
            <button role="menuitem" onMouseDown={keepEditorFocus} onClick={() => run("paragraph")}>
              <Pilcrow size={16} /><span>正文</span><kbd>清除标题</kbd>
            </button>
            <button role="menuitem" onMouseDown={keepEditorFocus} onClick={() => run("h1")}>
              <Heading1 size={17} /><span>一级标题</span><kbd>#</kbd>
            </button>
            <button role="menuitem" onMouseDown={keepEditorFocus} onClick={() => run("h2")}>
              <Heading2 size={17} /><span>二级标题</span><kbd>##</kbd>
            </button>
            <button role="menuitem" onMouseDown={keepEditorFocus} onClick={() => run("h3")}>
              <Heading3 size={17} /><span>三级标题</span><kbd>###</kbd>
            </button>
          </div>
        )}
      </div>
      <span className="format-divider" />
      {button("bold", "加粗（**文字**）", <Bold size={16} />)}
      {button("italic", "斜体（*文字*）", <Italic size={16} />)}
      {button("strike", "删除线（~~文字~~）", <Strikethrough size={16} />)}
      <span className="format-divider" />
      {button("quote", "引用", <Quote size={16} />)}
      {button("inlineCode", "行内代码", <Code2 size={16} />)}
      {button("codeBlock", "代码块", <SquareCode size={16} />)}
      <span className="format-divider" />
      {button("bulletList", "无序列表", <List size={17} />)}
      {button("orderedList", "有序列表", <ListOrdered size={17} />)}
      {button("taskList", "任务列表（- [ ] 待办）", <ListChecks size={17} />)}
      {button("taskListDone", "已完成任务（- [x]）", <CheckCheck size={17} />)}
      <span className="format-divider" />
      {button("link", "链接", <Link size={16} />)}
      {button("image", "图片", <Image size={16} />)}
      {button("table", "表格", <Table2 size={16} />)}
      {button("hr", "分割线", <Minus size={17} />)}
    </div>
  );
}
