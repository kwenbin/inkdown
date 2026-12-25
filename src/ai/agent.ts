import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AiChatMessage,
  AiCompletion,
  AiEditProposal,
  AiImageAttachment,
  AiStreamEvent,
  AiTimelineItem,
  AiToolCall,
  AiToolEvent,
  MarkdownDocument,
  Workspace,
} from "../types";

const SYSTEM_PROMPT = `你是 Inkdown 桌面 Markdown 编辑器中的智能协作助手。
你可以用工具按行精确读取和修改当前文档，行号从 1 开始，与编辑器左侧一致。

工作规则：
1. 先调用 get_document_info 了解结构，再按需 read_lines 或 search_text；不要假设没有读过的内容。
2. 修改必须使用 replace_lines、insert_lines、delete_lines；不要在回复里输出整篇新文档。
3. 只解释、润色建议或回答问题时直接回答，不要修改文档。
4. 多处修改从靠后的行开始，避免行号漂移；每次工具结果都会包含最新总行数。
5. 工具修改的是待确认的工作副本，用户应用后才进入编辑器，保存后才写入磁盘。不要声称已经保存。
6. 可通过 list_workspace_files 和 read_workspace_file 读取用户已经打开的工作区；禁止读取列表之外的文件。
7. 用户要求修改文件名/标题时调用 rename_document，只修改文件名，不改正文；文件名变化同样需要用户应用并保存才写入磁盘。
8. 只有联网开关开启时才有 web_search / web_fetch。实时信息先用 web_search，摘要不足时再用 web_fetch 读取原文；引用时可标注来源链接。
9. 数学公式规则：行内公式严格写成 $...$（定界符内侧不留空格，如 $E=mc^2$）；块级公式写成独立的 $$...$$ 段落，例如单独一行 $$\\sum_{i=1}^{n} a_i$$。公式内使用标准 LaTeX。普通文本里的美元金额不要使用裸 $ 包裹，写成 ¥、人民币或转义 \\$（如 \\$5）；反引号代码块内不解析公式，也不写成代码块。
10. 回答简洁、中文优先，保留用户原有 Markdown 风格与缩进。
11. 用户可能附上图片，请直接结合图片内容回答；看不清时说明，不要编造。
12. 用户要求“增删改”时，应实际调用相应编辑工具，而不只是提供示例。`;

const objectSchema = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false,
});
const integer = (description: string) => ({ type: "integer", description });
const text = (description: string) => ({ type: "string", description });
const tool = (name: string, description: string, parameters: Record<string, unknown>) => ({
  type: "function", function: { name, description, parameters },
});

const BASE_TOOLS = [
  tool("get_document_info", "获取当前文档总行数和标题结构；修改前先调用。", objectSchema({}, [])),
  tool("read_lines", "读取当前文档指定行，包含准确行号；单次最多 300 行。", objectSchema({
    start: integer("起始行，从 1 开始"), end: integer("结束行，包含本行"),
  })),
  tool("search_text", "在当前文档搜索文字，返回命中行号和内容。", objectSchema({ query: text("搜索关键词") })),
  tool("replace_lines", "用新内容替换 start 到 end 行，可替换成多行或空内容。", objectSchema({
    start: integer("起始行"), end: integer("结束行"), content: text("替换内容，多行用 \\n 分隔"),
  })),
  tool("insert_lines", "在 after_line 后插入内容；0 表示文档开头。", objectSchema({
    after_line: integer("插入位置之前的行号，0 为开头"), content: text("插入内容"),
  })),
  tool("delete_lines", "删除 start 到 end 行，包含两端。", objectSchema({
    start: integer("起始行"), end: integer("结束行"),
  })),
  tool("list_workspace_files", "列出用户已添加工作区中的 Markdown 文件。", objectSchema({}, [])),
  tool("read_workspace_file", "读取工作区中某个 Markdown 文件的局部行；路径必须来自 list_workspace_files。", objectSchema({
    path: text("文件的完整路径"), start: integer("起始行"), end: integer("结束行，最多读取 300 行"),
  })),
  tool("rename_document", "修改当前文档的文件名（不是正文里的 # 标题）。只生成改名建议，用户应用并保存后实际重命名磁盘文件。", objectSchema({
    name: text("新文件名，例如「项目说明.md」，不能包含文件夹或路径"),
  })),
];

const WEB_TOOLS = [
  tool("web_search", "联网搜索实时信息、新闻、版本或事实。返回标题、链接与摘要。", objectSchema({
    query: text("搜索关键词"), count: integer("返回条数，1–10，默认 8"),
  }, ["query"])),
  tool("web_fetch", "抓取一个 http/https 网页的正文；优先使用 web_search 返回的链接。", objectSchema({
    url: text("要读取的网页地址"),
  })),
];

export function buildAiTools(webEnabled: boolean) {
  return webEnabled ? [...BASE_TOOLS, ...WEB_TOOLS] : BASE_TOOLS;
}

interface AgentDocument {
  name: string;
  path: string | null;
  content: string;
}

interface RunAgentOptions {
  input: string;
  images?: AiImageAttachment[];
  document: AgentDocument;
  history: AiChatMessage[];
  workspaces: Workspace[];
  thinking: boolean;
  webEnabled: boolean;
  onStatus: (status: string) => void;
  onTool: (event: AiToolEvent) => void;
  onTimeline?: (item: AiTimelineItem) => void;
  onRound?: () => void;
  onDelta?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}

export interface AgentResult {
  reply: string;
  reasoning: string;
  timeline: AiTimelineItem[];
  proposal: AiEditProposal | null;
  tools: AiToolEvent[];
  promptTokens: number;
}

function formatLocalTime(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  return `${date.getFullYear()}年${pad(date.getMonth() + 1)}月${pad(date.getDate())}日 ${weekdays[date.getDay()]} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function streamCompletion(
  messages: ApiMessage[],
  tools: ReturnType<typeof buildAiTools>,
  thinking: boolean,
  onDelta?: (delta: string) => void,
  onReasoning?: (delta: string) => void,
): Promise<AiCompletion> {
  let completion: AiCompletion | null = null;
  const channel = new Channel<AiStreamEvent>();
  channel.onmessage = (event) => {
    if (event.kind === "delta" && event.delta) onDelta?.(event.delta);
    else if (event.kind === "reasoning" && event.reasoning) onReasoning?.(event.reasoning);
    else if (event.kind === "done" && event.completion) completion = event.completion;
  };
  await invoke("ai_completion_stream", { messages, tools, thinking, onEvent: channel });
  if (!completion) throw new Error("AI 流式响应未正常结束。");
  return completion;
}

type ApiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type ApiMessage = {
  role: string;
  content: string | ApiContentPart[];
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
};

export function normalizeDocumentName(raw: string): { name: string } | { error: string } {
  let value = raw.trim().replace(/[\r\n\t]+/g, " ").replace(/[. ]+$/g, "");
  if (!value) return { error: "文件名不能为空。" };
  if (value.length > 100) return { error: "文件名不能超过 100 个字符。" };
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(value)) return { error: "文件名不能包含路径分隔符或 < > : \" | ? * 等字符。" };
  if (!/\.(md|markdown)$/i.test(value)) {
    if (/\.[a-z0-9]{1,10}$/i.test(value)) return { error: "文档只支持 .md 或 .markdown 扩展名。" };
    value += ".md";
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(value)) return { error: "该文件名是 Windows 保留名称。" };
  return { name: value };
}

class WorkingDocument {
  private lines: string[];
  readonly changes: string[] = [];
  title: string;
  titleDirty = false;

  constructor(readonly original: string, title: string) {
    this.lines = original.split("\n");
    this.title = title;
  }

  get content() { return this.lines.join("\n"); }

  rename(raw: string) {
    const normalized = normalizeDocumentName(raw);
    if ("error" in normalized) return normalized.error;
    if (normalized.name === this.title) return `文件名已是「${this.title}」。`;
    this.title = normalized.name;
    this.titleDirty = true;
    const result = `文件名将由「${this.title}」更新。`;
    this.changes.push(result);
    return `已将文件名建议改为「${this.title}」，保存后实际重命名。`;
  }

  info() {
    const headings = this.lines.flatMap((line, index) => {
      const match = /^(#{1,6})\s+(.+)$/.exec(line);
      return match ? [`${index + 1} 行  ${match[1]} ${match[2]}`] : [];
    });
    return `总行数：${this.lines.length}\n标题结构：\n${headings.slice(0, 100).join("\n") || "无"}`;
  }

  read(start: number, end: number) {
    const range = this.validRange(start, end);
    if (typeof range === "string") return range;
    const [from, to] = range;
    if (to - from > 299) return "单次最多读取 300 行，请缩小范围。";
    return this.lines.slice(from - 1, to).map((line, index) => `${from + index}| ${line}`).join("\n");
  }

  search(query: string) {
    const value = query.trim();
    if (!value) return "关键词为空。";
    const hits = this.lines.flatMap((line, index) =>
      line.toLocaleLowerCase().includes(value.toLocaleLowerCase()) ? [`${index + 1}| ${line}`] : [],
    );
    return hits.length ? hits.slice(0, 60).join("\n") : `没有找到「${value}」。`;
  }

  replace(start: number, end: number, content: string) {
    const range = this.validRange(start, end);
    if (typeof range === "string") return range;
    const [from, to] = range;
    this.lines.splice(from - 1, to - from + 1, ...(content ? content.split("\n") : []));
    if (this.lines.length === 0) this.lines = [""];
    const result = `已替换第 ${from}–${to} 行，现在共 ${this.lines.length} 行。`;
    this.changes.push(result);
    return result;
  }

  insert(after: number, content: string) {
    if (!Number.isInteger(after) || after < 0 || after > this.lines.length) {
      return `插入位置无效，应在 0–${this.lines.length} 之间。`;
    }
    const added = content ? content.split("\n") : [];
    this.lines.splice(after, 0, ...added);
    const result = `已在第 ${after} 行后插入 ${added.length} 行，现在共 ${this.lines.length} 行。`;
    this.changes.push(result);
    return result;
  }

  delete(start: number, end: number) {
    const range = this.validRange(start, end);
    if (typeof range === "string") return range;
    const [from, to] = range;
    this.lines.splice(from - 1, to - from + 1);
    if (this.lines.length === 0) this.lines = [""];
    const result = `已删除第 ${from}–${to} 行，现在共 ${this.lines.length} 行。`;
    this.changes.push(result);
    return result;
  }

  private validRange(start: number, end: number): [number, number] | string {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > this.lines.length) {
      return `行范围无效：${start}–${end}；当前有效范围是 1–${this.lines.length}。`;
    }
    return [start, end];
  }
}

function parseArguments(call: AiToolCall): Record<string, unknown> {
  try {
    const value = JSON.parse(call.arguments || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const argInt = (args: Record<string, unknown>, key: string) => Number(args[key]);
const argText = (args: Record<string, unknown>, key: string) => typeof args[key] === "string" ? args[key] : "";

function toolDetail(call: AiToolCall) {
  const args = parseArguments(call);
  if (["read_lines", "replace_lines", "delete_lines"].includes(call.name)) return `第 ${argInt(args, "start")}–${argInt(args, "end")} 行`;
  if (call.name === "insert_lines") return `第 ${argInt(args, "after_line")} 行后`;
  if (call.name === "search_text") return `“${argText(args, "query")}”`;
  if (call.name === "read_workspace_file") return argText(args, "path").split(/[\\/]/).pop() ?? "文件";
  if (call.name === "rename_document") return argText(args, "name");
  if (call.name === "web_search") return `“${argText(args, "query").slice(0, 28)}”`;
  if (call.name === "web_fetch") return argText(args, "url").slice(0, 46);
  return "";
}

function toolStatus(call: AiToolCall) {
  const names: Record<string, string> = {
    get_document_info: "正在查看文档结构…", read_lines: "正在读取文档…", search_text: "正在搜索文档…",
    replace_lines: "正在生成替换建议…", insert_lines: "正在生成插入建议…", delete_lines: "正在生成删除建议…",
    list_workspace_files: "正在查看工作区…", read_workspace_file: "正在读取工作区文件…",
    rename_document: "正在生成文件名修改建议…", web_search: "正在联网搜索…", web_fetch: "正在读取网页…",
  };
  return names[call.name] ?? `正在调用 ${call.name}…`;
}

async function executeTool(call: AiToolCall, draft: WorkingDocument, workspaces: Workspace[]) {
  const args = parseArguments(call);
  switch (call.name) {
    case "get_document_info": return draft.info();
    case "read_lines": return draft.read(argInt(args, "start"), argInt(args, "end"));
    case "search_text": return draft.search(argText(args, "query"));
    case "replace_lines": return draft.replace(argInt(args, "start"), argInt(args, "end"), argText(args, "content"));
    case "insert_lines": return draft.insert(argInt(args, "after_line"), argText(args, "content"));
    case "delete_lines": return draft.delete(argInt(args, "start"), argInt(args, "end"));
    case "rename_document": return draft.rename(argText(args, "name"));
    case "web_search": {
      const query = argText(args, "query").trim();
      if (!query) return "搜索关键词为空。";
      return await invoke<string>("web_search", { query, count: Math.min(10, Math.max(1, argInt(args, "count") || 8)) });
    }
    case "web_fetch": return await invoke<string>("web_fetch", { url: argText(args, "url").trim() });
    case "list_workspace_files": {
      const entries = workspaces.flatMap((workspace) => workspace.files.map((file) => ({
        path: file.path, workspace: workspace.name, relative: [file.parent, file.name].filter(Boolean).join("/"),
      })));
      return entries.length
        ? entries.slice(0, 250).map((file) => `${file.workspace}/${file.relative}\n路径：${file.path}`).join("\n")
        : "工作区中还没有 Markdown 文件。";
    }
    case "read_workspace_file": {
      const path = argText(args, "path");
      const allowed = workspaces.some((workspace) => workspace.files.some((file) => file.path === path));
      if (!allowed) return "该路径不在用户已打开的工作区文件列表中，已拒绝读取。";
      const loaded = await invoke<MarkdownDocument>("read_markdown_file", { path });
      const reader = new WorkingDocument(loaded.content, loaded.name);
      return `文件：${loaded.name}\n${reader.read(argInt(args, "start"), argInt(args, "end"))}`;
    }
    default: return `未知工具：${call.name}`;
  }
}

function changedRegion(before: string, after: string) {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let first = 0;
  while (first < oldLines.length && first < newLines.length && oldLines[first] === newLines[first]) first++;
  let oldLast = oldLines.length - 1;
  let newLast = newLines.length - 1;
  while (oldLast >= first && newLast >= first && oldLines[oldLast] === newLines[newLast]) { oldLast--; newLast--; }
  const oldPart = oldLines.slice(first, oldLast + 1, ).map((line) => `- ${line}`);
  const newPart = newLines.slice(first, newLast + 1).map((line) => `+ ${line}`);
  const startLine = first + 1;
  return {
    summary: `第 ${startLine} 行附近有改动（${oldLines.length} → ${newLines.length} 行）`,
    preview: [...oldPart, ...newPart].slice(0, 16).join("\n"),
  };
}

export function proposalPreview(proposal: AiEditProposal) {
  return changedRegion(proposal.baseContent, proposal.content).preview;
}

export async function runDocumentAgent(options: RunAgentOptions): Promise<AgentResult> {
  const { input, images = [], document, history, workspaces, thinking, webEnabled, onStatus, onTool, onTimeline, onRound, onDelta, onReasoning } = options;
  const draft = new WorkingDocument(document.content, document.name);
  const promptText = `${input}\n\n〔当前文档：${document.name}；路径：${document.path ?? "尚未保存"}；请通过工具读取内容。〕\n〔发送时间：${formatLocalTime(new Date())}〕`;
  const userContent: string | ApiContentPart[] = images.length > 0
    ? [
      { type: "text", text: promptText },
      ...images.map((image) => ({ type: "image_url" as const, image_url: { url: image.dataUrl } })),
    ]
    : promptText;
  const messages: ApiMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.filter((message) => message.content.trim()).slice(-10).map((message) => ({
      role: message.role,
      content: message.role === "user" && message.images?.length
        ? `${message.content}\n\n〔该条历史消息附带了 ${message.images.length} 张图片，历史中不重复上传〕`
        : message.content,
    })),
    { role: "user", content: userContent },
  ];
  const events: AiToolEvent[] = [];
  const timeline: AiTimelineItem[] = [];
  const tools = buildAiTools(webEnabled);
  let promptTokens = 0;
  let reply = "";
  let reasoning = "";

  for (let round = 0; round < 8; round++) {
    onRound?.();
    onStatus(round ? "正在整理修改与回答…" : thinking ? "正在思考…" : "正在生成回答…");
    let roundReasoning = "";
    const collectReasoning = (delta: string) => {
      roundReasoning += delta;
      onReasoning?.(delta);
    };
    const completion = await streamCompletion(messages, tools, thinking, onDelta, collectReasoning);
    promptTokens += completion.promptTokens;
    if (roundReasoning.trim()) {
      reasoning += (reasoning ? "\n\n" : "") + roundReasoning;
      const step: AiTimelineItem = { id: `reason-${round}-${Date.now()}`, type: "reasoning", text: roundReasoning };
      timeline.push(step);
      onTimeline?.(step);
    }
    if (!completion.toolCalls.length) {
      reply = completion.content.trim();
      break;
    }

    messages.push({
      role: "assistant", content: completion.content,
      tool_calls: completion.toolCalls.map((call) => ({
        id: call.id, type: "function", function: { name: call.name, arguments: call.arguments },
      })),
    });

    for (const call of completion.toolCalls) {
      const event: AiToolEvent = {
        id: `${call.id}-${events.length}`, name: call.name, detail: toolDetail(call), status: "running",
      };
      events.push(event);
      const runningStep: AiTimelineItem = { id: `tool-${event.id}`, type: "tool", event };
      timeline.push(runningStep);
      onTool(event);
      onTimeline?.(runningStep);
      onStatus(toolStatus(call));
      let result: string;
      try {
        result = await executeTool(call, draft, workspaces);
      } catch (error) {
        result = `工具执行失败：${error instanceof Error ? error.message : String(error)}`;
      }
      const done = { ...event, status: "done" as const, result };
      events[events.length - 1] = done;
      const doneStep: AiTimelineItem = { id: `tool-${event.id}`, type: "tool", event: done };
      const index = timeline.findIndex((item) => item.id === runningStep.id);
      if (index >= 0) timeline[index] = doneStep;
      onTool(done);
      onTimeline?.(doneStep);
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }

  const contentChanged = draft.content !== document.content;
  const titleChanged = draft.title !== document.name;
  if (!reply) reply = contentChanged || titleChanged ? "修改建议已生成，请检查工具调用中的差异后决定是否应用。" : "已完成文档分析。";
  const summaries = [...draft.changes];
  if (contentChanged) summaries.push(changedRegion(document.content, draft.content).summary);
  const proposal = !contentChanged && !titleChanged ? null : {
    baseContent: document.content,
    content: draft.content,
    baseName: document.name,
    name: draft.title,
    summary: summaries.join("；"),
    changes: draft.changes,
  };
  return { reply, reasoning, timeline, proposal, tools: events, promptTokens };
}
