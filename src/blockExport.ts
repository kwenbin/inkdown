import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { FileMetadata } from "./types";

export type BlockKind = "code" | "table";

const BLOCK_EXPORT_WIDTH = 860;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function sanitizeBaseName(name: string | undefined) {
  const cleaned = (name ?? "")
    .replace(/\.(md|markdown)$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .trim();
  return cleaned || "inkdown";
}

function blockLabel(kind: BlockKind) {
  return kind === "code" ? "代码块" : "表格";
}

function stripBlockChrome(clone: HTMLElement) {
  clone.querySelectorAll(".block-actions").forEach((node) => node.remove());
  clone.querySelectorAll<HTMLElement>("[data-source-line], [data-source-end-line], [data-local-image]").forEach((node) => {
    node.removeAttribute("data-source-line");
    node.removeAttribute("data-source-end-line");
    node.removeAttribute("data-local-image");
  });
}

export function cloneBlockForExport(element: HTMLElement, kind: BlockKind) {
  const clone = element.cloneNode(true) as HTMLElement;
  stripBlockChrome(clone);
  if (kind === "table") clone.removeAttribute("style");
  return clone;
}

export function tableToMarkdown(table: HTMLElement) {
  const rows = Array.from(table.querySelectorAll("tr"));
  if (!rows.length) return "";
  const readRow = (row: Element) => Array.from(row.children)
    .filter((cell) => cell.tagName === "TD" || cell.tagName === "TH")
    .map((cell) => ((cell as HTMLElement).innerText ?? cell.textContent ?? "")
      .replace(/\r?\n+/g, "<br>")
      .replace(/\|/g, "\\|")
      .trim());
  const first = readRow(rows[0]);
  const columns = Math.max(first.length, ...rows.slice(1).map((row) => readRow(row).length), 1);
  const normalize = (cells: string[]) => Array.from({ length: columns }, (_, index) => cells[index] ?? "");
  const header = normalize(first);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows.slice(1)) {
    const cells = normalize(readRow(row));
    if (cells.every((cell) => !cell)) continue;
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

export function copyBlockText(element: HTMLElement, kind: BlockKind) {
  if (kind === "table") return tableToMarkdown(element);
  const code = element.querySelector("pre code") ?? element.querySelector("pre");
  return (code?.textContent ?? "").replace(/\n$/, "");
}

async function waitForBlockAssets(stage: HTMLElement) {
  await document.fonts.ready;
  const started = Date.now();
  while (Date.now() - started < 5000) {
    const loading = stage.querySelector(".image-loading");
    const images = Array.from(stage.querySelectorAll("img"));
    if (!loading && images.every((image) => image.complete)) break;
    await new Promise((resolve) => window.setTimeout(resolve, 30));
  }
  await nextFrame();
  await nextFrame();
}

export async function captureBlockPng(element: HTMLElement, kind: BlockKind): Promise<string> {
  const stage = document.createElement("div");
  stage.className = `export-block-stage markdown-body ${kind === "code" ? "is-code" : "is-table"}`;
  stage.setAttribute("aria-hidden", "true");
  stage.appendChild(cloneBlockForExport(element, kind));
  document.body.appendChild(stage);
  try {
    await waitForBlockAssets(stage);
    const height = Math.ceil(Math.max(stage.scrollHeight, stage.offsetHeight, 80));
    const pixelRatio = Math.min(2, Math.max(0.5, Math.min(16000 / BLOCK_EXPORT_WIDTH, 16000 / height)));
    const { toPng } = await import("html-to-image");
    return await toPng(stage, {
      width: BLOCK_EXPORT_WIDTH,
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
  } finally {
    stage.remove();
  }
}

export async function saveBlockImage(element: HTMLElement, kind: BlockKind, baseName?: string): Promise<string | null> {
  const label = blockLabel(kind);
  const selected = await save({
    title: `导出${label}为图片`,
    defaultPath: `${sanitizeBaseName(baseName)}-${label}.png`,
    filters: [{ name: "PNG 图片", extensions: ["png"] }],
  });
  if (typeof selected !== "string" || !selected) return null;
  const targetPath = /\.png$/i.test(selected) ? selected : `${selected}.png`;
  const dataUrl = await captureBlockPng(element, kind);
  const pngBase64 = dataUrl.replace(/^data:image\/png;base64,/, "");
  const metadata = await invoke<FileMetadata>("write_export_png", { path: targetPath, pngBase64 });
  return metadata.name;
}

export async function saveBlockPdf(element: HTMLElement, kind: BlockKind, baseName?: string): Promise<string | null> {
  const label = blockLabel(kind);
  const selected = await save({
    title: `导出${label}为 PDF`,
    defaultPath: `${sanitizeBaseName(baseName)}-${label}.pdf`,
    filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
  });
  if (typeof selected !== "string" || !selected) return null;
  const targetPath = /\.pdf$/i.test(selected) ? selected : `${selected}.pdf`;
  const { mountBlockPrintDocument } = await import("./pdfPrint");
  const cleanup = await mountBlockPrintDocument(element, kind);
  try {
    const metadata = await invoke<FileMetadata>("export_webview_pdf", { path: targetPath });
    return metadata.name;
  } finally {
    cleanup();
  }
}
