import {
  Bot, Check, ChevronRight, FileText, LoaderCircle, Plus, Search, Send, Settings2,
  Sparkles, Trash2, WandSparkles, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  onClose: () => void;
  onOpenSettings: () => void;
  onApplyProposal: (proposal: AiEditProposal) => Promise<boolean>;
  onInsertAnswer: (content: string) => void;
}

const newId = () => crypto.randomUUID();
const toolNames: Record<string, string> = {
  get_document_info: "文档结构", read_lines: "读取行", search_text: "全文搜索",
  replace_lines: "替换行", insert_lines: "插入行", delete_lines: "删除行",
  list_workspace_files: "工作区文件", read_workspace_file: "读取文件",
};

export function AiPanel({ visible, document, workspaces, settings, onClose, onOpenSettings, onApplyProposal, onInsertAnswer }: AiPanelProps) {
  const [sessions, setSessions] = useState<Record<string, AiChatMessage[]>>({});
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [liveTools, setLiveTools] = useState<AiToolEvent[]>([]);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const key = document?.path ?? (document ? "untitled" : "none");
  const messages = sessions[key] ?? [];
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0];

  const setMessages = (update: AiChatMessage[] | ((current: AiChatMessage[]) => AiChatMessage[])) => {
    setSessions((current) => ({ ...current, [key]: typeof update === "function" ? update(current[key] ?? []) : update }));
  };
  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, liveTools.length, running, key, visible]);
  useEffect(() => { setError(""); setLiveTools([]); setStatus(""); }, [key]);

  const updateMessage = (id: string, patch: Partial<AiChatMessage>) => {
    setMessages((current) => current.map((message) => message.id === id ? { ...message, ...patch } : message));
  };
  const apply = async (messageId: string, proposal: AiEditProposal) => {
    if (await onApplyProposal(proposal)) updateMessage(messageId, { proposalStatus: "applied" });
  };
  const send = async (preset?: string) => {
    const value = (preset ?? input).trim();
    if (!value || running || !document) return;
    if (!provider) { setError("请先在设置中添加 AI 服务。"); return; }
    const userMessage: AiChatMessage = { id: newId(), role: "user", content: value };
    const history = messages;
    setMessages((current) => [...current, userMessage]);
    setInput(""); setRunning(true); setError(""); setLiveTools([]); setStatus("正在连接 AI 服务…");
    try {
      const result = await runDocumentAgent({
        input: value, document: { name: document.name, path: document.path, content: document.content },
        history, workspaces, onStatus: setStatus,
        onTool: (event) => setLiveTools((current) => {
          const index = current.findIndex((item) => item.id === event.id);
          return index < 0 ? [...current, event] : current.map((item) => item.id === event.id ? event : item);
        }),
      });
      const assistantId = newId();
      let proposalStatus: AiChatMessage["proposalStatus"] = result.proposal ? "pending" : undefined;
      if (result.proposal && !settings.confirmAiEdits && await onApplyProposal(result.proposal)) proposalStatus = "applied";
      setMessages((current) => [...current, {
        id: assistantId, role: "assistant", content: result.reply, tools: result.tools,
        proposal: result.proposal, proposalStatus, promptTokens: result.promptTokens,
      }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setRunning(false); setStatus(""); }
  };
  const copy = async (message: AiChatMessage) => {
    await navigator.clipboard.writeText(message.content);
    setCopied(message.id);
    window.setTimeout(() => setCopied(null), 1500);
  };

  return (
    <aside className={`ai-panel ${visible ? "open" : ""}`} aria-hidden={!visible}>
      <header className="ai-panel-header">
        <div className="ai-avatar"><Sparkles size={18} /></div>
        <div><h2>智能协作</h2><span>{provider ? `${provider.name} · ${provider.model}` : "尚未配置 AI"}</span></div>
        <button className="icon-button" onClick={onOpenSettings} title="AI 设置"><Settings2 size={16} /></button>
        <button className="icon-button" onClick={onClose} title="关闭 AI 面板" aria-label="关闭 AI 面板"><X size={17} /></button>
      </header>
      <div className="ai-context-bar">
        <FileText size={13} /><span>{document?.name ?? "没有打开的文档"}</span>
        {document && <i>{document.content.split("\n").length} 行</i>}
        {messages.length > 0 && <button onClick={() => setMessages([])} title="清空当前对话"><Trash2 size={13} /></button>}
      </div>

      <div className="ai-messages">
        {!document ? (
          <div className="ai-empty"><Bot size={34} /><h3>打开一篇文档开始协作</h3><p>AI 可以分析当前文档，也能读取你已添加的工作区。</p></div>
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
              {message.role === "assistant" && <div className="ai-message-label"><Bot size={13} /> Inkdown AI</div>}
              <div className="ai-message-content"><MarkdownPreview content={message.content} /></div>
              {message.tools && message.tools.length > 0 && <ToolTrace tools={message.tools} />}
              {message.proposal && (
                <div className={`ai-edit-card ${message.proposalStatus ?? "pending"}`}>
                  <div className="ai-edit-title"><WandSparkles size={14} /><strong>文档修改建议</strong><span>{message.proposalStatus === "applied" ? "已应用" : message.proposalStatus === "discarded" ? "已放弃" : "待确认"}</span></div>
                  <p>{message.proposal.summary}</p>
                  <pre>{proposalPreview(message.proposal) || "（无可见文本差异）"}</pre>
                  {message.proposalStatus === "pending" && <div className="ai-edit-actions"><button onClick={() => updateMessage(message.id, { proposalStatus: "discarded" })}>放弃</button><button className="apply" onClick={() => void apply(message.id, message.proposal!)}><Check size={13} />应用到编辑器</button></div>}
                  {message.proposalStatus === "applied" && <small>内容已进入编辑器，点击顶部“保存”后写入磁盘。</small>}
                </div>
              )}
              {message.role === "assistant" && <div className="ai-message-actions"><button onClick={() => void copy(message)}>{copied === message.id ? <Check size={12} /> : <FileText size={12} />}{copied === message.id ? "已复制" : "复制"}</button><button onClick={() => onInsertAnswer(message.content)}><Plus size={12} />加入正文</button>{message.promptTokens ? <span>{message.promptTokens} tokens</span> : null}</div>}
            </article>
          ))
        )}
        {running && <div className="ai-running"><div className="ai-running-status"><LoaderCircle className="spin" size={15} /><span>{status || "正在处理…"}</span></div>{liveTools.length > 0 && <ToolTrace tools={liveTools} open />}</div>}
        {error && <div className="ai-error"><span>{error}</span>{!provider && <button onClick={onOpenSettings}>打开设置</button>}</div>}
        <div ref={bottomRef} />
      </div>

      <div className="ai-composer">
        <textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); }
        }} placeholder={document ? "让 AI 阅读、总结或精确修改…" : "请先打开文档"} disabled={!document || running} rows={3} />
        <div className="ai-composer-bottom"><span><Search size={12} />按需读取 · 精确到行</span><button onClick={() => void send()} disabled={!input.trim() || running || !document} title="发送 (Enter)"><Send size={15} /></button></div>
      </div>
      <footer className="ai-panel-footer">AI 可能出错，请检查修改差异；磁盘文件需手动保存。</footer>
    </aside>
  );
}

function ToolTrace({ tools, open = false }: { tools: AiToolEvent[]; open?: boolean }) {
  return <details className="ai-tool-trace" open={open}><summary><Search size={12} />{tools.length} 次工具调用</summary><div>{tools.map((event) => <div className="ai-tool-row" key={event.id}><span>{event.status === "running" ? <LoaderCircle className="spin" size={11} /> : <Check size={11} />}{toolNames[event.name] ?? event.name}</span><small>{event.detail}</small>{event.result && <pre>{event.result.slice(0, 500)}</pre>}</div>)}</div></details>;
}
