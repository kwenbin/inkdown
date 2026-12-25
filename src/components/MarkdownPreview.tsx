import dockerfile from "highlight.js/lib/languages/dockerfile";
import http from "highlight.js/lib/languages/http";
import nginx from "highlight.js/lib/languages/nginx";
import powershell from "highlight.js/lib/languages/powershell";
import { common } from "lowlight";
import { Children, isValidElement, memo, useEffect, useRef, useState, type HTMLAttributes, type ImgHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "highlight.js/styles/github.css";
import "katex/dist/katex.min.css";
import { markdownSanitizeSchema, normalizeMarkdownMath, preserveMarkdownWhitespace, rehypeHeadingIds, remarkLocalImages } from "../markdown";
import type { LocalImageAsset, Notify } from "../types";
import { BlockActions } from "./BlockActions";

const highlightLanguages = {
  ...common,
  dockerfile,
  http,
  nginx,
  powershell,
};

const LANGUAGE_NAMES: Record<string, string> = {
  bash: "Bash",
  shell: "Shell",
  sh: "Shell",
  zsh: "Zsh",
  powershell: "PowerShell",
  ps1: "PowerShell",
  pwsh: "PowerShell",
  dos: "Batch",
  bat: "Batch",
  cmd: "Batch",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  nginx: "Nginx",
  http: "HTTP",
  toml: "TOML",
  html: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  less: "LESS",
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  json: "JSON",
  jsonc: "JSON",
  python: "Python",
  py: "Python",
  java: "Java",
  kotlin: "Kotlin",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  cs: "C#",
  go: "Go",
  rust: "Rust",
  rs: "Rust",
  sql: "SQL",
  yaml: "YAML",
  yml: "YAML",
  markdown: "Markdown",
  md: "Markdown",
  diff: "Diff",
  ini: "INI",
  vbnet: "VB.NET",
  wasm: "WebAssembly",
  plaintext: "纯文本",
  text: "纯文本",
  txt: "纯文本",
};

function codeLanguageLabel(rawLanguage: string | undefined): string {
  if (!rawLanguage) return "纯文本";
  const key = rawLanguage.toLocaleLowerCase();
  return LANGUAGE_NAMES[key] ?? rawLanguage.toLocaleUpperCase();
}

function getCodeLanguage(children: ReactNode): string {
  const codeElement = Children.toArray(children).find(
    (child): child is ReactElement<{ className?: string }> => isValidElement(child),
  );
  const className = codeElement?.props.className ?? "";
  const match = /(?:language|lang)-([a-z0-9_+#.-]+)/i.exec(className);
  return codeLanguageLabel(match?.[1].toLowerCase());
}

interface MarkdownPreviewProps {
  content: string;
  variant?: "preview" | "reading";
  basePath?: string | null;
  onInternalLinkClick?: (anchorId: string) => void;
  enableBlockActions?: boolean;
  exportBaseName?: string;
  onNotify?: Notify;
}

interface BlockActionsConfig {
  baseName?: string;
  onNotify?: Notify;
}

function normalizeLocalImageSource(source: string) {
  let value = source.trim();
  if (/^file:\/\//i.test(value)) {
    value = value.replace(/^file:\/\//i, "");
    if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1);
  }
  try { value = decodeURIComponent(value); } catch { /* keep original path */ }
  return value;
}

function MarkdownImage({ src, alt, basePath, ...props }: ImgHTMLAttributes<HTMLImageElement> & { basePath?: string | null }) {
  const [resolved, setResolved] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    const rawSource = (src ?? "").trim();
    const source = rawSource.startsWith("ink-local-image:")
      ? (() => { try { return decodeURIComponent(rawSource.slice("ink-local-image:".length)); } catch { return rawSource.slice("ink-local-image:".length); } })()
      : rawSource;
    if (!source) { setFailed(true); return; }
    if (/^(https?:|data:|blob:)/i.test(source)) { setResolved(source); return; }
    setResolved(null);
    const imagePath = normalizeLocalImageSource(source);
    void invoke<LocalImageAsset>("read_local_image", { imagePath, basePath: basePath ?? null })
      .then((asset) => { if (!cancelled) setResolved(asset.dataUrl); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [src, basePath]);
  if (failed) {
    return <span className="image-fallback" title={src}>图片无法加载：{alt || src}</span>;
  }
  if (!resolved) {
    return <span className="image-loading" data-image-src={src}>正在加载图片…</span>;
  }
  return <img {...props} src={resolved} alt={alt ?? ""} data-local-image={basePath && !/^(https?:|data:|blob:)/i.test(src ?? "") ? "true" : undefined} />;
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

interface CodeBlockProps extends HTMLAttributes<HTMLPreElement> {
  language: string;
  sourceAttrs?: Record<string, number | undefined>;
  blockActions?: BlockActionsConfig;
}

function CodeBlock({ language, sourceAttrs, blockActions, children, ...props }: CodeBlockProps) {
  const figureRef = useRef<HTMLElement>(null);
  return (
    <figure className="code-block" data-code-language={language} ref={figureRef}>
      <figcaption className="code-block-header">
        <span className="code-block-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="code-block-meta">
          <span className="code-language-label" title={`代码语言：${language}`}>{language}</span>
          {blockActions && (
            <BlockActions
              kind="code"
              getElement={() => figureRef.current}
              baseName={blockActions.baseName}
              onNotify={blockActions.onNotify}
            />
          )}
        </span>
      </figcaption>
      <pre {...props} {...sourceAttrs}>{children}</pre>
    </figure>
  );
}

interface TableBlockProps extends HTMLAttributes<HTMLTableElement> {
  sourceAttrs?: Record<string, number | undefined>;
  blockActions?: BlockActionsConfig;
}

function TableBlock({ sourceAttrs, blockActions, children, ...props }: TableBlockProps) {
  const tableRef = useRef<HTMLTableElement>(null);
  if (!blockActions) {
    return <table ref={tableRef} {...props} {...sourceAttrs}>{children}</table>;
  }
  return (
    <div className="table-block">
      <div className="table-block-bar">
        <BlockActions
          kind="table"
          getElement={() => tableRef.current}
          baseName={blockActions.baseName}
          onNotify={blockActions.onNotify}
        />
      </div>
      <table ref={tableRef} {...props} {...sourceAttrs}>{children}</table>
    </div>
  );
}

export const MarkdownPreview = memo(function MarkdownPreview({
  content,
  variant = "preview",
  basePath,
  onInternalLinkClick,
  enableBlockActions = false,
  exportBaseName,
  onNotify,
}: MarkdownPreviewProps) {
  const blockActions = enableBlockActions ? { baseName: exportBaseName, onNotify } : undefined;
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
        remarkPlugins={[remarkGfm, remarkBreaks, remarkLocalImages, remarkMath]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, markdownSanitizeSchema],
          rehypeHeadingIds,
          [rehypeKatex, { strict: "ignore", trust: false, throwOnError: false }],
          [rehypeHighlight, { detect: false, languages: highlightLanguages, aliases: { ini: "toml" } }],
        ]}
        urlTransform={(url, key) => key === "src" ? url : defaultUrlTransform(url)}
        components={{
          img: ({ node: _node, ...props }) => <MarkdownImage {...props} basePath={basePath} />,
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
          pre: ({ node, children, ...props }) => {
            const language = getCodeLanguage(children);
            return (
              <CodeBlock
                language={language}
                sourceAttrs={sourceLineAttributes(node)}
                blockActions={blockActions}
                {...props}
              >
                {children}
              </CodeBlock>
            );
          },
          table: ({ node, ...props }) => (
            <TableBlock
              {...props}
              sourceAttrs={sourceLineAttributes(node)}
              blockActions={blockActions}
            />
          ),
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
        {preserveMarkdownWhitespace(normalizeMarkdownMath(content))}
      </ReactMarkdown>
    </article>
  );
});
