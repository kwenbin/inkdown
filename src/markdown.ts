import { defaultSchema } from "rehype-sanitize";

export interface TocItem {
  id: string;
  text: string;
  level: number;
  line: number;
}

interface HastNode {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

export const markdownSanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: "",
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), "id", "name"],
    h1: [...(defaultSchema.attributes?.h1 ?? []), "id"],
    h2: [...(defaultSchema.attributes?.h2 ?? []), "id"],
    h3: [...(defaultSchema.attributes?.h3 ?? []), "id"],
    h4: [...(defaultSchema.attributes?.h4 ?? []), "id"],
    h5: [...(defaultSchema.attributes?.h5 ?? []), "id"],
    h6: [...(defaultSchema.attributes?.h6 ?? []), "id"],
    img: [...(defaultSchema.attributes?.img ?? []), "alt", "title", "width", "height"],
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "ink-local-image", "file"],
  },
};

interface MarkdownNode {
  type?: string;
  url?: string;
  value?: string;
  children?: MarkdownNode[];
}

/**
 * Moves local image paths behind an explicit, sanitizer-approved protocol so
 * Windows drive letters are not mistaken for unsafe URL schemes.
 */
export function remarkLocalImages() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (node.type === "image" && typeof node.url === "string" && node.url
        && !/^(https?:|data:|blob:|ink-local-image:)/i.test(node.url)) {
        node.url = `ink-local-image:${encodeURIComponent(node.url)}`;
      }
      if (node.type === "html" && typeof node.value === "string" && /<img\b/i.test(node.value)) {
        node.value = node.value.replace(
          /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi,
          (match, prefix: string, quote: string, rawUrl: string) => {
            const url = rawUrl.trim();
            if (!url || /^(https?:|data:|blob:|ink-local-image:|#)/i.test(url)) return match;
            return `${prefix}${quote}ink-local-image:${encodeURIComponent(url)}${quote}`;
          },
        );
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}

function findClosingSingleDollar(line: string, from: number): number {
  for (let index = from; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\\") { index += 1; continue; }
    if (char !== "$") continue;
    if (line[index + 1] === "$") { index += 1; continue; }
    return index;
  }
  return -1;
}

function normalizeInlineMath(line: string): string {
  let output = "";
  let index = 0;
  while (index < line.length) {
    const char = line[index];
    if (char === "\\" && index + 1 < line.length) {
      output += char + line[index + 1];
      index += 2;
      continue;
    }
    if (char === "`") {
      let run = 1;
      while (line[index + run] === "`") run += 1;
      const marker = "`".repeat(run);
      const close = line.indexOf(marker, index + run);
      if (close >= 0) {
        output += line.slice(index, close + run);
        index = close + run;
        continue;
      }
      output += marker;
      index += run;
      continue;
    }
    if (char === "$" && line[index + 1] === "$") {
      const close = line.indexOf("$$", index + 2);
      if (close >= 0) {
        output += line.slice(index, close + 2);
        index = close + 2;
        continue;
      }
      output += "$$";
      index += 2;
      continue;
    }
    if (char === "$") {
      const next = line[index + 1];
      const openerValid = next !== undefined && !/\s/.test(next) && next !== "$";
      const close = openerValid ? findClosingSingleDollar(line, index + 1) : -1;
      const closerValid = close > index + 1
        && !/\s/.test(line[close - 1])
        && !/\d/.test(line[close + 1] ?? "");
      if (openerValid && closerValid) {
        output += line.slice(index, close + 1);
        index = close + 1;
        continue;
      }
      // A bare dollar that does not form a strict inline formula is literal currency/text.
      output += "\\$";
      index += 1;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

/**
 * Math syntax rule normalizer:
 * - `$...$` only forms inline math when neither edge is whitespace and the closer is not followed by a digit;
 * - `$$...$$` is always block/inline-display math and is left untouched;
 * - code fences and inline code are never modified;
 * - ambiguous lone or currency dollars are escaped so `$5 到 $10` stays literal text;
 * - `\$` always means a literal dollar sign.
 */
export function normalizeMarkdownMath(content: string): string {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const output: string[] = [];
  let fence: { char: string; length: number } | null = null;
  let blockMath = false;
  for (const line of lines) {
    if (fence) {
      output.push(line);
      const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
      if (match && match[1][0] === fence.char && match[1].length >= fence.length) fence = null;
      continue;
    }
    if (blockMath) {
      output.push(line);
      if (line.includes("$$")) blockMath = false;
      continue;
    }
    const fenceStart = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fenceStart) {
      fence = { char: fenceStart[1][0], length: fenceStart[1].length };
      output.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      // Normalize a standalone single-line `$$...$$` into a true display-math block.
      output.push("$$", trimmed.slice(2, -2), "$$");
      continue;
    }
    if (trimmed.startsWith("$$") && line.indexOf("$$", line.indexOf("$$") + 2) < 0) {
      blockMath = true;
      output.push(line);
      continue;
    }
    output.push(normalizeInlineMath(line));
  }
  return output.join("\n");
}

const NBSP = "\u00A0";

function isTableDelimiterLine(line: string) {
  return /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/.test(line);
}

function isStructuralMarkdownLine(rest: string) {
  return /^#{1,6}(?:[ \t]|$)/.test(rest)
    || rest.startsWith(">")
    || /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(rest)
    || /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(rest)
    || rest.startsWith("|")
    || /^<[A-Za-z/!?]/.test(rest)
    || /^\[[^\]]+\]:/.test(rest)
    || rest.startsWith("$$");
}

function protectInlineWhitespace(line: string) {
  let output = "";
  let index = 0;
  while (index < line.length) {
    const char = line[index];
    if (char === "\\" && index + 1 < line.length) {
      output += char + line[index + 1];
      index += 2;
      continue;
    }
    if (char === "`") {
      let run = 1;
      while (line[index + run] === "`") run += 1;
      const marker = "`".repeat(run);
      const close = line.indexOf(marker, index + run);
      if (close >= 0) {
        output += line.slice(index, close + run);
        index = close + run;
        continue;
      }
      output += marker;
      index += run;
      continue;
    }
    if (char === "$") {
      if (line[index + 1] === "$") {
        const close = line.indexOf("$$", index + 2);
        if (close >= 0) {
          output += line.slice(index, close + 2);
          index = close + 2;
          continue;
        }
        output += "$$";
        index += 2;
        continue;
      }
      const close = findClosingSingleDollar(line, index + 1);
      if (close > index + 1) {
        output += line.slice(index, close + 1);
        index = close + 1;
        continue;
      }
      output += char;
      index += 1;
      continue;
    }
    if (char === "<") {
      const close = line.indexOf(">", index + 1);
      if (close > index) {
        output += line.slice(index, close + 1);
        index = close + 1;
        continue;
      }
    }
    if (char === "]" && line[index + 1] === "(") {
      let depth = 0;
      let cursor = index + 1;
      while (cursor < line.length) {
        const current = line[cursor];
        if (current === "\\") {
          cursor += 2;
          continue;
        }
        if (current === "(") depth += 1;
        else if (current === ")") {
          depth -= 1;
          if (depth === 0) {
            cursor += 1;
            break;
          }
        }
        cursor += 1;
      }
      output += line.slice(index, cursor);
      index = cursor;
      continue;
    }
    if (char === " ") {
      let end = index;
      while (line[end] === " ") end += 1;
      const count = end - index;
      if (count >= 2) {
        output += NBSP.repeat(count);
        index = end;
        continue;
      }
      output += char;
      index += 1;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

/**
 * Makes meaningful spaces visible in preview without touching the saved file:
 * - leading spaces on plain paragraph lines (up to 3, or lazy continuation lines) become NBSP
 *   so Markdown does not treat them as insignificant indentation;
 * - runs of two or more spaces inside normal text become NBSP so HTML does not collapse them;
 * - fenced code, indented code, inline code, math, HTML tags, link destinations and structural
 *   Markdown lines (lists, quotes, headings, tables, fences) are left untouched.
 */
export function preserveMarkdownWhitespace(markdown: string) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const output: string[] = [];
  let fence: { char: string; length: number } | null = null;
  let blockMath = false;
  let previousKind: "blank" | "paragraph" | "other" = "other";

  for (const line of lines) {
    if (fence) {
      output.push(line);
      const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
      if (match && match[1][0] === fence.char && match[1].length >= fence.length) fence = null;
      previousKind = "other";
      continue;
    }
    if (blockMath) {
      output.push(line);
      if (line.includes("$$")) blockMath = false;
      previousKind = "other";
      continue;
    }
    const fenceStart = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fenceStart) {
      fence = { char: fenceStart[1][0], length: fenceStart[1].length };
      output.push(line);
      previousKind = "other";
      continue;
    }
    if (!line.trim()) {
      output.push(line);
      previousKind = "blank";
      continue;
    }
    if (line.trim().startsWith("$$") && line.indexOf("$$", line.indexOf("$$") + 2) < 0) {
      blockMath = true;
      output.push(line);
      previousKind = "other";
      continue;
    }
    if (isTableDelimiterLine(line)) {
      output.push(line);
      previousKind = "other";
      continue;
    }
    const leading = line.match(/^ +/)?.[0].length ?? 0;
    const rest = line.slice(leading);
    if (leading >= 4 && previousKind !== "paragraph") {
      output.push(line);
      previousKind = "other";
      continue;
    }
    if (isStructuralMarkdownLine(rest)) {
      output.push(line);
      previousKind = "other";
      continue;
    }
    output.push(`${NBSP.repeat(leading)}${protectInlineWhitespace(rest)}`);
    previousKind = "paragraph";
  }
  return output.join("\n");
}

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/\\([\\`*{}[\]()#+\-.!_>~|])/g, "$1")
    .replace(/[*~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifyHeading(text: string): string {
  return (
    text
      .trim()
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
      .replace(/\s+/g, "-") || "section"
  );
}

export function extractHeadings(markdown: string): TocItem[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const headings: TocItem[] = [];
  const slugCounts = new Map<string, number>();
  let fence: { char: string; length: number } | null = null;
  let startLine = 0;

  if (lines[0]?.trim() === "---") {
    const closing = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (closing > 0) startLine = closing + 1;
  }

  for (let index = startLine; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) {
        fence = { char: marker[0], length: marker.length };
      } else if (marker[0] === fence.char && marker.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fence) continue;

    const headingMatch = line.match(/^[ ]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
    if (!headingMatch) continue;

    const text = stripInlineMarkdown(headingMatch[2]);
    if (!text) continue;

    const base = slugifyHeading(text);
    const count = slugCounts.get(base) ?? 0;
    slugCounts.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    headings.push({ id, text, level: headingMatch[1].length, line: index + 1 });
  }

  return headings;
}

function collectNodeText(node: HastNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (!node.children) return "";
  return node.children.map(collectNodeText).join("");
}

function walkElements(node: HastNode, visit: (node: HastNode) => void) {
  if (node.type === "element") visit(node);
  for (const child of node.children ?? []) walkElements(child, visit);
}

/**
 * Adds stable, GitHub-style IDs to Markdown headings before React renders them.
 * Explicit raw anchors such as `<a id="overview"></a>` keep their original ID.
 */
export function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const existingIds = new Set<string>();
    walkElements(tree, (node) => {
      const id = node.properties?.id;
      if (typeof id === "string" && id) existingIds.add(id);
    });

    const assignedSlugs = new Set<string>();
    walkElements(tree, (node) => {
      if (!node.tagName || !/^h[1-6]$/.test(node.tagName)) return;
      if (typeof node.properties?.id === "string" && node.properties.id) return;

      const text = collectNodeText(node);
      const base = slugifyHeading(text);
      let slug = base;
      let suffix = 1;
      while (assignedSlugs.has(slug)) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      assignedSlugs.add(slug);

      if (!existingIds.has(slug)) {
        node.properties = { ...node.properties, id: slug };
      }
    });
  };
}
