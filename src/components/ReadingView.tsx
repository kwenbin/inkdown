import { List } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { extractHeadings } from "../markdown";
import { MarkdownPreview } from "./MarkdownPreview";
import type { Notify } from "../types";

interface ReadingViewProps {
  content: string;
  basePath?: string | null;
  exportBaseName?: string;
  onNotify?: Notify;
}

function findAnchor(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
}

export function ReadingView({ content, basePath, exportBaseName, onNotify }: ReadingViewProps) {
  const headings = useMemo(() => extractHeadings(content), [content]);
  const [activeId, setActiveId] = useState<string | null>(headings[0]?.id ?? null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const jumpToAnchor = useCallback((id: string) => {
    const container = scrollRef.current;
    if (!container) return;
    const target = findAnchor(container, id);
    if (!target) return;
    const targetTop =
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      24;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    setActiveId(id);
  }, []);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const updateActiveHeading = () => {
      if (headings.length === 0) {
        setActiveId(null);
        return;
      }
      const threshold = container.getBoundingClientRect().top + 72;
      let current = headings[0].id;
      for (const heading of headings) {
        const element = findAnchor(container, heading.id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= threshold) {
          current = heading.id;
        } else {
          break;
        }
      }
      setActiveId(current);
    };

    updateActiveHeading();
    container.addEventListener("scroll", updateActiveHeading, { passive: true });
    return () => container.removeEventListener("scroll", updateActiveHeading);
  }, [headings]);

  return (
    <div className="reading-view">
      <aside className="toc-panel" aria-label="文档目录">
        <div className="toc-title">
          <span><List size={15} />目录</span>
          <small>{headings.length}</small>
        </div>
        {headings.length > 0 ? (
          <nav className="toc-list">
            {headings.map((heading) => (
              <button
                key={heading.id}
                className={`toc-item level-${heading.level} ${activeId === heading.id ? "active" : ""}`}
                style={{ paddingLeft: `${12 + (heading.level - 1) * 13}px` }}
                onClick={() => jumpToAnchor(heading.id)}
                title={heading.text}
                aria-current={activeId === heading.id ? "location" : undefined}
              >
                {heading.text}
              </button>
            ))}
          </nav>
        ) : (
          <div className="toc-empty">
            <span>#</span>
            <p>添加标题后，这里会自动生成目录。</p>
          </div>
        )}
        <div className="toc-tip">点击章节即可快速跳转</div>
      </aside>
      <div className="reading-scroll" ref={scrollRef}>
        <MarkdownPreview
          content={content}
          variant="reading"
          basePath={basePath}
          onInternalLinkClick={jumpToAnchor}
          enableBlockActions
          exportBaseName={exportBaseName}
          onNotify={onNotify}
        />
      </div>
    </div>
  );
}
