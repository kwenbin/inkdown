import { createRoot } from "react-dom/client";
import { MarkdownPreview } from "./components/MarkdownPreview";

const EXPORT_WIDTH = 860;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

export async function waitForPreviewReady(container: HTMLElement, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const loading = container.querySelector(".image-loading");
    const images = Array.from(container.querySelectorAll("img"));
    if (!loading && images.every((image) => image.complete)) {
      if (container.firstElementChild) {
        await nextFrame();
        await nextFrame();
        return;
      }
    }
    await new Promise((resolve) => window.setTimeout(resolve, 40));
  }
  throw new Error("等待预览图片加载超时。");
}

async function mountPreviewStage(content: string, basePath?: string | null) {
  const stage = document.createElement("div");
  stage.className = "export-render-stage";
  stage.setAttribute("aria-hidden", "true");
  stage.style.width = `${EXPORT_WIDTH}px`;
  document.body.appendChild(stage);
  const root = createRoot(stage);
  root.render(<MarkdownPreview content={content} variant="preview" basePath={basePath} />);
  const cleanup = () => { root.unmount(); stage.remove(); };
  try {
    await waitForPreviewReady(stage);
    await document.fonts.ready;
    return { stage, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function collectMarkdownCss() {
  const rules: string[] = [];
  const seen = new Set<string>();
  const add = (rule: CSSRule) => {
    const text = rule.cssText;
    if (seen.has(text)) return;
    if (rule.type === CSSRule.FONT_FACE_RULE) {
      if (text.includes("KaTeX")) { seen.add(text); rules.push(text); }
      return;
    }
    if (rule.type === CSSRule.STYLE_RULE) {
      const styleRule = rule as CSSStyleRule;
      if (styleRule.selectorText.includes(".markdown-body") || styleRule.selectorText.includes(".katex") || styleRule.selectorText.includes(".hljs")) {
        seen.add(text);
        rules.push(text);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        if ("cssRules" in rule && !(rule instanceof CSSStyleRule)) {
          const group = rule as CSSGroupingRule;
          try {
            for (const child of Array.from(group.cssRules)) add(child);
          } catch { /* ignore inaccessible nested rules */ }
        } else {
          add(rule);
        }
      }
    } catch { /* ignore cross-origin stylesheets */ }
  }
  return rules.join("\n");
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("无法读取资源"));
    reader.readAsDataURL(blob);
  });
}

async function inlineCssUrls(css: string) {
  const urls = new Set<string>();
  css.replace(/url\((['"]?)([^'")]+)\1\)/g, (_match, _quote, url: string) => {
    if (url && !url.startsWith("data:") && !url.startsWith("#")) urls.add(url.trim());
    return _match;
  });
  const replacements = new Map<string, string>();
  for (const url of urls) {
    try {
      const absolute = new URL(url, document.baseURI).href;
      const response = await fetch(absolute);
      if (!response.ok) continue;
      replacements.set(url, await blobToDataUrl(await response.blob()));
    } catch { /* leave unresolved remote font URLs untouched */ }
  }
  return css.replace(/url\((['"]?)([^'")]+)\1\)/g, (match, _quote: string, url: string) => {
    const replacement = replacements.get(url.trim());
    return replacement ? `url("${replacement}")` : match;
  });
}

const EXPORT_BASE_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #f3f1ec; }
body { font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #34363a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.export-page { width: min(900px, calc(100% - 32px)); margin: 28px auto; background: #fff; border: 1px solid #e8e4dc; border-radius: 10px; box-shadow: 0 8px 30px rgba(34, 30, 25, 0.08); overflow: hidden; }
.export-page .markdown-body { max-width: none; margin: 0; padding: 48px 54px 60px; background: #fff; }
.export-page .markdown-body img { max-width: min(800px, 100%); height: auto; }
.export-page .markdown-body img[width] { max-width: 100%; }
@media (max-width: 640px) { .export-page { width: 100%; margin: 0; border: 0; border-radius: 0; } .export-page .markdown-body { padding: 28px 20px 42px; } }
@media print { html, body { background: #fff; } .export-page { width: auto; margin: 0; border: 0; box-shadow: none; } }
`;

export async function generateStandaloneHtml(title: string, content: string, basePath?: string | null): Promise<string> {
  const { stage, cleanup } = await mountPreviewStage(content, basePath);
  try {
    const article = stage.querySelector<HTMLElement>(".markdown-body");
    if (!article) throw new Error("无法生成 HTML 预览。");
    const clone = article.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("[data-source-line], [data-source-end-line], [data-local-image]").forEach((element) => {
      element.removeAttribute("data-source-line");
      element.removeAttribute("data-source-end-line");
      element.removeAttribute("data-local-image");
    });
    clone.querySelectorAll<HTMLImageElement>("img").forEach((image) => {
      const original = image.getAttribute("src") ?? "";
      if (!original.startsWith("data:")) image.setAttribute("src", original);
    });
    const css = await inlineCssUrls(collectMarkdownCss());
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>${EXPORT_BASE_CSS}\n${css}</style>
</head>
<body>
<main class="export-page">
<article class="markdown-body">${clone.innerHTML}</article>
</main>
</body>
</html>`;
  } finally {
    cleanup();
  }
}

export async function generateLongImage(content: string, basePath?: string | null): Promise<{ dataUrl: string; width: number; height: number; pixelRatio: number }> {
  const { stage, cleanup } = await mountPreviewStage(content, basePath);
  try {
    const { toPng } = await import("html-to-image");
    await document.fonts.ready;
    const height = Math.ceil(Math.max(stage.scrollHeight, stage.offsetHeight, 200));
    const pixelRatio = Math.min(2, Math.max(0.25, Math.min(16000 / EXPORT_WIDTH, 16000 / height)));
    // The stage lives off-screen for layout; html-to-image copies its computed
    // position into the cloned node, so reset the positioning before capture,
    // otherwise the cloned content renders outside the foreignObject (blank PNG).
    const dataUrl = await toPng(stage, {
      width: EXPORT_WIDTH,
      height,
      backgroundColor: "#ffffff",
      pixelRatio,
      cacheBust: false,
      style: {
        position: "relative",
        left: "0px",
        top: "0px",
        right: "auto",
        bottom: "auto",
        zIndex: "0",
        margin: "0",
        transform: "none",
      },
    });
    return { dataUrl, width: Math.round(EXPORT_WIDTH * pixelRatio), height: Math.round(height * pixelRatio), pixelRatio };
  } finally {
    cleanup();
  }
}
