import {
  AlertTriangle, Bot, Brain, Check, ChevronDown, ChevronRight, FileText, Globe2,
  GripVertical, LoaderCircle, Minus, PanelRightOpen, PictureInPicture2,
  Plus, Send, Sparkles, Trash2, WandSparkles, Wrench, X,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { proposalPreview, runDocumentAgent } from "../ai/agent";
import type {
  AiChatMessage, AiEditProposal, AiImageAttachment, AiTimelineItem, AiToolEvent, AppSettings, DocumentState, Notify, Workspace,
} from "../types";
import { MarkdownPreview } from "./MarkdownPreview";

interface AiPanelProps {
  visible: boolean;
  document: DocumentState | null;
  workspaces: Workspace[];
  settings: AppSettings;
  onOpenSettings: () => void;
  onMinimize: () => void;
  onToggleFloating: () => void;
  onFloatingPosition: (position: { x: number; y: number }) => void;
  onFloatingResize: (size: { width: number; height: number }) => void;
  onApplyProposal: (documentId: string, proposal: AiEditProposal) => Promise<boolean>;
  onInsertAnswer: (documentId: string, content: string) => void;
  onNotify?: Notify;
}

const AI_THINKING_KEY = "inkdown.ai.thinking";
const AI_WEB_KEY = "inkdown.ai.webEnabled";

function readStoredFlag(key: string, fallback: boolean) {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : stored === "1";
  } catch {
    return fallback;
  }
}

function storeFlag(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Ignore storage failures (for example private mode); the toggle still works in memory.
  }
}

const newId = () => crypto.randomUUID();
const toolLabels: Record<string, string> = {
  get_document_info: "文档结构", read_lines: "读取行", search_text: "全文搜索",
  replace_lines: "替换行", insert_lines: "插入行", delete_lines: "删除行",
  list_workspace_files: "工作区文件", read_workspace_file: "读取文件",
  rename_document: "修改文件名", web_search: "联网搜索", web_fetch: "读取网页",
};
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const MAX_AI_IMAGES = 4;
const MAX_AI_IMAGE_WIDTH = 1000;

async function compressImageFile(file: File): Promise<AiImageAttachment> {
  if (!file.type.startsWith("image/")) throw new Error("请选择图片文件。");
  if (file.size > 30 * 1024 * 1024) throw new Error("单张图片不能超过 30 MB。");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_AI_IMAGE_WIDTH / bitmap.width, 5000 / bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法处理图片。");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error("图片压缩失败。")), "image/jpeg", 0.86);
    });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("读取压缩图片失败。"));
      reader.readAsDataURL(blob);
    });
    return { id: newId(), name: file.name, dataUrl, width, height, bytes: blob.size };
  } finally {
    bitmap.close();
  }
}

function mergeTimelineItem(current: AiTimelineItem[], item: AiTimelineItem) {
  const index = current.findIndex((existing) => existing.id === item.id);
  if (index < 0) return [...current, item];
  return current.map((existing) => existing.id === item.id ? item : existing);
}

export function AiPanel({
  visible, document, workspaces, settings, onOpenSettings, onMinimize, onToggleFloating,
  onFloatingPosition, onFloatingResize, onApplyProposal, onInsertAnswer, onNotify,
}: AiPanelProps) {
  const [sessions, setSessions] = useState<Record<string, AiChatMessage[]>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [input, setInput] = useState("");
  const [pendingImages, setPendingImages] = useState<AiImageAttachment[]>([]);
  const [processingImages, setProcessingImages] = useState(false);
  const [thinking, setThinking] = useState(() => readStoredFlag(AI_THINKING_KEY, false));
  const [webEnabled, setWebEnabled] = useState(() => readStoredFlag(AI_WEB_KEY, true));
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [liveTimeline, setLiveTimeline] = useState<AiTimelineItem[]>([]);
  const [liveRoundReasoning, setLiveRoundReasoning] = useState("");
  const [liveText, setLiveText] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [floatPos, setFloatPos] = useState<{ x: number; y: number } | null>(settings.aiFloatingPosition);
  const [floatSize, setFloatSize] = useState<{ width: number; height: number } | null>(settings.aiFloatingSize);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const messagesBoxRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const sessionsRef = useRef<Record<string, AiChatMessage[]>>({});
  const loadedDocsRef = useRef<Set<string>>(new Set());
  const stickToBottomRef = useRef(true);
  const floatPosRef = useRef(floatPos);
  const floatSizeRef = useRef(floatSize);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const key = document?.id ?? "none";
  const messages = sessions[key] ?? [];
  const exportBaseName = document?.name.replace(/\.(md|markdown)$/i, "") || undefined;

  useEffect(() => { storeFlag(AI_THINKING_KEY, thinking); }, [thinking]);
  useEffect(() => { storeFlag(AI_WEB_KEY, webEnabled); }, [webEnabled]);
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0];
  const floating = settings.aiFloating;
  const defaultWidth = 404;
  const defaultHeight = Math.min(650, window.innerHeight - 86);
  const displayPos = floatPos ?? { x: Math.max(10, window.innerWidth - defaultWidth - 12), y: 74 };
  const displaySize = {
    width: Math.max(320, Math.min(floatSize?.width ?? defaultWidth, window.innerWidth - 12)),
    height: Math.max(360, Math.min(floatSize?.height ?? defaultHeight, window.innerHeight - 64)),
  };
  const hasDeepSeekKey = Boolean(settings.webSearchKey.trim()) || settings.providers.some((item) =>
    item.baseUrl.toLowerCase().includes("deepseek") && Boolean(item.apiKey.trim()),
  );
  const webKeyMissing = webEnabled && !hasDeepSeekKey;

  useEffect(() => {
    if (settings.aiFloatingPosition) {
      setFloatPos(settings.aiFloatingPosition);
      floatPosRef.current = settings.aiFloatingPosition;
    }
  }, [settings.aiFloatingPosition?.x, settings.aiFloatingPosition?.y]);

  useEffect(() => {
    if (settings.aiFloatingSize) {
      setFloatSize(settings.aiFloatingSize);
      floatSizeRef.current = settings.aiFloatingSize;
    }
  }, [settings.aiFloatingSize?.width, settings.aiFloatingSize?.height]);

  const scrollToBottom = (smooth = false) => {
    stickToBottomRef.current = true;
    setFollowing(true);
    const box = messagesBoxRef.current;
    if (!box) return;
    box.scrollTo({ top: box.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };
  const handleMessagesScroll = () => {
    const box = messagesBoxRef.current;
    if (!box) return;
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
    const stick = distance < 48;
    stickToBottomRef.current = stick;
    setFollowing(stick);
  };

  useEffect(() => {
    if (!visible) return;
    if (!stickToBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      const box = messagesBoxRef.current;
      if (box && stickToBottomRef.current) box.scrollTop = box.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, liveTimeline, liveRoundReasoning, liveText, running, key, visible, historyLoading]);

  useEffect(() => {
    let cancelled = false;
    setError(""); setLiveTimeline([]); setLiveRoundReasoning(""); setStatus(""); setLiveText(""); setPendingImages([]);
    stickToBottomRef.current = true; setFollowing(true);
    if (!document) { setHistoryLoading(false); return; }
    const doc = document;
    if (loadedDocsRef.current.has(doc.id)) { setHistoryLoading(false); return; }
    if (!doc.path) { loadedDocsRef.current.add(doc.id); setHistoryLoading(false); return; }
    setHistoryLoading(true);
    void invoke<AiChatMessage[]>("load_ai_chat", { path: doc.path })
      .then((loaded) => {
        if (cancelled) return;
        loadedDocsRef.current.add(doc.id);
        if (Array.isArray(loaded) && loaded.length > 0) {
          sessionsRef.current = { ...sessionsRef.current, [doc.id]: loaded };
          setSessions(sessionsRef.current);
          window.requestAnimationFrame(() => scrollToBottom());
        }
      })
      .catch((cause) => { if (!cancelled) setError(`读取历史对话失败：${errorText(cause)}`); })
      .finally(() => { if (!cancelled) setHistoryLoading(false); });
    return () => { cancelled = true; };
    // The session belongs to one open document instance; saving/renaming keeps the same id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document?.id]);

  const commitSession = (docId: string, path: string | null, update: (current: AiChatMessage[]) => AiChatMessage[], persist = true) => {
    const next = update(sessionsRef.current[docId] ?? []);
    sessionsRef.current = { ...sessionsRef.current, [docId]: next };
    setSessions(sessionsRef.current);
    if (persist && path) {
      void invoke("save_ai_chat", { path, messages: next }).catch((cause) => setError(`保存对话失败：${errorText(cause)}`));
    }
    return next;
  };
  const updateMessage = (id: string, patch: Partial<AiChatMessage>) => {
    if (!document) return;
    commitSession(document.id, document.path, (current) => current.map((message) => message.id === id ? { ...message, ...patch } : message));
  };
  const apply = async (documentId: string, messageId: string, proposal: AiEditProposal) => {
    if (await onApplyProposal(documentId, proposal)) updateMessage(messageId, { proposalStatus: "applied" });
  };
  const clearChat = () => {
    if (!document) return;
    commitSession(document.id, document.path, () => []);
    if (document.path) void invoke("delete_ai_chat", { path: document.path }).catch((cause) => setError(`清空对话失败：${errorText(cause)}`));
  };

  const handleImageSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    const remaining = MAX_AI_IMAGES - pendingImages.length;
    if (remaining <= 0) { setError(`每条消息最多添加 ${MAX_AI_IMAGES} 张图片。`); return; }
    setProcessingImages(true);
    setError("");
    try {
      const prepared: AiImageAttachment[] = [];
      for (const file of files.slice(0, remaining)) prepared.push(await compressImageFile(file));
      setPendingImages((current) => [...current, ...prepared].slice(0, MAX_AI_IMAGES));
      if (files.length > remaining) setError(`每条消息最多添加 ${MAX_AI_IMAGES} 张图片，已保留前 ${remaining} 张。`);
    } catch (cause) {
      setError(`处理图片失败：${errorText(cause)}`);
    } finally {
      setProcessingImages(false);
    }
  };
  const removePendingImage = (id: string) => setPendingImages((current) => current.filter((image) => image.id !== id));

  const send = async (preset?: string) => {
    const attached = preset ? [] : pendingImages;
    const value = (preset ?? input).trim() || (attached.length ? "请查看并分析我发送的图片。" : "");
    if (!value || running || processingImages || !document || historyLoading) return;
    if (!provider) { setError("请先在设置中添加 AI 服务。"); return; }
    const targetDocument = { id: document.id, path: document.path, name: document.name };
    const documentId = targetDocument.id;
    const history = messages;
    const userMessage: AiChatMessage = { id: newId(), role: "user", content: value, ...(attached.length ? { images: attached } : {}) };
    commitSession(documentId, targetDocument.path, (current) => [...current, userMessage]);
    setInput(""); setPendingImages([]); setRunning(true); setError(""); setLiveTimeline([]); setLiveRoundReasoning(""); setLiveText("");
    setStatus("正在连接 AI 服务…");
    stickToBottomRef.current = true; setFollowing(true);
    window.requestAnimationFrame(() => scrollToBottom());
    try {
      const result = await runDocumentAgent({
        input: value, images: attached, document: { name: targetDocument.name, path: targetDocument.path, content: document.content },
        history, workspaces, thinking, webEnabled,
        onStatus: setStatus,
        onRound: () => { setLiveText(""); setLiveRoundReasoning(""); },
        onTimeline: (item) => {
          setLiveTimeline((current) => mergeTimelineItem(current, item));
          if (item.type === "reasoning") setLiveRoundReasoning("");
        },
        onDelta: (delta) => setLiveText((current) => current + delta),
        onReasoning: (delta) => setLiveRoundReasoning((current) => current + delta),
        onTool: () => undefined,
      });
      let proposalStatus: AiChatMessage["proposalStatus"] = result.proposal ? "pending" : undefined;
      if (result.proposal && !settings.confirmAiEdits && await onApplyProposal(documentId, result.proposal)) proposalStatus = "applied";
      commitSession(documentId, targetDocument.path, (current) => [...current, {
        id: newId(), role: "assistant", content: result.reply, reasoning: result.reasoning,
        timeline: result.timeline, tools: result.tools, proposal: result.proposal, proposalStatus,
        promptTokens: result.promptTokens,
      }]);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setRunning(false); setStatus(""); setLiveText(""); setLiveRoundReasoning(""); setLiveTimeline([]);
    }
  };
  const copy = async (message: AiChatMessage) => {
    await navigator.clipboard.writeText(message.content);
    setCopied(message.id);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const clampPosition = (x: number, y: number) => {
    const width = panelRef.current?.offsetWidth ?? displaySize.width;
    const height = panelRef.current?.offsetHeight ?? displaySize.height;
    return {
      x: Math.round(Math.min(Math.max(6, x), Math.max(6, window.innerWidth - width - 6))),
      y: Math.round(Math.min(Math.max(60, y), Math.max(60, window.innerHeight - Math.min(height, 180) - 6))),
    };
  };
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!floating || (event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = displayPos;
    setDragging(true);
    const move = (moveEvent: PointerEvent) => {
      const next = clampPosition(origin.x + moveEvent.clientX - startX, origin.y + moveEvent.clientY - startY);
      floatPosRef.current = next;
      setFloatPos(next);
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (floatPosRef.current) onFloatingPosition(floatPosRef.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!floating) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { width: displaySize.width, height: displaySize.height };
    const panelBox = panelRef.current?.getBoundingClientRect();
    const panelLeft = panelBox?.left ?? displayPos.x;
    const panelTop = panelBox?.top ?? displayPos.y;
    const maxWidth = Math.max(320, Math.min(920, window.innerWidth - panelLeft - 6));
    const maxHeight = Math.max(360, window.innerHeight - panelTop - 6);
    setResizing(true);
    const move = (moveEvent: PointerEvent) => {
      const next = {
        width: Math.round(Math.max(320, Math.min(maxWidth, origin.width + moveEvent.clientX - startX))),
        height: Math.round(Math.max(360, Math.min(maxHeight, origin.height + moveEvent.clientY - startY))),
      };
      floatSizeRef.current = next;
      setFloatSize(next);
    };
    const up = () => {
      setResizing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (floatSizeRef.current) {
        onFloatingResize(floatSizeRef.current);
        if (floatPosRef.current) onFloatingPosition(clampPosition(floatPosRef.current.x, floatPosRef.current.y));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <aside
      ref={panelRef}
      className={`ai-panel ${visible ? "open" : ""} ${floating ? "floating" : ""} ${dragging ? "dragging" : ""} ${resizing ? "resizing" : ""}`}
      style={floating ? { left: displayPos.x, top: displayPos.y, width: displaySize.width, height: displaySize.height } as CSSProperties : undefined}
      aria-hidden={!visible}
    >
      <header className={`ai-panel-header ${floating ? "draggable" : ""}`} onPointerDown={startDrag}>
        <div className="ai-avatar"><Sparkles size={18} /></div>
        <div><h2>智能协作</h2><span>{provider ? `${provider.name} · ${provider.model}` : "尚未配置 AI"}</span></div>
        {floating && <GripVertical className="ai-drag-grip" size={15} />}
        <button className="icon-button ai-float-button" onClick={onToggleFloating} title={floating ? "停靠回右侧" : "切换为可拖动悬浮窗"} aria-label={floating ? "停靠回右侧" : "窗口化 AI 助手"}>
          {floating ? <PanelRightOpen size={16} /> : <PictureInPicture2 size={16} />}
        </button>
        <button className="icon-button ai-minimize-button" onClick={onMinimize} title="最小化到顶部 AI 助手按钮" aria-label="最小化 AI 窗口">
          <Minus size={18} />
        </button>
      </header>
      <div className="ai-context-bar">
        <FileText size={13} /><span>{document?.name ?? "没有打开的文档"}</span>
        {document && <i>{document.content.split("\n").length} 行</i>}
        {messages.length > 0 && <button onClick={clearChat} title="清空当前文档的对话"><Trash2 size={13} /></button>}
      </div>

      <div className="ai-messages" ref={messagesBoxRef} onScroll={handleMessagesScroll}>
        {historyLoading ? (
          <div className="ai-empty"><LoaderCircle className="spin" size={24} /><p>正在读取历史对话…</p></div>
        ) : !document ? (
          <div className="ai-empty"><Bot size={34} /><h3>打开一篇文档开始协作</h3><p>每篇文档拥有独立的对话、工具记录和修改建议。</p></div>
        ) : messages.length === 0 && !running ? (
          <div className="ai-empty">
            <div className="ai-empty-symbol"><WandSparkles size={27} /></div>
            <h3>一起把这篇文档写得更好</h3>
            <p>我会先读取需要的行。修改只生成建议，应用与保存由你决定。</p>
            <div className="ai-suggestions">
              {["总结这篇文档的结构", "检查错别字和不通顺的句子", "在文档末尾补充一个待办清单"].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  title="填入输入框，可修改后再发送"
                  onClick={() => {
                    if (!document || running || historyLoading) return;
                    setInput(suggestion);
                    setError("");
                    window.requestAnimationFrame(() => {
                      const textarea = textareaRef.current;
                      if (!textarea) return;
                      textarea.focus();
                      textarea.setSelectionRange(suggestion.length, suggestion.length);
                    });
                  }}
                >
                  {suggestion}<ChevronRight size={13} />
                </button>
              ))}
            </div>
            {!provider && <button className="ai-configure" onClick={onOpenSettings}><Plus size={14} />配置 AI 服务</button>}
          </div>
        ) : (
          messages.map((message) => (
            <article className={`ai-message ${message.role}`} key={message.id}>
              {message.role === "user" && message.images && message.images.length > 0 && (
                <div className="ai-user-images">
                  {message.images.map((image) => <img key={image.id} src={image.dataUrl} alt={image.name} title={`${image.name} · ${image.width}×${image.height}`} />)}
                </div>
              )}
              <div className="ai-message-content">
                <MarkdownPreview
                  content={message.content}
                  basePath={document?.path}
                  enableBlockActions
                  exportBaseName={exportBaseName}
                  onNotify={onNotify}
                />
              </div>
              {message.role === "assistant" && (() => {
                const timeline = message.timeline ?? [
                  ...(message.reasoning ? [{ id: `${message.id}-legacy-reasoning`, type: "reasoning" as const, text: message.reasoning }] : []),
                  ...(message.tools ?? []).map((event) => ({ id: `legacy-tool-${event.id}`, type: "tool" as const, event })),
                ];
                if (timeline.length === 0 && !message.proposal) return null;
                return (
                  <ProcessTimeline
                    timeline={timeline}
                    proposal={message.proposal}
                    proposalStatus={message.proposalStatus}
                    onApply={() => message.proposal && document && void apply(document.id, message.id, message.proposal)}
                    onDiscard={() => updateMessage(message.id, { proposalStatus: "discarded" })}
                  />
                );
              })()}
              {message.role === "assistant" && <div className="ai-message-actions"><button onClick={() => void copy(message)}>{copied === message.id ? <Check size={12} /> : <FileText size={12} />}{copied === message.id ? "已复制" : "复制"}</button><button onClick={() => document && onInsertAnswer(document.id, message.content)}><Plus size={12} />加入正文</button>{message.promptTokens ? <span>{message.promptTokens} tokens</span> : null}</div>}
            </article>
          ))
        )}
        {running && (
          <div className="ai-running">
            <div className="ai-running-status"><LoaderCircle className="spin" size={12} /><span>{status || "正在处理…"}</span></div>
            {liveText && <div className="ai-streaming-text">{liveText}<i /></div>}
            {(liveTimeline.length > 0 || liveRoundReasoning) && (
              <ProcessTimeline timeline={liveTimeline} liveReasoning={liveRoundReasoning} running />
            )}
          </div>
        )}
        {error && <div className="ai-error"><span>{error}</span>{!provider && <button onClick={onOpenSettings}>打开设置</button>}</div>}
        <div ref={bottomRef} />
        {!following && messages.length > 0 && (
          <button className="ai-scroll-bottom" onClick={() => scrollToBottom(true)}><ChevronDown size={13} />回到底部</button>
        )}
      </div>

      <div className="ai-composer">
        <div className="ai-input-wrap">
          {pendingImages.length > 0 && (
            <div className="ai-pending-images">
              {pendingImages.map((image) => (
                <div className="ai-pending-image" key={image.id} title={`${image.name} · ${image.width}×${image.height} · ${(image.bytes / 1024).toFixed(0)} KB`}>
                  <img src={image.dataUrl} alt={image.name} />
                  <button onClick={() => removePendingImage(image.id)} title="移除图片" aria-label={`移除 ${image.name}`}><X size={11} /></button>
                </div>
              ))}
            </div>
          )}
          <textarea ref={textareaRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
          }} placeholder={document ? "给当前文档的 AI 发消息…" : "请先打开文档"} disabled={!document || running || historyLoading} rows={2} />
          <span className="ai-input-hint">Enter 发送 · Shift+Enter 换行</span>
        </div>
        <div className="ai-composer-options">
          <button className={thinking ? "active" : ""} onClick={() => setThinking((value) => !value)} title="开启后会显示模型思考过程（需模型支持）"><Brain size={13} />思考</button>
          <button className={webEnabled ? "active" : ""} onClick={() => setWebEnabled((value) => !value)} title="允许 AI 联网搜索和读取网页"><Globe2 size={13} />联网</button>
          <input ref={imageInputRef} className="ai-image-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(event) => void handleImageSelect(event)} />
          <button className="ai-add-image" onClick={() => imageInputRef.current?.click()} disabled={running || historyLoading || processingImages || !document || pendingImages.length >= MAX_AI_IMAGES} title="添加图片（压缩到最大宽 1000px，最多 4 张；需视觉模型）" aria-label="添加图片">
            {processingImages ? <LoaderCircle className="spin" size={13} /> : <Plus size={15} />}
          </button>
          {webKeyMissing && <button className="ai-web-warning" onClick={onOpenSettings} title="没有 DeepSeek 供应商时可填写联网搜索专用 Key"><AlertTriangle size={12} />需 DeepSeek Key</button>}
          <span className="ai-composer-spacer" />
          <button className="ai-send-button" onClick={() => void send()} disabled={(!input.trim() && pendingImages.length === 0) || running || processingImages || !document || historyLoading} title="发送" aria-label="发送"><Send size={15} /></button>
        </div>
      </div>
      <footer className="ai-panel-footer">AI 可能出错，请检查修改差异；磁盘文件需手动保存。</footer>
      {floating && <div className="ai-resize-handle" onPointerDown={startResize} title="拖动调整窗口大小" aria-label="调整 AI 悬浮窗大小" role="separator" />}
    </aside>
  );
}

function timelinePreview(text: string) {
  const compact = text.replace(/\s+/g, " ").trim();
  return compact.length > 40 ? `${compact.slice(0, 40)}…` : compact || "思考";
}

function toolSummary(event: AiToolEvent) {
  const base = toolLabels[event.name] ?? event.name;
  if (event.name === "get_document_info") return "查看文档结构";
  if (!event.detail) return base;
  return `${base} · ${event.detail}`;
}

function ProcessTimeline({ timeline, liveReasoning = "", running = false, proposal, proposalStatus, onApply, onDiscard }: {
  timeline: AiTimelineItem[];
  liveReasoning?: string;
  running?: boolean;
  proposal?: AiEditProposal | null;
  proposalStatus?: AiChatMessage["proposalStatus"];
  onApply?: () => void;
  onDiscard?: () => void;
}) {
  const count = timeline.length + (liveReasoning ? 1 : 0);
  const pending = proposal && proposalStatus === "pending";
  const statusLabel = proposalStatus === "applied" ? "已应用" : proposalStatus === "discarded" ? "已放弃" : pending ? "待确认" : "";
  const titleDiff = proposal && proposal.baseName !== proposal.name ? `文件名：${proposal.baseName} → ${proposal.name}` : "";
  return (
    <details className={`ai-process ${running ? "live" : ""} ${pending ? "has-proposal" : ""}`} open={running || undefined}>
      <summary>
        <span><Wrench size={11} />{running ? "执行过程" : "思考与工具"} · {count} 项{proposal ? " · 含修改建议" : ""}</span>
        <ChevronDown size={11} />
      </summary>
      <div className="ai-process-body">
        {timeline.map((item) => item.type === "reasoning" ? (
          <details className="process-item reasoning" key={item.id}>
            <summary><Brain size={12} /><span>思考 · {timelinePreview(item.text)}</span><ChevronDown size={10} /></summary>
            <div className="process-detail">{item.text}</div>
          </details>
        ) : (
          <details className="process-item tool" key={item.id}>
            <summary>
              {item.event.status === "running" ? <LoaderCircle className="spin" size={11} /> : <Wrench size={11} />}
              <span>{toolSummary(item.event)}</span>
              {item.event.status === "done" && <Check className="process-ok" size={10} />}
              <ChevronDown size={10} />
            </summary>
            <div className="process-detail"><pre>{item.event.result || "正在执行…"}</pre></div>
          </details>
        ))}
        {liveReasoning && (
          <details className="process-item reasoning live" open>
            <summary><Brain size={12} /><span>思考 · {timelinePreview(liveReasoning)}</span><ChevronDown size={10} /></summary>
            <div className="process-detail">{liveReasoning}</div>
          </details>
        )}
        {proposal && (
          <details className="ai-proposal-details">
            <summary><WandSparkles size={12} /><span>文档修改建议</span><em className={proposalStatus ?? "pending"}>{statusLabel}</em><ChevronDown size={10} /></summary>
            <div className={`ai-edit-card ${proposalStatus ?? "pending"}`}>
              <p>{proposal.summary}</p>
              {titleDiff && <div className="ai-rename-diff">{titleDiff}</div>}
              {proposalPreview(proposal) && <pre>{proposalPreview(proposal)}</pre>}
              {pending && <div className="ai-edit-actions"><button onClick={onDiscard}>放弃</button><button className="apply" onClick={onApply}><Check size={12} />应用到编辑器</button></div>}
              {proposalStatus === "applied" && <small>内容已进入编辑器，点击顶部“保存”后写入磁盘。</small>}
            </div>
          </details>
        )}
      </div>
    </details>
  );
}
