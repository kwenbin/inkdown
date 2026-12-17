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
  },
};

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
