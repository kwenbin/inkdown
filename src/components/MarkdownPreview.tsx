import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import "highlight.js/styles/github.css";
import { markdownSanitizeSchema, rehypeHeadingIds } from "../markdown";

interface MarkdownPreviewProps {
  content: string;
  variant?: "preview" | "reading";
  onInternalLinkClick?: (anchorId: string) => void;
}

export const MarkdownPreview = memo(function MarkdownPreview({
  content,
  variant = "preview",
  onInternalLinkClick,
}: MarkdownPreviewProps) {
  if (!content.trim()) {
    return (
      <div className="preview-empty">
        <span className="preview-empty-mark">¶</span>
        <p>{variant === "reading" ? "这篇文档还没有内容" : "预览会在这里出现"}</p>
        <span>{variant === "reading" ? "返回编辑模式，开始记录你的想法。" : "在左侧输入 Markdown，开始你的创作。"}</span>
      </div>
    );
  }

  return (
    <article className={`markdown-body ${variant === "reading" ? "reading-body" : ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, markdownSanitizeSchema],
          rehypeHeadingIds,
          rehypeHighlight,
        ]}
        components={{
          a: ({ href, children, ...props }) => {
            if (!href) {
              return <a {...props}>{children}</a>;
            }
            if (href.startsWith("#")) {
              return (
                <a
                  {...props}
                  href={href}
                  onClick={(event) => {
                    event.preventDefault();
                    let anchorId = href.slice(1);
                    try {
                      anchorId = decodeURIComponent(anchorId);
                    } catch {
                      // Keep the original anchor text when it is not valid percent encoding.
                    }
                    onInternalLinkClick?.(anchorId);
                  }}
                >
                  {children}
                </a>
              );
            }
            return (
              <a {...props} href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </article>
  );
});
