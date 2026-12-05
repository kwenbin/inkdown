import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { search } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "#ffffff",
    color: "#303239",
    fontSize: "15px",
  },
  ".cm-content": {
    padding: "28px 28px 40vh",
    caretColor: "#d26743",
    maxWidth: "920px",
  },
  ".cm-scroller": {
    fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
    lineHeight: "1.85",
    overflowX: "hidden",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "#d26743",
    borderLeftWidth: "2px",
  },
  ".cm-gutters": {
    backgroundColor: "#ffffff",
    color: "#b4b4ae",
    border: "none",
    padding: "0 4px 0 14px",
  },
  ".cm-gutterElement": {
    lineHeight: "1.85",
  },
  ".cm-activeLine": {
    backgroundColor: "transparent",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "#faf9f6",
    color: "#8a8b86",
  },
  ".cm-selectionBackground": {
    background: "#efbda3 !important",
  },
  "&.cm-focused .cm-selectionBackground": {
    background: "#efbda3 !important",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    background: "#efbda3 !important",
  },
  ".cm-content::selection, .cm-content ::selection, .cm-line::selection, .cm-line ::selection": {
    background: "#efbda3 !important",
    color: "inherit",
  },
  ".cm-selectionMatch": {
    backgroundColor: "transparent",
  },
  ".cm-panels": {
    backgroundColor: "#f7f7f4",
    color: "#34363c",
    borderBottom: "1px solid #e9e8e3",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "1px solid #e6e5df",
  },
  ".cm-searchMatch": {
    backgroundColor: "#ffe3a8",
    outline: "1px solid #f0cf81",
  },
  ".cm-searchMatch-selected": {
    backgroundColor: "#f3c883",
  },
  ".cm-tooltip": {
    backgroundColor: "#ffffff",
    border: "1px solid #e5e4de",
  },
});

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "#c45c37", fontWeight: "700" },
  { tag: tags.strong, color: "#202228", fontWeight: "700" },
  { tag: tags.emphasis, color: "#6c4e8d", fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "#868780" },
  { tag: tags.link, color: "#3478a7" },
  { tag: tags.url, color: "#7c8f9b" },
  { tag: tags.monospace, color: "#b34e39", backgroundColor: "#f7f2ed" },
  { tag: tags.quote, color: "#767970", fontStyle: "italic" },
  { tag: tags.comment, color: "#989b93", fontStyle: "italic" },
  { tag: tags.processingInstruction, color: "#8f7a4f" },
  { tag: tags.labelName, color: "#bc643f" },
  { tag: tags.contentSeparator, color: "#a1a39c" },
  { tag: tags.keyword, color: "#89549d" },
  { tag: tags.string, color: "#477c58" },
  { tag: tags.number, color: "#b06442" },
  { tag: tags.bool, color: "#89549d" },
  { tag: tags.function(tags.variableName), color: "#376f98" },
]);

export const editorExtensions: Extension[] = [
  markdown(),
  syntaxHighlighting(markdownHighlight),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ "aria-label": "Markdown 编辑器" }),
  search({ top: true }),
  editorTheme,
];
