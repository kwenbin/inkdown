import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import { createRoot, type Root } from "react-dom/client";
import { MarkdownPreview } from "./components/MarkdownPreview";

const PAGE_WIDTH_PX = 794;
const PAGE_HEIGHT_PX = 1123;
const PAGE_MARGIN_Y = 58;
const PDF_WIDTH_MM = 210;
const PDF_HEIGHT_MM = 297;
const MIN_PAGE_CONTENT = 150;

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
          window.setTimeout(finish, 6000);
        }),
    ),
  );
}

interface PageBreakCandidate {
  top: number;
  isHeading: boolean;
}

function choosePageBreak(
  candidates: PageBreakCandidate[],
  sourceStart: number,
  maxEnd: number,
): number | null {
  let bestIndex = -1;
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate.top > sourceStart + MIN_PAGE_CONTENT && candidate.top <= maxEnd) {
      bestIndex = index;
    }
  }
  if (bestIndex < 0) return null;

  // Never leave a heading alone at the bottom: move it with its following block.
  const previous = candidates[bestIndex - 1];
  if (
    previous?.isHeading &&
    previous.top > sourceStart + MIN_PAGE_CONTENT &&
    previous.top >= sourceStart
  ) {
    return previous.top;
  }
  return candidates[bestIndex].top;
}

export async function generatePreviewPdf(content: string): Promise<Uint8Array> {
  if (!content.trim()) {
    const emptyPdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
    });
    return new Uint8Array(emptyPdf.output("arraybuffer"));
  }

  const stage = document.createElement("div");
  stage.className = "pdf-export-stage";
  stage.setAttribute("aria-hidden", "true");
  document.body.appendChild(stage);
  const root: Root = createRoot(stage);

  try {
    root.render(<MarkdownPreview content={content} />);

    let article: HTMLElement | null = null;
    for (let attempt = 0; attempt < 20 && !article; attempt += 1) {
      await nextFrame();
      article = stage.querySelector<HTMLElement>(".markdown-body");
    }
    if (!article) throw new Error("无法创建预览内容。");

    await document.fonts.ready;
    await nextFrame();
    await waitForImages(article);

    const articleWidth = PAGE_WIDTH_PX;
    const articleHeight = Math.max(1, Math.round(article.scrollHeight));
    const captureScale = articleHeight > 12000 ? 1 : 2;

    const canvas = await html2canvas(article, {
      scale: captureScale,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
      width: articleWidth,
      height: articleHeight,
      windowWidth: PAGE_WIDTH_PX,
      windowHeight: PAGE_HEIGHT_PX,
      scrollX: 0,
      scrollY: 0,
    });

    const articleRect = article.getBoundingClientRect();
    const candidates: PageBreakCandidate[] = Array.from(article.children)
      .map((child) => {
        const rect = child.getBoundingClientRect();
        return rect.height > 0
          ? { top: rect.top - articleRect.top, isHeading: /^H[1-6]$/.test(child.tagName) }
          : null;
      })
      .filter((candidate): candidate is PageBreakCandidate => candidate !== null)
      .sort((left, right) => left.top - right.top);

    const scale = canvas.width / articleWidth;
    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
    });

    let sourceStart = 0;
    let pageIndex = 0;

    while (sourceStart < articleHeight - 0.5) {
      const isFirstPage = pageIndex === 0;
      const destinationTop = isFirstPage ? 0 : PAGE_MARGIN_Y;
      const availableHeight = isFirstPage
        ? PAGE_HEIGHT_PX - PAGE_MARGIN_Y
        : PAGE_HEIGHT_PX - PAGE_MARGIN_Y * 2;
      const maxEnd = Math.min(articleHeight, sourceStart + availableHeight);
      let sourceEnd = maxEnd;

      if (sourceEnd < articleHeight) {
        const naturalBreak = choosePageBreak(candidates, sourceStart, maxEnd);
        if (naturalBreak !== null) sourceEnd = naturalBreak;
      }

      if (sourceEnd <= sourceStart + 1) sourceEnd = maxEnd;

      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = Math.round(PAGE_HEIGHT_PX * scale);
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("浏览器无法创建 PDF 画布。");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

      const sourceStartPx = Math.round(sourceStart * scale);
      const sourceEndPx = Math.min(canvas.height, Math.round(sourceEnd * scale));
      const drawWidth = canvas.width;
      const drawHeight = sourceEndPx - sourceStartPx;
      if (drawHeight > 0) {
        context.drawImage(
          canvas,
          0,
          sourceStartPx,
          canvas.width,
          drawHeight,
          0,
          Math.round(destinationTop * scale),
          drawWidth,
          drawHeight,
        );
      }

      if (!isFirstPage) pdf.addPage();
      pdf.addImage(
        pageCanvas.toDataURL("image/jpeg", 0.93),
        "JPEG",
        0,
        0,
        PDF_WIDTH_MM,
        PDF_HEIGHT_MM,
        undefined,
        "FAST",
      );

      sourceStart = sourceEnd;
      pageIndex += 1;
    }

    return new Uint8Array(pdf.output("arraybuffer"));
  } finally {
    root.unmount();
    stage.remove();
  }
}
