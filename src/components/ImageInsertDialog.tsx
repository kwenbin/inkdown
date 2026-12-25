import { AlertTriangle, FolderOpen, Image as ImageIcon, LoaderCircle, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { buildImageMarkdown } from "../formatting";
import type { LocalImageAsset } from "../types";

interface ImageInsertDialogProps {
  initialAlt?: string;
  documentPath: string | null;
  onConfirm: (alt: string, source: string, width: number | null) => void;
  onClose: () => void;
}

const WIDTH_OPTIONS = [200, 500, 800, 1000] as const;

const IMAGE_FILTERS = [
  { name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "avif"] },
];

function toForwardSlashes(value: string) {
  return value.trim().replace(/\\/g, "/");
}

export function toMarkdownImagePath(selectedPath: string, documentPath: string | null) {
  const image = toForwardSlashes(selectedPath);
  const doc = documentPath ? toForwardSlashes(documentPath) : "";
  const slash = doc.lastIndexOf("/");
  if (slash <= 0) return image;
  const folder = doc.slice(0, slash);
  if (image.toLowerCase().startsWith(`${folder.toLowerCase()}/`)) {
    return image.slice(folder.length + 1);
  }
  return image;
}

export function ImageInsertDialog({ initialAlt = "", documentPath, onConfirm, onClose }: ImageInsertDialogProps) {
  const [alt, setAlt] = useState(initialAlt.replace(/\s+/g, " ").trim());
  const [source, setSource] = useState("");
  const [width, setWidth] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const altInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    altInputRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    const value = source.trim();
    if (!value) {
      setPreviewSrc(null); setPreviewError(""); setPreviewLoading(false);
      return;
    }
    if (/^(https?:|data:|blob:)/i.test(value)) {
      setPreviewSrc(value); setPreviewError(""); setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      void invoke<LocalImageAsset>("read_local_image", { imagePath: value, basePath: documentPath ?? null })
        .then((asset) => {
          if (cancelled) return;
          setPreviewSrc(asset.dataUrl);
          setPreviewError("");
        })
        .catch((cause) => {
          if (cancelled) return;
          setPreviewSrc(null);
          setPreviewError(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => { if (!cancelled) setPreviewLoading(false); });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, documentPath]);

  const pickFile = async () => {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      const selected = await open({
        title: "选择图片",
        multiple: false,
        directory: false,
        filters: IMAGE_FILTERS,
      });
      if (typeof selected === "string" && selected.trim()) {
        const nextSource = toMarkdownImagePath(selected, documentPath);
        setSource(nextSource);
        if (!alt.trim()) {
          const fileName = nextSource.split("/").pop() ?? "";
          setAlt(fileName.replace(/\.[^.]+$/, ""));
        }
      }
    } catch (cause) {
      setError(`打开文件窗口失败：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setPicking(false);
    }
  };

  const submit = () => {
    const value = source.trim();
    if (!value) {
      setError("请填写图片地址，或选择一个本地图片文件。");
      return;
    }
    onConfirm(alt.trim(), value, width);
  };

  const handleEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  return (
    <div
      className="dialog-backdrop table-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="image-insert-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="image-insert-title"
        ref={dialogRef}
      >
        <header className="table-editor-header">
          <div className="table-editor-heading">
            <span className="table-editor-icon"><ImageIcon size={19} /></span>
            <div>
              <span className="table-editor-eyebrow">INSERT IMAGE</span>
              <h2 id="image-insert-title">插入图片</h2>
              <p>填写图片描述和地址，或者从本地选择一个图片文件。</p>
            </div>
          </div>
          <button className="table-editor-close" onClick={onClose} aria-label="关闭图片窗口" title="取消并关闭">
            <X size={19} />
          </button>
        </header>

        <div className="image-insert-body">
          <label className="image-field">
            <span>图片描述<small>Alt 文本，可留空</small></span>
            <input
              ref={altInputRef}
              value={alt}
              onChange={(event) => setAlt(event.target.value)}
              onKeyDown={handleEnter}
              placeholder="例如：系统架构图"
              autoComplete="off"
            />
          </label>
          <label className="image-field">
            <span>图片地址<small>网络链接、本地绝对路径，或相对当前文档的路径</small></span>
            <input
              value={source}
              onChange={(event) => { setSource(event.target.value); setError(""); }}
              onKeyDown={handleEnter}
              placeholder="https://… 或 C:/图片/photo.png"
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <div className="image-insert-actions">
            <button type="button" className="image-pick-button" onClick={() => void pickFile()} disabled={picking}>
              {picking ? <LoaderCircle className="spin" size={14} /> : <FolderOpen size={14} />}
              {picking ? "正在打开…" : "选择本地图片…"}
            </button>
            <span>选中的图片会自动填入地址；位于当前文档文件夹内时使用相对路径。选择固定宽度后会以 HTML 图片语法插入。</span>
          </div>

          <div className="image-width-row">
            <span>显示宽度<small>高度按比例自适应</small></span>
            <div className="image-width-options" role="group" aria-label="图片显示宽度">
              <button
                type="button"
                className={width === null ? "active" : ""}
                onClick={() => setWidth(null)}
                title="按图片原始比例自适应，最大宽度 800px"
              >
                自适应
              </button>
              {WIDTH_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option}
                  className={width === option ? "active" : ""}
                  onClick={() => setWidth(option)}
                  title={`显示宽度 ${option}px，高度按比例自适应`}
                >
                  {option}px
                </button>
              ))}
            </div>
          </div>

          {(previewLoading || previewSrc || previewError) && (
            <div className={`image-insert-preview ${previewError && !previewSrc ? "failed" : ""}`}>
              {previewLoading ? (
                <span className="image-preview-loading"><LoaderCircle className="spin" size={14} />正在读取预览…</span>
              ) : previewSrc ? (
                <img
                  src={previewSrc}
                  alt={alt || "图片预览"}
                  style={width ? { width: `${Math.min(width, 320)}px`, maxWidth: "100%" } : undefined}
                  onError={() => {
                    if (/^(https?:)/i.test(source.trim())) {
                      setPreviewSrc(null);
                      setPreviewError("图片加载失败，请检查链接是否可以访问。");
                    }
                  }}
                />
              ) : (
                <span className="image-preview-error"><AlertTriangle size={13} />{previewError || "无法预览这张图片"}</span>
              )}
            </div>
          )}

          <div className="image-insert-markdown">
            <span>将插入</span>
            <code>{buildImageMarkdown(alt, source.trim() || "图片地址", width)}</code>
          </div>

          {error && <div className="image-insert-error"><AlertTriangle size={13} /><span>{error}</span></div>}
        </div>

        <footer className="table-editor-footer">
          <span>预览时图片最大宽度 800px，导出 HTML 会内嵌为 Base64。</span>
          <div className="table-editor-footer-actions">
            <button className="table-cancel-button" onClick={onClose}>取消</button>
            <button className="table-confirm-button" onClick={submit} disabled={!source.trim()}>
              <ImageIcon size={14} /> 确定插入
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
