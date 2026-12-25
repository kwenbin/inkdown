import type { EditorView } from "@codemirror/view";

export type MarkdownCommand =
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "strike"
  | "quote"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "taskListDone"
  | "inlineCode"
  | "codeBlock"
  | "link"
  | "image"
  | "table"
  | "hr";

function finish(view: EditorView) {
  view.focus();
}

function replaceSelection(
  view: EditorView,
  text: string,
  selectionStart = text.length,
  selectionEnd = selectionStart,
) {
  const range = view.state.selection.main;
  const from = range.from;
  view.dispatch({
    changes: { from, to: range.to, insert: text },
    selection: {
      anchor: from + selectionStart,
      head: from + selectionEnd,
    },
    scrollIntoView: true,
    userEvent: "input",
  });
  finish(view);
}

function insertBlock(
  view: EditorView,
  block: string,
  selectStart?: number,
  selectEnd = selectStart,
) {
  const { state } = view;
  const range = state.selection.main;
  const before = state.sliceDoc(0, range.from);
  const after = state.sliceDoc(range.to);
  const leading = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
  const trailing = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
  const text = `${leading}${block}${trailing}`;
  const start = selectStart === undefined ? text.length : leading.length + selectStart;
  const end =
    selectStart === undefined
      ? start
      : leading.length + (selectEnd ?? selectStart);
  replaceSelection(view, text, start, end);
}

function toggleWrap(view: EditorView, before: string, after = before) {
  const { state } = view;
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const marker = before[0];

  if (
    selected.length >= before.length + after.length &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  ) {
    replaceSelection(
      view,
      selected.slice(before.length, selected.length - after.length),
    );
    return;
  }

  const beforeMarker = state.sliceDoc(Math.max(0, range.from - before.length), range.from);
  const afterMarker = state.sliceDoc(range.to, Math.min(state.doc.length, range.to + after.length));
  const outerBefore = state.sliceDoc(Math.max(0, range.from - before.length - 1), Math.max(0, range.from - before.length));
  const outerAfter = state.sliceDoc(
    Math.min(state.doc.length, range.to + after.length),
    Math.min(state.doc.length, range.to + after.length + 1),
  );
  const wrappedFromOutside =
    beforeMarker === before &&
    afterMarker === after &&
    outerBefore !== marker &&
    outerAfter !== marker;

  if (wrappedFromOutside) {
    const from = range.from - before.length;
    const to = range.to + after.length;
    view.dispatch({
      changes: [
        { from, to: range.from, insert: "" },
        { from: range.to, to, insert: "" },
      ],
      selection: {
        anchor: range.from - before.length,
        head: range.to - before.length,
      },
      scrollIntoView: true,
      userEvent: "input",
    });
    finish(view);
    return;
  }

  replaceSelection(
    view,
    `${before}${selected}${after}`,
    before.length,
    before.length + selected.length,
  );
}

function updateSelectedLines(view: EditorView, transform: (lineText: string, index: number) => string) {
  const { state } = view;
  const range = state.selection.main;
  const firstLine = state.doc.lineAt(range.from).number;
  let lastLine = state.doc.lineAt(range.to).number;
  if (range.to > range.from && state.doc.lineAt(range.to).from === range.to) {
    lastLine -= 1;
  }

  const selectedCount = lastLine - firstLine + 1;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    if (selectedCount > 1 && !line.text.trim()) continue;
    const next = transform(line.text, lineNumber - firstLine);
    if (next !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: next });
    }
  }

  if (changes.length === 0) {
    finish(view);
    return;
  }

  view.dispatch({ changes, scrollIntoView: true, userEvent: "input" });
  finish(view);
}

function applyHeading(view: EditorView, level: number) {
  updateSelectedLines(view, (text) => {
    const match = text.match(/^[ ]{0,3}(#{1,6})[ \t]+(.*)$/);
    const existingLevel = match ? match[1].length : 0;
    const content = match ? match[2] : text;

    if (level === 0) return content;
    if (existingLevel === level) return content;
    return `${"#".repeat(level)} ${content}`;
  });
}

type TaskMarkerState = "none" | "todo" | "done";

function splitListLine(text: string): {
  indent: string;
  content: string;
  ordered: boolean;
  bullet: boolean;
  task: TaskMarkerState;
} {
  const indent = text.match(/^\s*/)?.[0] ?? "";
  const body = text.slice(indent.length);
  const taskMatch = body.match(/^[-*+]\s+\[([ xX])\]\s+/);
  const task: TaskMarkerState = taskMatch ? (taskMatch[1].toLowerCase() === "x" ? "done" : "todo") : "none";
  const bullet = /^[-*+]\s+/.test(body) && task === "none";
  const ordered = /^\d+[.)]\s+/.test(body);
  const content = body.replace(/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, "");
  return { indent, content, ordered, bullet, task };
}

function applyList(view: EditorView, kind: "bullet" | "ordered" | "task" | "taskDone") {
  updateSelectedLines(view, (text, index) => {
    const { indent, content, ordered, bullet, task } = splitListLine(text);

    if (kind === "bullet") {
      if (bullet || task !== "none") return `${indent}${content}`;
      return `${indent}- ${content}`;
    }
    if (kind === "task") {
      if (task === "todo") return `${indent}${content}`;
      return `${indent}- [ ] ${content}`;
    }
    if (kind === "taskDone") {
      if (task === "done") return `${indent}${content}`;
      return `${indent}- [x] ${content}`;
    }
    if (ordered) return `${indent}${content}`;
    return `${indent}${index + 1}. ${content}`;
  });
}

export function insertMarkdownBlock(view: EditorView, markdown: string) {
  const { state } = view;
  const range = state.selection.main;
  const before = state.sliceDoc(0, range.from);
  const after = state.sliceDoc(range.to);
  const leading = !before
    ? ""
    : before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const trailing = !after
    ? ""
    : after.startsWith("\n\n")
      ? ""
      : after.startsWith("\n")
        ? "\n"
        : "\n\n";
  const text = `${leading}${markdown}${trailing}`;
  replaceSelection(view, text, text.length, text.length);
}

function applyQuote(view: EditorView) {
  updateSelectedLines(view, (text) => {
    if (/^>\s?/.test(text)) return text.replace(/^>\s?/, "");
    return `> ${text}`;
  });
}

export function applyMarkdownCommand(view: EditorView, command: MarkdownCommand) {
  switch (command) {
    case "paragraph":
      applyHeading(view, 0);
      break;
    case "h1":
      applyHeading(view, 1);
      break;
    case "h2":
      applyHeading(view, 2);
      break;
    case "h3":
      applyHeading(view, 3);
      break;
    case "bold":
      toggleWrap(view, "**");
      break;
    case "italic":
      toggleWrap(view, "*");
      break;
    case "strike":
      toggleWrap(view, "~~");
      break;
    case "inlineCode":
      toggleWrap(view, "`");
      break;
    case "quote":
      applyQuote(view);
      break;
    case "bulletList":
      applyList(view, "bullet");
      break;
    case "orderedList":
      applyList(view, "ordered");
      break;
    case "taskList":
      applyList(view, "task");
      break;
    case "taskListDone":
      applyList(view, "taskDone");
      break;
    case "codeBlock": {
      const range = view.state.selection.main;
      const selected = view.state.sliceDoc(range.from, range.to).replace(/\n$/, "");
      const body = selected || "在这里输入代码";
      const block = `\`\`\`\n${body}\n\`\`\``;
      insertBlock(view, block, 4, 4 + body.length);
      break;
    }
    case "link": {
      const range = view.state.selection.main;
      const selected = view.state.sliceDoc(range.from, range.to) || "链接文字";
      const text = `[${selected}](https://)`;
      const urlStart = 1 + selected.length + 2;
      replaceSelection(view, text, urlStart, urlStart + "https://".length);
      break;
    }
    case "image": {
      const range = view.state.selection.main;
      const selected = view.state.sliceDoc(range.from, range.to) || "图片描述";
      const text = `![${selected}](图片地址)`;
      const urlStart = 2 + selected.length + 2;
      replaceSelection(view, text, urlStart, urlStart + "图片地址".length);
      break;
    }
    case "table": {
      const table = "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |";
      const start = table.indexOf("列 1");
      insertBlock(view, table, start, start + "列 1".length);
      break;
    }
    case "hr":
      insertBlock(view, "---");
      break;
  }
}

function escapeHtmlAttribute(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildImageMarkdown(alt: string, source: string, width?: number | null) {
  const cleanAlt = alt.replace(/[\r\n]+/g, " ").trim();
  let target = source.trim();
  if (/^[A-Za-z]:\\/.test(target) || target.startsWith("\\\\")) target = target.replace(/\\/g, "/");
  if (width && Number.isFinite(width) && width > 0) {
    const safeSrc = target.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<img src="${safeSrc}" alt="${escapeHtmlAttribute(cleanAlt)}" width="${Math.round(width)}" />`;
  }
  const escapedAlt = cleanAlt.replace(/([\\\[\]])/g, "\\$1");
  if (target && !(target.startsWith("<") && target.endsWith(">")) && /[\s()<>]/.test(target)) {
    target = `<${target.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
  }
  return `![${escapedAlt}](${target})`;
}

export function insertImageMarkdown(view: EditorView, alt: string, source: string, width?: number | null) {
  insertMarkdownBlock(view, buildImageMarkdown(alt, source, width));
}
