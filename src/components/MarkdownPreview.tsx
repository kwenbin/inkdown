import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import "highlight.js/styles/github.css";
import { markdownSanitizeSchema, rehypeHeadingIds } from "../markdown";

interface MarkdownPreviewProps {
  content: string;
  variant?: "preview" | "reading";
  onInternalLinkClick?: (anchorId: string) => void;
}

interface PositionedNode {
  position?: {
    start: { line: number };
    end: { line: number };
  };
}

function sourceLineAttributes(node: PositionedNode | undefined) {
  const startLine = node?.position?.start.line;
  if (startLine === undefined) return {};
  return {
    "data-source-line": startLine,
    "data-source-end-line": node?.position?.end.line ?? startLine,
  };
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
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, markdownSanitizeSchema],
          rehypeHeadingIds,
          rehypeHighlight,
        ]}
        components={{
          p: ({ node, ...props }) => <p {...props} {...sourceLineAttributes(node)} />,
          h1: ({ node, ...props }) => <h1 {...props} {...sourceLineAttributes(node)} />,
          h2: ({ node, ...props }) => <h2 {...props} {...sourceLineAttributes(node)} />,
          h3: ({ node, ...props }) => <h3 {...props} {...sourceLineAttributes(node)} />,
          h4: ({ node, ...props }) => <h4 {...props} {...sourceLineAttributes(node)} />,
          h5: ({ node, ...props }) => <h5 {...props} {...sourceLineAttributes(node)} />,
          h6: ({ node, ...props }) => <h6 {...props} {...sourceLineAttributes(node)} />,
          blockquote: ({ node, ...props }) => <blockquote {...props} {...sourceLineAttributes(node)} />,
          ul: ({ node, ...props }) => <ul {...props} {...sourceLineAttributes(node)} />,
          ol: ({ node, ...props }) => <ol {...props} {...sourceLineAttributes(node)} />,
          li: ({ node, ...props }) => <li {...props} {...sourceLineAttributes(node)} />,
          pre: ({ node, ...props }) => <pre {...props} {...sourceLineAttributes(node)} />,
          table: ({ node, ...props }) => <table {...props} {...sourceLineAttributes(node)} />,
          hr: ({ node, ...props }) => <hr {...props} {...sourceLineAttributes(node)} />,
          a: ({ node, href, children, ...props }) => {
            if (!href) {
              return (
                <a {...props} {...sourceLineAttributes(node)}>
                  {children}
                </a>
              );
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
