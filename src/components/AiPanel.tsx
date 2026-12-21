import {
  Bot, Brain, Check, ChevronDown, ChevronRight, FileText, Globe2, GripVertical,
  LoaderCircle, PanelRightOpen, PictureInPicture2, Plus, Search, Send, Sparkles,
  Trash2, WandSparkles, Wrench,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { proposalPreview, runDocumentAgent } from "../ai/agent";
import type {
  AiChatMessage, AiEditProposal, AiToolEvent, AppSettings, DocumentState, Workspace,
} from "../types";
import { MarkdownPreview } from "./MarkdownPreview";

interface AiPanelProps {
  visible: boolean;
  document: DocumentState | null;
  workspaces: Workspace[];
  settings: AppSettings;
  onOpenSettings: () => void;
  onToggleFloating: () => void;
  onFloatingPosition: (position: { x: number; y: number }) => void;
  onApplyProposal: (documentId: string, proposal: AiEditProposal) => Promise<boolean>;
  onInsertAnswer: (documentId: string, content: string) => void;
}

const newId = () => crypto.randomUUID();
const toolNames: Record<string, string> = {
  get_document_info: "文档结构", read_lines: "读取行", search_text: "全文搜索",
  replace_lines: "替换行", insert_lines: "插入行", delete_lines: "删除行",
  list_workspace_files: "工作区文件", read_workspace_file: "读取文件",
  rename_document: "修改文件名", web_search: "联网搜索", web_fetch: "读取网页",
};

export function AiPanel({
  visible, document, workspaces, settings, onOpenSettings, onToggleFloating,
  onFloatingPosition, onApplyProposal, onInsertAnswer,
}: AiPanelProps) {
  const [sessions, setSessions] = useState<Record<string, AiChatMessage[]>>({});
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [webEnabled, setWebEnabled] = useState(true);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [liveTools, setLiveTools] = useState<AiToolEvent[]>([]);
  const [liveText, setLiveText] = useState("");
  const [liveReasoning, setLiveReasoning] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [floatPos, setFloatPos] = useState<{ x: number; y: number } | null>(settings.aiFloatingPosition);
  const [dragging, setDragging] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const floatPosRef = useRef(floatPos);
  const panelRef = useRef<HTMLElement>(null);
  const key = document?.id ?? "none";
  const messages = sessions[key] ?? [];
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0];
  const floating = settings.aiFloating;
  const displayPos = floatPos ?? {
    x: Math.max(10, window.innerWidth - 408),
    y: 74,
  };

  useEffect(() => {
    if (settings.aiFloatingPosition) {
      setFloatPos(settings.aiFloatingPosition);
      floatPosRef.current = settings.aiFloatingPosition;
    }
  }, [settings.aiFloatingPosition?.x, settings.aiFloatingPosition?.y]);

  const setMessages = (update: AiChatMessage[] | ((current: AiChatMessage[]) => AiChatMessage[])) => {
    setSessions((current) => ({ ...current, [key]: typeof update === "function" ? update(current[key] ?? []) : update }));
  };
  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, liveTools.length, liveText, running, key, visible]);
  useEffect(() => { setError(""); setLiveTools([]); setStatus(""); setLiveText(""); setLiveReasoning(""); }, [key]);

  const updateMessage = (id: string, patch: Partial<AiChatMessage>) => {
    setMessages((current) => current.map((message) => message.id === id ? { ...message, ...patch } : message));
  };
  const apply = async (documentId: string, messageId: string, proposal: AiEditProposal) => {
    if (await onApplyProposal(documentId, proposal)) updateMessage(messageId, { proposalStatus: "applied" });
  };
  const send = async (preset?: string) => {
    const value = (preset ?? input).trim();
    if (!value || running || !document) return;
    if (!provider) { setError("请先在设置中添加 AI 服务。"); return; }
    const documentId = document.id;
    const userMessage: AiChatMessage = { id: newId(), role: "user", content: value };
    const history = messages;
    setMessages((current) => [...current, userMessage]);
    setInput(""); setRunning(true); setError(""); setLiveTools([]); setLiveText(""); setLiveReasoning(""); setStatus("正在连接 AI 服务…");
    try {
      const result = await runDocumentAgent({
        input: value, document: { name: document.name, path: document.path, content: document.content },
        history, workspaces, thinking, webEnabled,
        onStatus: setStatus,
        onRound: () => setLiveText(""),
        onTool: (event) => setLiveTools((current) => {
          const index = current.findIndex((item) => item.id === event.id);
          return index < 0 ? [...current, event] : current.map((item) => item.id === event.id ? event : item);
        }),
        onDelta: (delta) => setLiveText((current) => current + delta),
        onReasoning: (delta) => setLiveReasoning((current) => current + delta),
      });
      const assistantId = newId();
      let proposalStatus: AiChatMessage["proposalStatus"] = result.proposal ? "pending" : undefined;
      if (result.proposal && !settings.confirmAiEdits && await onApplyProposal(documentId, result.proposal)) proposalStatus = "applied";
      const setForDocument = (update: (current: AiChatMessage[]) => AiChatMessage[]) => {
        setSessions((current) => ({ ...current, [documentId]: update(current[documentId] ?? []) }));
      };
      setForDocument((current) => [...current, {
        id: assistantId, role: "assistant", content: result.reply, reasoning: result.reasoning,
        tools: result.tools, proposal: result.proposal, proposalStatus, promptTokens: result.promptTokens,
      }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setRunning(false); setStatus(""); setLiveText(""); }
  };
  const copy = async (message: AiChatMessage) => {
    await navigator.clipboard.writeText(message.content);
    setCopied(message.id);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const clampPosition = (x: number, y: number) => {
    const width = panelRef.current?.offsetWidth ?? 400;
    const height = panelRef.current?.offsetHeight ?? 560;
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

  const traceOpen = liveTools.length > 0 || Boolean(liveText || liveReasoning);

  return (
    <aside
      ref={panelRef}
      className={`ai-panel ${visible ? "open" : ""} ${floating ? "floating" : ""} ${dragging ? "dragging" : ""}`}
      style={floating ? { left: displayPos.x, top: displayPos.y } as CSSProperties : undefined}
      aria-hidden={!visible}
    >
      <header className={`ai-panel-header ${floating ? "draggable" : ""}`} onPointerDown={startDrag}>
        <div className="ai-avatar"><Sparkles size={18} /></div>
        <div><h2>智能协作</h2><span>{provider ? `${provider.name} · ${provider.model}` : "尚未配置 AI"}</span></div>
        {floating && <GripVertical className="ai-drag-grip" size={15} />}
        <button className="icon-button ai-float-button" onClick={onToggleFloating} title={floating ? "停靠回右侧" : "切换为可拖动悬浮窗"} aria-label={floating ? "停靠回右侧" : "窗口化 AI 助手"}>
          {floating ? <PanelRightOpen size={16} /> : <PictureInPicture2 size={16} />}
        </button>
      </header>
      <div className="ai-context-bar">
        <FileText size={13} /><span>{document?.name ?? "没有打开的文档"}</span>
        {document && <i>{document.content.split("\n").length} 行</i>}
        {messages.length > 0 && <button onClick={() => setMessages([])} title="清空当前文档的对话"><Trash2 size={13} /></button>}
      </div>

      <div className="ai-messages">
        {!document ? (
          <div className="ai-empty"><Bot size={34} /><h3>打开一篇文档开始协作</h3><p>每篇文档拥有独立的对话、工具记录和修改建议。</p></div>
        ) : messages.length === 0 && !running ? (
          <div className="ai-empty">
            <div className="ai-empty-symbol"><WandSparkles size={27} /></div>
            <h3>一起把这篇文档写得更好</h3>
            <p>我会先读取需要的行。修改只生成建议，应用与保存由你决定。</p>
            <div className="ai-suggestions">
              {["总结这篇文档的结构", "检查错别字和不通顺的句子", "在文档末尾补充一个待办清单"].map((suggestion) => <button key={suggestion} onClick={() => void send(suggestion)}>{suggestion}<ChevronRight size={13} /></button>)}
            </div>
            {!provider && <button className="ai-configure" onClick={onOpenSettings}><Plus size={14} />配置 AI 服务</button>}
          </div>
        ) : (
          messages.map((message) => (
            <article className={`ai-message ${message.role}`} key={message.id}>
              {message.role === "assistant" && message.reasoning && (
                <details className="ai-thinking"><summary><Brain size={12} />思考过程<ChevronDown size={11} /></summary><div>{message.reasoning}</div></details>
              )}
              <div className="ai-message-content"><MarkdownPreview content={message.content} /></div>
              {message.role === "assistant" && ((message.tools?.length ?? 0) > 0 || message.proposal) && (
                <WorkTrace tools={message.tools ?? []} proposal={message.proposal} proposalStatus={message.proposalStatus} onApply={() => message.proposal && document && void apply(document.id, message.id, message.proposal)} onDiscard={() => updateMessage(message.id, { proposalStatus: "discarded" })} />
              )}
              {message.role === "assistant" && <div className="ai-message-actions"><button onClick={() => void copy(message)}>{copied === message.id ? <Check size={12} /> : <FileText size={12} />}{copied === message.id ? "已复制" : "复制"}</button><button onClick={() => document && onInsertAnswer(document.id, message.content)}><Plus size={12} />加入正文</button>{message.promptTokens ? <span>{message.promptTokens} tokens</span> : null}</div>}
            </article>
          ))
        )}
        {running && (
          <div className="ai-running">
            <div className="ai-running-status"><LoaderCircle className="spin" size={13} /><span>{status || "正在处理…"}</span></div>
            {liveReasoning && <details className="ai-thinking live"><summary><Brain size={12} />正在思考<ChevronDown size={11} /></summary><div>{liveReasoning}</div></details>}
            {liveText && <div className="ai-streaming-text">{liveText}<i /></div>}
            {liveTools.length > 0 && <WorkTrace tools={liveTools} open={traceOpen} subtle />}
          </div>
        )}
        {error && <div className="ai-error"><span>{error}</span>{!provider && <button onClick={onOpenSettings}>打开设置</button>}</div>}
        <div ref={bottomRef} />
      </div>

      <div className="ai-composer">
        <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
        }} placeholder={document ? "让 AI 阅读、总结或修改当前文档…" : "请先打开文档"} disabled={!document || running} rows={3} />
        <div className="ai-composer-options">
          <button className={thinking ? "active" : ""} onClick={() => setThinking((value) => !value)} title="开启后会显示模型思考过程（需模型支持）"><Brain size={13} />思考</button>
          <button className={webEnabled ? "active" : ""} onClick={() => setWebEnabled((value) => !value)} title="允许 AI 联网搜索和读取网页"><Globe2 size={13} />联网</button>
          <span>{webEnabled ? "可用搜索与网页读取" : "仅本地工具"}</span>
        </div>
        <div className="ai-composer-bottom">
          <span><Search size={12} />Enter 发送 · Shift+Enter 换行</span>
          <button onClick={() => void send()} disabled={!input.trim() || running || !document} title="发送" aria-label="发送"><Send size={15} /></button>
        </div>
      </div>
      <footer className="ai-panel-footer">AI 可能出错，请检查修改差异；磁盘文件需手动保存。</footer>
    </aside>
  );
}

function WorkTrace({ tools, proposal, proposalStatus, onApply, onDiscard, open = false, subtle = false }: {
  tools: AiToolEvent[];
  proposal?: AiEditProposal | null;
  proposalStatus?: AiChatMessage["proposalStatus"];
  onApply?: () => void;
  onDiscard?: () => void;
  open?: boolean;
  subtle?: boolean;
}) {
  const pending = proposal && proposalStatus === "pending";
  const statusLabel = proposalStatus === "applied" ? "已应用" : proposalStatus === "discarded" ? "已放弃" : pending ? "待确认" : "";
  const titleDiff = proposal && proposal.baseName !== proposal.name ? `文件名：${proposal.baseName} → ${proposal.name}` : "";
  return (
    <details className={`ai-tool-trace ${subtle ? "subtle" : ""} ${pending ? "has-proposal" : ""}`} open={open}>
      <summary>
        <Wrench size={12} />
        <span>{tools.length > 0 ? `${tools.length} 次工具调用` : "工具记录"}</span>
        {proposal && <em className={`trace-status ${proposalStatus ?? "pending"}`}>{proposalStatus === "pending" ? "含修改建议 · 待确认" : statusLabel}</em>}
        <ChevronDown size={11} />
      </summary>
      <div className="ai-tool-body">
        {tools.map((event) => (
          <div className="ai-tool-row" key={event.id}>
            <span>{event.status === "running" ? <LoaderCircle className="spin" size={11} /> : <Check size={11} />}{toolNames[event.name] ?? event.name}</span>
            <small>{event.detail}</small>
            {event.result && <details className="ai-tool-result"><summary>查看结果</summary><pre>{event.result.slice(0, 1400)}</pre></details>}
          </div>
        ))}
        {proposal && (
          <div className={`ai-edit-card ${proposalStatus ?? "pending"}`}>
            <div className="ai-edit-title"><WandSparkles size={13} /><strong>文档修改建议</strong><span>{statusLabel}</span></div>
            <p>{proposal.summary}</p>
            {titleDiff && <div className="ai-rename-diff">{titleDiff}</div>}
            {proposalPreview(proposal) && <pre>{proposalPreview(proposal)}</pre>}
            {pending && <div className="ai-edit-actions"><button onClick={onDiscard}>放弃</button><button className="apply" onClick={onApply}><Check size={13} />应用到编辑器</button></div>}
            {proposalStatus === "applied" && <small>内容已进入编辑器，点击顶部“保存”后写入磁盘。</small>}
          </div>
        )}
      </div>
    </details>
  );
}
