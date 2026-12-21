import { invoke } from "@tauri-apps/api/core";
import type {
  AiChatMessage,
  AiCompletion,
  AiEditProposal,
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
7. 回答简洁、中文优先，保留用户原有 Markdown 风格和缩进。
8. 用户要求“增删改”时，应实际调用相应编辑工具，而不只是提供示例。`;

const objectSchema = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false,
});
const integer = (description: string) => ({ type: "integer", description });
const text = (description: string) => ({ type: "string", description });
const tool = (name: string, description: string, parameters: Record<string, unknown>) => ({
  type: "function", function: { name, description, parameters },
});

export const AI_TOOLS = [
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
];

interface AgentDocument {
  name: string;
  path: string | null;
  content: string;
}

interface RunAgentOptions {
  input: string;
  document: AgentDocument;
  history: AiChatMessage[];
  workspaces: Workspace[];
  onStatus: (status: string) => void;
  onTool: (event: AiToolEvent) => void;
}

export interface AgentResult {
  reply: string;
  proposal: AiEditProposal | null;
  tools: AiToolEvent[];
  promptTokens: number;
}

type ApiMessage = {
  role: string;
  content: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
};

class WorkingDocument {
  private lines: string[];
  readonly changes: string[] = [];

  constructor(readonly original: string) {
    this.lines = original.split("\n");
  }

  get content() { return this.lines.join("\n"); }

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
  return "";
}

function toolStatus(call: AiToolCall) {
  const names: Record<string, string> = {
    get_document_info: "正在查看文档结构…", read_lines: "正在读取文档…", search_text: "正在搜索文档…",
    replace_lines: "正在生成替换建议…", insert_lines: "正在生成插入建议…", delete_lines: "正在生成删除建议…",
    list_workspace_files: "正在查看工作区…", read_workspace_file: "正在读取工作区文件…",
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
      const reader = new WorkingDocument(loaded.content);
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
  const { input, document, history, workspaces, onStatus, onTool } = options;
  const draft = new WorkingDocument(document.content);
  const messages: ApiMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.filter((message) => message.content.trim()).slice(-10).map((message) => ({ role: message.role, content: message.content })),
    { role: "user", content: `${input}\n\n〔当前文档：${document.name}；路径：${document.path ?? "尚未保存"}；请通过工具读取内容。〕` },
  ];
  const events: AiToolEvent[] = [];
  let promptTokens = 0;
  let reply = "";

  for (let round = 0; round < 8; round++) {
    onStatus(round ? "正在整理修改与回答…" : "正在思考…");
    const completion = await invoke<AiCompletion>("ai_completion", { messages, tools: AI_TOOLS });
    promptTokens += completion.promptTokens;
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
      onTool(event);
      onStatus(toolStatus(call));
      let result: string;
      try {
        result = await executeTool(call, draft, workspaces);
      } catch (error) {
        result = `工具执行失败：${error instanceof Error ? error.message : String(error)}`;
      }
      const done = { ...event, status: "done" as const, result };
      events[events.length - 1] = done;
      onTool(done);
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }

  if (!reply) reply = draft.changes.length ? "修改建议已生成，请检查差异后决定是否应用。" : "已完成文档分析。";
  const proposal = draft.content === document.content ? null : {
    baseContent: document.content,
    content: draft.content,
    baseName: document.name,
    name: document.name,
    summary: [...draft.changes, changedRegion(document.content, draft.content).summary].join("；"),
    changes: draft.changes,
  };
  return { reply, proposal, tools: events, promptTokens };
}
