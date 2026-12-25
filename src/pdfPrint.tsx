import { createRoot } from "react-dom/client";
import { MarkdownPreview } from "./components/MarkdownPreview";
import { waitForPreviewReady } from "./exportDocument";
import { cloneBlockForExport, type BlockKind } from "./blockExport";

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * Mounts a print-only copy of the preview. On screen it is hidden; WebView2's
 * native PrintToPdf renders it using print CSS into selectable text and vectors.
 */
export async function mountPrintDocument(content: string, basePath?: string | null): Promise<() => void> {
  const container = document.createElement("div");
  container.className = "pdf-print-root";
  container.setAttribute("aria-hidden", "true");
  document.body.appendChild(container);

  const root = createRoot(container);
  root.render(<MarkdownPreview content={content} variant="reading" basePath={basePath} />);

  for (let attempt = 0; attempt < 20 && !container.firstElementChild; attempt += 1) {
    await nextFrame();
  }
  if (content.trim()) {
    await document.fonts.ready;
    await waitForPreviewReady(container);
    await nextFrame();
    await nextFrame();
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    root.unmount();
    container.remove();
  };
}

/**
 * Mounts a print-only copy of a single code block or table so WebView2's
 * PrintToPdf can output just that block as selectable text and vectors.
 */
export async function mountBlockPrintDocument(element: HTMLElement, kind: BlockKind): Promise<() => void> {
  const container = document.createElement("div");
  container.className = "pdf-print-root pdf-print-block";
  container.setAttribute("aria-hidden", "true");
  const article = document.createElement("article");
  article.className = "markdown-body reading-body";
  article.appendChild(cloneBlockForExport(element, kind));
  container.appendChild(article);
  document.body.appendChild(container);

  await document.fonts.ready;
  for (let attempt = 0; attempt < 10 && !container.firstElementChild; attempt += 1) {
    await nextFrame();
  }
  const started = Date.now();
  while (Date.now() - started < 5000) {
    const loading = container.querySelector(".image-loading");
    const images = Array.from(container.querySelectorAll("img"));
    if (!loading && images.every((image) => image.complete)) break;
    await new Promise((resolve) => window.setTimeout(resolve, 30));
  }
  await nextFrame();
  await nextFrame();

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    container.remove();
  };
}
