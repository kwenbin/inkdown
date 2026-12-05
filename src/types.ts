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

export interface DocumentState {
  path: string | null;
  name: string;
  content: string;
  savedContent: string;
  size: number | null;
  modified: number | null;
}

export type ViewMode = "edit" | "split" | "preview";

export interface ToastState {
  id: number;
  type: "success" | "error" | "info";
  message: string;
}
