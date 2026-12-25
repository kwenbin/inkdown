export interface MarkdownDocument {
  path: string;
  name: string;
  content: string;
  size: number;
  modified: number | null;
}

export interface FileMetadata {
  path: string;
  name: string;
  size: number;
  modified: number | null;
}

export interface FileEntry {
  path: string;
  name: string;
  parent: string;
  size: number;
  modified: number | null;
}

export interface FolderContents {
  path: string;
  name: string;
  files: FileEntry[];
  truncated: boolean;
}

export interface Workspace {
  path: string;
  name: string;
  files: FileEntry[];
  truncated: boolean;
}

export interface WorkspaceRef {
  path: string;
  name: string;
}

export interface WorkspaceState {
  workspaces: WorkspaceRef[];
  activeWorkspacePath: string | null;
}

export interface DocumentState {
  id: string;
  path: string | null;
  name: string;
  savedName: string;
  content: string;
  savedContent: string;
  size: number | null;
  modified: number | null;
}

export type ViewMode = "edit" | "split" | "preview" | "reading";

export type Notify = (message: string, type?: "success" | "error" | "info") => void;

export interface LocalImageAsset {
  path: string;
  name: string;
  mime: string;
  dataUrl: string;
  bytes: number;
}

export interface ToastState {
  id: number;
  type: "success" | "error" | "info";
  message: string;
}

export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AppSettings {
  providers: AiProvider[];
  activeProviderId: string | null;
  confirmAiEdits: boolean;
  fontScale: number;
  maxVersions: number;
  aiPanelOpen: boolean;
  aiFloating: boolean;
  aiFloatingPosition: { x: number; y: number } | null;
  aiFloatingSize: { width: number; height: number } | null;
  webSearchKey: string;
}

export interface DocumentVersion {
  id: string;
  documentPath: string;
  name: string;
  content: string;
  createdAt: number;
  source: string;
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AiCompletion {
  content: string;
  toolCalls: AiToolCall[];
  promptTokens: number;
}

export interface AiStreamEvent {
  kind: "delta" | "reasoning" | "done";
  delta?: string;
  reasoning?: string;
  completion?: AiCompletion;
}

export interface AiToolEvent {
  id: string;
  name: string;
  detail: string;
  status: "running" | "done" | "failed";
  result?: string;
}

export interface AiEditProposal {
  baseContent: string;
  content: string;
  baseName: string;
  name: string;
  summary: string;
  changes: string[];
}

export type AiTimelineItem =
  | { id: string; type: "reasoning"; text: string }
  | { id: string; type: "tool"; event: AiToolEvent };

export interface AiImageAttachment {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: AiImageAttachment[];
  reasoning?: string;
  timeline?: AiTimelineItem[];
  tools?: AiToolEvent[];
  proposal?: AiEditProposal | null;
  proposalStatus?: "pending" | "applied" | "discarded";
  promptTokens?: number;
}
