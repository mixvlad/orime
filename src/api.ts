export interface FileStats {
  tasksOpen: number;
  tasksDone: number;
  inboxCount?: number;
}

export interface TreeNode {
  type: "folder" | "file";
  name: string;
  path: string;
  children?: TreeNode[];
  frontmatter?: Record<string, unknown>;
  mtime?: number;
  stats?: FileStats;
  headings?: string[];
}

export interface GitStatus {
  enabled: boolean;
  dirty: number;
  hasRemote: boolean;
  lastCommit: string | null;
}

export interface NoteFile {
  path: string;
  name: string;
  frontmatter: Record<string, unknown>;
  content: string;
  mtime: number;
}

export interface TaskSubItem {
  lineIndex: number;
  rawLine: string;
  checked: boolean;
  text: string;
}

export interface TaskImage {
  alt: string;
  url: string;
}

export interface AggregatedTask {
  id: string;
  filePath: string;
  fileName: string;
  fileIcon: string;
  area: string;
  section: string;
  lineIndex: number;
  endLineIndex: number;
  rawLine: string;
  marker: string;
  checked: boolean;
  title: string;
  when: string | null;
  evening: boolean;
  someday: boolean;
  implicitSomeday: boolean;
  deadline: string | null;
  tags: string[];
  subtasks: TaskSubItem[];
  noteLines: string[];
  images: TaskImage[];
}

export interface SearchHit {
  name: string;
  path: string;
  score: number;
  snippet: string;
  frontmatter: Record<string, unknown>;
  inArchive?: boolean;
  matchedHeading?: string;
}

export async function fetchTree(): Promise<{
  root: string;
  tree: TreeNode[];
  git: GitStatus;
  folderIcons: Record<string, string>;
}> {
  const res = await fetch("/api/tree");
  if (!res.ok) throw new Error("Failed to load tree");
  return res.json();
}

export async function setFolderIcon(
  path: string,
  icon: string
): Promise<{ ok: boolean; folderIcons: Record<string, string> }> {
  const res = await fetch("/api/folder-icon", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, icon }),
  });
  if (!res.ok) throw new Error("Failed to set folder icon");
  return res.json();
}

export async function archiveDoneTasks(
  path: string,
  content?: string,
  frontmatter?: Record<string, unknown>,
  locale: "en" | "ru" = "en"
): Promise<{
  ok: boolean;
  movedCount: number;
  targetPath?: string;
  monthKey?: string;
  content?: string;
  frontmatter?: Record<string, unknown>;
  mtime?: number;
}> {
  const payload: Record<string, unknown> = { path, locale };
  if (typeof content === "string") payload.content = content;
  if (frontmatter) payload.frontmatter = frontmatter;
  const res = await fetch("/api/archive-done", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to archive completed tasks");
  }
  return res.json();
}

export async function fetchNote(path: string): Promise<NoteFile> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`);
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  return res.json();
}

export async function saveNote(
  path: string,
  content: string,
  frontmatter: Record<string, unknown>
): Promise<{ ok: boolean; path: string; mtime: number }> {
  const res = await fetch("/api/file", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, content, frontmatter }),
  });
  if (!res.ok) throw new Error("Failed to save note");
  return res.json();
}

export async function createNote(
  folder: string,
  title: string,
  frontmatter?: Record<string, unknown>,
  content = ""
): Promise<{ ok: boolean; path: string }> {
  const res = await fetch("/api/file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder, title, frontmatter, content }),
  });
  if (!res.ok) throw new Error("Failed to create note");
  return res.json();
}

export async function createFolder(
  parent: string,
  name: string
): Promise<{ ok: boolean; path: string }> {
  const res = await fetch("/api/folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parent, name }),
  });
  if (!res.ok) throw new Error("Failed to create folder");
  return res.json();
}

export async function renameNote(
  path: string,
  title: string
): Promise<{ ok: boolean; path: string }> {
  const res = await fetch("/api/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, title }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to rename");
  }
  return res.json();
}

export async function moveNote(
  path: string,
  targetFolder: string
): Promise<{ ok: boolean; path: string }> {
  const res = await fetch("/api/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, targetFolder }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to move");
  }
  return res.json();
}

export async function deletePath(path: string, recursive = false): Promise<void> {
  const q = new URLSearchParams({ path });
  if (recursive) q.set("recursive", "1");
  const res = await fetch(`/api/file?${q.toString()}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete");
}

export async function searchNotes(
  query: string,
  scope: "quick" | "deep" = "deep"
): Promise<SearchHit[]> {
  const res = await fetch(
    `/api/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(scope)}`
  );
  if (!res.ok) throw new Error("Search failed");
  const data = await res.json();
  return data.hits || [];
}

export async function fetchTasks(): Promise<{
  today: string;
  tasks: AggregatedTask[];
}> {
  const res = await fetch("/api/tasks");
  if (!res.ok) throw new Error("Failed to load tasks");
  return res.json();
}

export async function mutateTask(payload: {
  filePath: string;
  lineIndex: number;
  rawLine: string;
  action: "toggle" | "update" | "add-subtask";
  checked?: boolean;
  title?: string;
  text?: string;
  when?: string | null;
  evening?: boolean;
  someday?: boolean;
  deadline?: string | null;
}): Promise<{
  ok: boolean;
  filePath: string;
  content: string;
  frontmatter: Record<string, unknown>;
  mtime: number;
}> {
  const res = await fetch("/api/tasks/mutate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to update task");
  }
  return res.json();
}

export async function createQuickEntry(payload: {
  target: string;
  text: string;
  note?: string;
  heading?: string;
  asTask?: boolean;
  when?: string | null;
  evening?: boolean;
  someday?: boolean;
  deadline?: string | null;
}): Promise<{
  ok: boolean;
  path: string;
  content: string;
  frontmatter: Record<string, unknown>;
  mtime: number;
}> {
  const res = await fetch("/api/quick-entry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to save entry");
  }
  return res.json();
}

export async function uploadAttachment(file: File): Promise<string> {
  const res = await fetch("/api/upload", {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-Filename": encodeURIComponent(file.name || "image.png"),
    },
    body: file,
  });
  if (!res.ok) throw new Error("Upload failed");
  const data = await res.json();
  return data.url;
}

export async function importNotionZip(
  file: File,
  folder = "Notion"
): Promise<{
  ok: boolean;
  importedNotes: number;
  importedAssets: number;
  folder: string;
}> {
  const res = await fetch(
    `/api/import-notion?folder=${encodeURIComponent(folder)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: file,
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Import failed");
  }
  return res.json();
}

export async function commitGit(
  message?: string
): Promise<GitStatus & { committed: boolean; synced?: boolean; syncError?: string | null }> {
  const res = await fetch("/api/git/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) throw new Error("Git commit failed");
  return res.json();
}

export function flattenFiles(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.type === "file") out.push(n);
    if (n.children) out.push(...flattenFiles(n.children));
  }
  return out;
}
