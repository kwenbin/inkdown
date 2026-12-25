import { Check, Copy, FileDown, Image as ImageIcon, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyBlockText, saveBlockImage, saveBlockPdf, type BlockKind } from "../blockExport";
import type { Notify } from "../types";

interface BlockActionsProps {
  kind: BlockKind;
  getElement: () => HTMLElement | null;
  baseName?: string;
  onNotify?: Notify;
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function BlockActions({ kind, getElement, baseName, onNotify }: BlockActionsProps) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<"image" | "pdf" | null>(null);
  const timerRef = useRef<number | null>(null);
  const label = kind === "code" ? "代码块" : "表格";

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const copy = async () => {
    const element = getElement();
    if (!element) return;
    const text = copyBlockText(element, kind);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      onNotify?.(`已复制${label}`, "success");
    } catch (error) {
      onNotify?.(`复制${label}失败：${errorText(error)}`, "error");
    }
  };

  const exportImage = async () => {
    const element = getElement();
    if (!element || busy) return;
    setBusy("image");
    try {
      const name = await saveBlockImage(element, kind, baseName);
      if (name) onNotify?.(`已导出${label}图片：${name}`, "success");
    } catch (error) {
      onNotify?.(`导出${label}图片失败：${errorText(error)}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = async () => {
    const element = getElement();
    if (!element || busy) return;
    setBusy("pdf");
    try {
      const name = await saveBlockPdf(element, kind, baseName);
      if (name) onNotify?.(`已导出${label} PDF：${name}`, "success");
    } catch (error) {
      onNotify?.(`导出${label} PDF 失败：${errorText(error)}`, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="block-actions" role="group" aria-label={`${label}操作`}>
      <button
        type="button"
        className={copied ? "is-done" : ""}
        onClick={() => void copy()}
        title={copied ? "已复制" : `复制${label}`}
        aria-label={`复制${label}`}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
      <button
        type="button"
        onClick={() => void exportImage()}
        disabled={busy !== null}
        title={`导出${label}为图片 (PNG)`}
        aria-label={`导出${label}为图片`}
      >
        {busy === "image" ? <LoaderCircle className="spin" size={13} /> : <ImageIcon size={13} />}
      </button>
      <button
        type="button"
        onClick={() => void exportPdf()}
        disabled={busy !== null}
        title={`导出${label}为 PDF`}
        aria-label={`导出${label}为 PDF`}
      >
        {busy === "pdf" ? <LoaderCircle className="spin" size={13} /> : <FileDown size={13} />}
      </button>
    </span>
  );
}
