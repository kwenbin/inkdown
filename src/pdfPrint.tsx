import { createRoot } from "react-dom/client";
import { MarkdownPreview } from "./components/MarkdownPreview";

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

async function waitForImages(container: HTMLElement) {
  const images = Array.from(container.querySelectorAll("img"));
  await Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          if (image.complete) {
            resolve();
            return;
          }
          const finish = () => resolve();
          image.addEventListener("load", finish, { once: true });
          image.addEventListener("error", finish, { once: true });
          window.setTimeout(finish, 8000);
        }),
    ),
  );
}

/**
 * Mounts a print-only copy of the preview. On screen it is hidden; WebView2's
 * native PrintToPdf renders it using print CSS into selectable text and vectors.
 */
export async function mountPrintDocument(content: string): Promise<() => void> {
  const container = document.createElement("div");
  container.className = "pdf-print-root";
  container.setAttribute("aria-hidden", "true");
  document.body.appendChild(container);

  const root = createRoot(container);
  root.render(<MarkdownPreview content={content} variant="reading" />);

  for (let attempt = 0; attempt < 20 && !container.firstElementChild; attempt += 1) {
    await nextFrame();
  }
  if (!content.trim()) {
    for (let attempt = 0; attempt < 3; attempt += 1) await nextFrame();
  } else {
    await document.fonts.ready;
    await waitForImages(container);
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
