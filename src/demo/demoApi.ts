import type { AggregatedTask, SearchHit, TaskImage, TaskSubItem, TreeNode } from "../api";
import {
  createSeedDemoVault,
  DEMO_STORAGE_KEY,
  localDayHeading,
  localIsoDate,
  localStamp,
  type DemoFileRecord,
  type DemoVaultState,
} from "./demoVault";

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;
const H2_RE = /^##[ \t]+(.+?)[ \t]*#*$/;
const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;
const WHEN_TOKEN_RE = /(?:^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
const EVENING_TOKEN_RE = /(?:^|\s)@(evening|вечером)(?=\s|$)/i;
const SOMEDAY_TOKEN_RE = /(?:^|\s)@(someday|потом)(?=\s|$)/i;
const DEADLINE_TOKEN_RE = /(?:^|\s)(?:⚑|due:)(\d{4}-\d{2}-\d{2})(?=\s|$)/i;

const ARCHIVE_ROOTS = ["Archive", "Архив"];
const DONE_DIR = "ToDo/Done";
const SOMEDAY_FILES = ["Someday.md", "ToDo/Someday.md", "ToDo/На вырост.md"];

let state: DemoVaultState | null = null;
let installed = false;

function loadState(): DemoVaultState {
  if (state) return state;
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoVaultState;
      if (parsed && parsed.version === 1 && parsed.files && typeof parsed.files === "object") {
        state = parsed;
        return state;
      }
    }
  } catch {
    // fall back to fresh seed
  }
  state = createSeedDemoVault();
  persistState();
  return state;
}

function persistState(): void {
  if (!state) return;
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors in private browsing
  }
}

export function resetDemoVault(): void {
  state = createSeedDemoVault();
  persistState();
}

function isArchivedPath(rel: string): boolean {
  const clean = String(rel || "").replace(/^\/+/, "");
  if (clean === DONE_DIR || clean.startsWith(`${DONE_DIR}/`)) return true;
  if (clean === "Done" || clean.startsWith("Done/")) return true;
  for (const root of ARCHIVE_ROOTS) {
    if (clean === root || clean === `${root}.md` || clean.startsWith(`${root}/`)) {
      return true;
    }
  }
  return false;
}

function isExcludedFromTasks(rel: string): boolean {
  return isArchivedPath(rel) || rel === "Inbox.md";
}

function cleanHeading(raw: string): string {
  return String(raw || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .trim();
}

function stripCodeFences(md: string): string {
  return String(md || "").replace(
    /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[ \t]*$/gm,
    ""
  );
}

function leadingSpaces(line: string): number {
  const m = line.match(/^([ \t]*)/);
  return m ? m[1].replace(/\t/g, "  ").length : 0;
}

function stripUrls(str: string): string {
  return str.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "");
}

function parseTaskTokens(rawText: string) {
  const text = String(rawText || "");
  const when = text.match(WHEN_TOKEN_RE)?.[1] || null;
  const evening = EVENING_TOKEN_RE.test(text);
  const someday = SOMEDAY_TOKEN_RE.test(text);
  const deadline = text.match(DEADLINE_TOKEN_RE)?.[1] || null;

  const title = text
    .replace(/(?:^|\s)@\d{4}-\d{2}-\d{2}(?=\s|$)/g, " ")
    .replace(/(?:^|\s)@(?:evening|вечером)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)@(?:someday|потом)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)(?:⚑|due:)\d{4}-\d{2}-\d{2}(?=\s|$)/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  const tags: string[] = [];
  const plainForTags = stripUrls(title);
  const tagRe = /(?:^|\s)#([\p{L}\p{N}_-]+)/gu;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(plainForTags)) !== null) {
    const tag = tm[1].toLowerCase();
    if (!tags.includes(tag)) tags.push(tag);
  }

  return { title, when, evening, someday, deadline, tags };
}

function buildTaskLine(
  marker: string,
  checked: boolean,
  title: string,
  tokens: {
    when?: string | null;
    evening?: boolean;
    someday?: boolean;
    deadline?: string | null;
  }
): string {
  const cleanTitle = String(title || "")
    .replace(/(?:^|\s)@\d{4}-\d{2}-\d{2}(?=\s|$)/g, " ")
    .replace(/(?:^|\s)@(?:evening|вечером)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)@(?:someday|потом)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)(?:⚑|due:)\d{4}-\d{2}-\d{2}(?=\s|$)/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  const parts: string[] = [];
  if (cleanTitle) parts.push(cleanTitle);
  if (tokens.someday) {
    parts.push("@someday");
  } else {
    if (tokens.when) parts.push(`@${tokens.when}`);
    if (tokens.evening) parts.push("@evening");
  }
  if (tokens.deadline) parts.push(`⚑${tokens.deadline}`);

  const box = checked ? "x" : " ";
  const body = parts.join(" ");
  return body ? `${marker} [${box}] ${body}` : `${marker} [${box}] `;
}

function analyzeMarkdown(body: string, relPath: string) {
  const clean = stripCodeFences(body || "");
  const lines = clean.split("\n");
  let tasksOpen = 0;
  let tasksDone = 0;
  for (const line of lines) {
    const m = line.match(TASK_RE);
    if (!m) continue;
    const text = (m[5] || "").trim();
    if (!text) continue;
    if (m[4].toLowerCase() === "x") tasksDone++;
    else tasksOpen++;
  }

  const headings: string[] = [];
  const h2Re = /^##[ \t]+(.+?)[ \t]*#*$/gm;
  let hm: RegExpExecArray | null;
  while ((hm = h2Re.exec(clean)) !== null) {
    const h = cleanHeading(hm[1]);
    if (h && !headings.includes(h)) headings.push(h);
  }

  let inboxCount: number | undefined;
  if (relPath === "Inbox.md") {
    const h3Matches = clean.match(/^###[ \t]+\S/gm);
    inboxCount = h3Matches ? h3Matches.length : 0;
  }

  return {
    stats: {
      tasksOpen,
      tasksDone,
      ...(inboxCount !== undefined ? { inboxCount } : {}),
    },
    headings,
  };
}

function ensureFolderChain(st: DemoVaultState, relPath: string): void {
  const parts = relPath.split("/").filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join("/");
    if (!st.folders.includes(folder)) st.folders.push(folder);
  }
}

function buildTree(st: DemoVaultState): TreeNode[] {
  const folderMap = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];

  const getOrCreateFolder = (folderPath: string): TreeNode => {
    const existing = folderMap.get(folderPath);
    if (existing) return existing;
    const parts = folderPath.split("/");
    const name = parts[parts.length - 1];
    const node: TreeNode = {
      type: "folder",
      name,
      path: folderPath,
      children: [],
    };
    folderMap.set(folderPath, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parent = getOrCreateFolder(parts.slice(0, -1).join("/"));
      parent.children!.push(node);
    }
    return node;
  };

  for (const folder of st.folders) {
    if (folder) getOrCreateFolder(folder);
  }

  for (const [relPath, rec] of Object.entries(st.files)) {
    const parts = relPath.split("/");
    const fileName = parts[parts.length - 1].replace(/\.md$/i, "");
    const { stats, headings } = analyzeMarkdown(rec.content, relPath);
    const fileNode: TreeNode = {
      type: "file",
      name: fileName,
      path: relPath,
      frontmatter: rec.frontmatter || {},
      mtime: rec.mtime,
      stats,
      headings,
    };
    if (parts.length === 1) {
      roots.push(fileNode);
    } else {
      const parent = getOrCreateFolder(parts.slice(0, -1).join("/"));
      parent.children!.push(fileNode);
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name, "en");
    });
    for (const n of nodes) {
      if (n.children) sortNodes(n.children);
    }
  };
  sortNodes(roots);
  return roots;
}

function parseTasksFromMarkdown(
  body: string,
  meta: { filePath: string; fileName: string; fileIcon: string; area: string }
): AggregatedTask[] {
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const tasks: AggregatedTask[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let currentSection = "";
  const isImplicitSomeday = SOMEDAY_FILES.includes(meta.filePath);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fm = line.match(FENCE_RE);
    if (fm) {
      const seq = fm[1];
      if (!inFence) {
        inFence = true;
        fenceChar = seq[0];
        fenceLen = seq.length;
      } else if (seq[0] === fenceChar && seq.length >= fenceLen && line.trim() === seq) {
        inFence = false;
      }
      i++;
      continue;
    }
    if (inFence) {
      i++;
      continue;
    }

    const h2 = line.match(H2_RE);
    if (h2) {
      currentSection = cleanHeading(h2[1]);
      i++;
      continue;
    }

    const tm = line.match(TASK_RE);
    if (tm && leadingSpaces(line) === 0) {
      const marker = tm[2];
      const checked = tm[4].toLowerCase() === "x";
      const rawText = (tm[5] || "").trim();
      const subtasks: TaskSubItem[] = [];
      const noteLines: string[] = [];
      const images: TaskImage[] = [];

      const inlineWithoutImgs = rawText
        .replace(IMAGE_RE, (_full, alt: string, url: string) => {
          images.push({ alt: alt || "image", url: url.split(/\s+/)[0] });
          return "";
        })
        .trim();

      let j = i + 1;
      let childFence = false;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() === "") {
          let k = j + 1;
          while (k < lines.length && lines[k].trim() === "") k++;
          if (k < lines.length && leadingSpaces(lines[k]) > 0) {
            j++;
            continue;
          }
          break;
        }
        if (leadingSpaces(next) === 0) break;
        if (FENCE_RE.test(next.trimStart())) {
          childFence = !childFence;
          noteLines.push(next.trimStart());
          j++;
          continue;
        }
        const subM = !childFence ? next.match(TASK_RE) : null;
        if (subM) {
          const subChecked = subM[4].toLowerCase() === "x";
          const subText = (subM[5] || "").trim();
          if (subText) {
            subtasks.push({
              lineIndex: j,
              rawLine: next,
              checked: subChecked,
              text: subText,
            });
          }
        } else {
          const trimmed = next.trim();
          const extracted = trimmed
            .replace(IMAGE_RE, (_full, alt: string, url: string) => {
              images.push({ alt: alt || "image", url: url.split(/\s+/)[0] });
              return "";
            })
            .trim();
          if (extracted) noteLines.push(extracted);
        }
        j++;
      }

      const parsed = parseTaskTokens(inlineWithoutImgs);
      const hasAny =
        parsed.title.length > 0 ||
        subtasks.length > 0 ||
        noteLines.length > 0 ||
        images.length > 0;
      if (hasAny) {
        const effectiveSomeday =
          parsed.someday || (isImplicitSomeday && !parsed.when && !parsed.deadline);
        tasks.push({
          id: `${meta.filePath}::${i}`,
          filePath: meta.filePath,
          fileName: meta.fileName,
          fileIcon: meta.fileIcon,
          area: meta.area,
          section: currentSection,
          lineIndex: i,
          endLineIndex: j - 1,
          rawLine: line,
          marker,
          checked,
          title: parsed.title || (images.length > 0 ? "Attachment" : ""),
          when: parsed.when,
          evening: parsed.evening,
          someday: effectiveSomeday,
          implicitSomeday: isImplicitSomeday && !parsed.someday && effectiveSomeday,
          deadline: parsed.deadline,
          tags: parsed.tags,
          subtasks,
          noteLines,
          images,
        });
      }
      i = j;
      continue;
    }
    i++;
  }

  return tasks;
}

function collectAllTasks(st: DemoVaultState) {
  const allTasks: AggregatedTask[] = [];
  for (const [rel, rec] of Object.entries(st.files)) {
    if (!rel.endsWith(".md") || isExcludedFromTasks(rel)) continue;
    const parts = rel.split("/");
    const fileName = parts[parts.length - 1].replace(/\.md$/i, "");
    const area = parts[0].replace(/\.md$/i, "");
    const tasks = parseTasksFromMarkdown(rec.content, {
      filePath: rel,
      fileName,
      fileIcon: rec.frontmatter?.icon ? String(rec.frontmatter.icon) : "",
      area,
    });
    allTasks.push(...tasks);
  }
  return { today: localIsoDate(), tasks: allTasks };
}

function locateLineIndex(lines: string[], lineIndex: number, rawLine: string): number {
  if (
    Number.isInteger(lineIndex) &&
    lineIndex >= 0 &&
    lineIndex < lines.length &&
    lines[lineIndex] === rawLine
  ) {
    return lineIndex;
  }
  return lines.indexOf(rawLine);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function fileBaseName(relPath: string): string {
  const parts = relPath.split("/");
  return parts[parts.length - 1].replace(/\.md$/i, "");
}

function remapIcons(
  folderIcons: Record<string, string>,
  oldRel: string,
  newRel: string | null
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(folderIcons)) {
    if (k === oldRel) {
      if (newRel !== null) next[newRel] = v;
    } else if (k.startsWith(`${oldRel}/`)) {
      if (newRel !== null) next[newRel + k.slice(oldRel.length)] = v;
    } else {
      next[k] = v;
    }
  }
  return next;
}

async function handleDemoRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(rawUrl, window.location.origin);
  const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const st = loadState();

  const readJsonBody = async (): Promise<Record<string, unknown>> => {
    if (!init?.body) return {};
    if (typeof init.body === "string") return JSON.parse(init.body);
    return {};
  };

  if (url.pathname === "/api/tree" && method === "GET") {
    return jsonResponse({
      root: "~/Notes (Browser Demo)",
      tree: buildTree(st),
      git: {
        enabled: true,
        dirty: st.gitDirty,
        hasRemote: true,
        lastCommit: st.gitLastCommit,
      },
      folderIcons: st.folderIcons,
    });
  }

  if (url.pathname === "/api/tasks" && method === "GET") {
    return jsonResponse(collectAllTasks(st));
  }

  if (url.pathname === "/api/file" && method === "GET") {
    const rel = url.searchParams.get("path") || "";
    const rec = st.files[rel];
    if (!rec) return jsonResponse({ error: "Not found" }, 404);
    return jsonResponse({
      path: rel,
      name: fileBaseName(rel),
      frontmatter: rec.frontmatter || {},
      content: rec.content,
      mtime: rec.mtime,
    });
  }

  if (url.pathname === "/api/file" && method === "PUT") {
    const body = await readJsonBody();
    const rel = String(body.path || "");
    if (!rel) return jsonResponse({ error: "Missing path" }, 400);
    ensureFolderChain(st, rel);
    const now = Date.now();
    st.files[rel] = {
      frontmatter: (body.frontmatter as Record<string, unknown>) || {},
      content: typeof body.content === "string" ? body.content : "",
      mtime: now,
    };
    st.gitDirty += 1;
    persistState();
    return jsonResponse({ ok: true, path: rel, mtime: now });
  }

  if (url.pathname === "/api/file" && method === "POST") {
    const body = await readJsonBody();
    const folder = String(body.folder || "").replace(/^\/+|\/+$/g, "");
    const rawTitle = String(body.title || "Untitled")
      .trim()
      .replace(/[\\/:"*?<>|]/g, " ");
    const baseName = rawTitle || "Untitled";
    let candidate = folder ? `${folder}/${baseName}.md` : `${baseName}.md`;
    let n = 2;
    while (st.files[candidate]) {
      candidate = folder ? `${folder}/${baseName} ${n}.md` : `${baseName} ${n}.md`;
      n++;
    }
    ensureFolderChain(st, candidate);
    st.files[candidate] = {
      frontmatter: (body.frontmatter as Record<string, unknown>) || {
        updated: localIsoDate(),
      },
      content: typeof body.content === "string" ? body.content : "",
      mtime: Date.now(),
    };
    st.gitDirty += 1;
    persistState();
    return jsonResponse({ ok: true, path: candidate }, 201);
  }

  if (url.pathname === "/api/file" && method === "DELETE") {
    const rel = url.searchParams.get("path") || "";
    const recursive = url.searchParams.get("recursive") === "1";
    if (!rel) return jsonResponse({ error: "Missing path" }, 400);
    if (st.files[rel]) {
      delete st.files[rel];
    } else if (recursive || st.folders.includes(rel)) {
      st.folders = st.folders.filter((f) => f !== rel && !f.startsWith(`${rel}/`));
      for (const k of Object.keys(st.files)) {
        if (k.startsWith(`${rel}/`)) delete st.files[k];
      }
      st.folderIcons = remapIcons(st.folderIcons, rel, null);
    }
    st.gitDirty += 1;
    persistState();
    return jsonResponse({ ok: true });
  }

  if (url.pathname === "/api/folder" && method === "POST") {
    const body = await readJsonBody();
    const parent = String(body.parent || "").replace(/^\/+|\/+$/g, "");
    const name = String(body.name || "").trim().replace(/[\\/:"*?<>|]/g, " ");
    if (!name) return jsonResponse({ error: "Missing folder name" }, 400);
    const rel = parent ? `${parent}/${name}` : name;
    ensureFolderChain(st, `${rel}/_`);
    if (!st.folders.includes(rel)) st.folders.push(rel);
    persistState();
    return jsonResponse({ ok: true, path: rel }, 201);
  }

  if (url.pathname === "/api/folder-icon" && method === "POST") {
    const body = await readJsonBody();
    const rel = String(body.path || "").replace(/^\/+|\/+$/g, "");
    const icon = String(body.icon || "").trim();
    if (!rel) return jsonResponse({ error: "Missing path" }, 400);
    if (!icon) delete st.folderIcons[rel];
    else st.folderIcons[rel] = icon;
    persistState();
    return jsonResponse({ ok: true, folderIcons: st.folderIcons });
  }

  if (url.pathname === "/api/rename" && method === "POST") {
    const body = await readJsonBody();
    const oldRel = String(body.path || "");
    const newTitle = String(body.title || "").trim().replace(/[\\/:"*?<>|]/g, " ");
    if (!oldRel || !newTitle) return jsonResponse({ error: "Missing path or title" }, 400);

    const isFile = Boolean(st.files[oldRel]);
    const isFolder = st.folders.includes(oldRel);
    if (!isFile && !isFolder) return jsonResponse({ error: "Not found" }, 404);

    const slash = oldRel.lastIndexOf("/");
    const dir = slash === -1 ? "" : oldRel.slice(0, slash);
    const newName = isFile ? `${newTitle}.md` : newTitle;
    const newRel = dir ? `${dir}/${newName}` : newName;
    if (newRel === oldRel) return jsonResponse({ ok: true, path: oldRel });

    if (isFile) {
      if (st.files[newRel]) return jsonResponse({ error: "Already exists" }, 409);
      st.files[newRel] = st.files[oldRel];
      delete st.files[oldRel];
    } else {
      if (st.folders.includes(newRel)) return jsonResponse({ error: "Already exists" }, 409);
      st.folders = st.folders.map((f) =>
        f === oldRel ? newRel : f.startsWith(`${oldRel}/`) ? newRel + f.slice(oldRel.length) : f
      );
      const nextFiles: Record<string, DemoFileRecord> = {};
      for (const [k, v] of Object.entries(st.files)) {
        if (k.startsWith(`${oldRel}/`)) nextFiles[newRel + k.slice(oldRel.length)] = v;
        else nextFiles[k] = v;
      }
      st.files = nextFiles;
      st.folderIcons = remapIcons(st.folderIcons, oldRel, newRel);
    }
    st.gitDirty += 1;
    persistState();
    return jsonResponse({ ok: true, path: newRel });
  }

  if (url.pathname === "/api/move" && method === "POST") {
    const body = await readJsonBody();
    const oldRel = String(body.path || "");
    const targetFolder = String(body.targetFolder || "").replace(/^\/+|\/+$/g, "");
    const isFile = Boolean(st.files[oldRel]);
    const isFolder = st.folders.includes(oldRel);
    if (!isFile && !isFolder) return jsonResponse({ error: "Not found" }, 404);

    const base = oldRel.split("/").pop() || oldRel;
    const newRel = targetFolder ? `${targetFolder}/${base}` : base;
    if (newRel === oldRel) return jsonResponse({ ok: true, path: oldRel });
    if (isFolder && (targetFolder === oldRel || targetFolder.startsWith(`${oldRel}/`))) {
      return jsonResponse({ error: "Cannot move folder into itself" }, 400);
    }

    if (isFile) {
      if (st.files[newRel]) return jsonResponse({ error: "Target already exists" }, 409);
      ensureFolderChain(st, newRel);
      st.files[newRel] = st.files[oldRel];
      delete st.files[oldRel];
    } else {
      if (st.folders.includes(newRel)) return jsonResponse({ error: "Target already exists" }, 409);
      ensureFolderChain(st, `${newRel}/_`);
      st.folders = st.folders.map((f) =>
        f === oldRel ? newRel : f.startsWith(`${oldRel}/`) ? newRel + f.slice(oldRel.length) : f
      );
      const nextFiles: Record<string, DemoFileRecord> = {};
      for (const [k, v] of Object.entries(st.files)) {
        if (k.startsWith(`${oldRel}/`)) nextFiles[newRel + k.slice(oldRel.length)] = v;
        else nextFiles[k] = v;
      }
      st.files = nextFiles;
      st.folderIcons = remapIcons(st.folderIcons, oldRel, newRel);
    }
    st.gitDirty += 1;
    persistState();
    return jsonResponse({ ok: true, path: newRel });
  }

  if (url.pathname === "/api/search" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const scope = url.searchParams.get("scope") || "deep";
    if (!q) return jsonResponse({ hits: [] });

    const hits: SearchHit[] = [];
    for (const [rel, rec] of Object.entries(st.files)) {
      const inArchive = isArchivedPath(rel);
      if (scope === "quick" && inArchive) continue;
      const name = fileBaseName(rel);
      const nameLower = name.toLowerCase();
      const nameHit = nameLower.includes(q);
      const nameStarts = nameLower.startsWith(q);
      const fmStr = Object.values(rec.frontmatter || {})
        .join(" ")
        .toLowerCase();
      const fmHit = fmStr.includes(q);
      const body = rec.content || "";
      const h2Matches: string[] = [];
      const h2Re = /^##[ \t]+(.+?)[ \t]*#*$/gm;
      let hm: RegExpExecArray | null;
      while ((hm = h2Re.exec(body)) !== null) {
        const text = cleanHeading(hm[1]);
        if (text && text.toLowerCase().includes(q)) h2Matches.push(text);
      }

      if (scope === "quick") {
        if (nameHit || fmHit) {
          hits.push({
            name,
            path: rel,
            score: (nameStarts ? 120 : nameHit ? 100 : 0) + (fmHit ? 40 : 0),
            snippet: "",
            frontmatter: rec.frontmatter || {},
            inArchive: false,
          });
        }
        for (const heading of h2Matches) {
          hits.push({
            name: heading,
            path: rel,
            score: 80,
            snippet: name,
            frontmatter: rec.frontmatter || {},
            inArchive: false,
            matchedHeading: heading,
          });
        }
        continue;
      }

      const idx = body.toLowerCase().indexOf(q);
      if (nameHit || fmHit || h2Matches.length > 0 || idx !== -1) {
        let snippet = "";
        if (idx !== -1) {
          const start = Math.max(0, idx - 48);
          const end = Math.min(body.length, idx + q.length + 88);
          snippet = body.slice(start, end).replace(/\s+/g, " ").trim();
          if (start > 0) snippet = "…" + snippet;
          if (end < body.length) snippet = snippet + "…";
        }
        hits.push({
          name,
          path: rel,
          score:
            (inArchive ? 0 : 10) +
            (nameStarts ? 7 : nameHit ? 5 : 0) +
            (h2Matches.length > 0 ? 3 : 0) +
            (fmHit ? 2 : 0) +
            (idx !== -1 ? 1 : 0),
          snippet,
          frontmatter: rec.frontmatter || {},
          inArchive,
          ...(h2Matches.length > 0 ? { matchedHeading: h2Matches[0] } : {}),
        });
      }
    }
    hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return jsonResponse({ hits: hits.slice(0, 50) });
  }

  if (url.pathname === "/api/tasks/mutate" && method === "POST") {
    const body = await readJsonBody();
    const filePath = String(body.filePath || "");
    const rec = st.files[filePath];
    if (!rec) return jsonResponse({ error: "Source file not found" }, 404);

    const lines = rec.content.replace(/\r\n/g, "\n").split("\n");
    const idx = locateLineIndex(lines, Number(body.lineIndex), String(body.rawLine || ""));
    if (idx === -1) return jsonResponse({ error: "Task line changed — refresh list" }, 409);

    const targetLine = lines[idx];
    const m = targetLine.match(TASK_RE);
    if (!m) return jsonResponse({ error: "Target line is not a task" }, 400);

    const indent = m[1];
    const marker = m[2];
    const currentChecked = m[4].toLowerCase() === "x";
    const currentRest = (m[5] || "").trim();
    const action = String(body.action || "");

    if (action === "toggle") {
      const nextChecked =
        typeof body.checked === "boolean" ? body.checked : !currentChecked;
      const box = nextChecked ? "x" : " ";
      lines[idx] = currentRest
        ? `${indent}${marker} [${box}] ${currentRest}`
        : `${indent}${marker} [${box}] `;
    } else if (action === "update") {
      const inlineImages: string[] = [];
      const restWithoutImgs = currentRest
        .replace(IMAGE_RE, (full) => {
          inlineImages.push(full);
          return "";
        })
        .trim();
      const cur = parseTaskTokens(restWithoutImgs);
      const nextTitle =
        typeof body.title === "string" ? body.title.trim() : cur.title;
      const nextChecked =
        typeof body.checked === "boolean" ? body.checked : currentChecked;
      const titleWithImgs = [nextTitle, ...inlineImages].filter(Boolean).join(" ");
      lines[idx] =
        indent +
        buildTaskLine(marker, nextChecked, titleWithImgs, {
          when: body.when !== undefined ? ((body.when as string | null) || null) : cur.when,
          evening: body.evening !== undefined ? Boolean(body.evening) : cur.evening,
          someday: body.someday !== undefined ? Boolean(body.someday) : cur.someday,
          deadline:
            body.deadline !== undefined
              ? ((body.deadline as string | null) || null)
              : cur.deadline,
        });
    } else if (action === "add-subtask") {
      const subText = String(body.text || "").trim();
      if (!subText) return jsonResponse({ error: "Empty subtask text" }, 400);
      const baseIndent = leadingSpaces(targetLine);
      let insertAt = idx + 1;
      let lastChildLine = idx;
      while (insertAt < lines.length) {
        const next = lines[insertAt];
        if (next.trim() === "") {
          let k = insertAt + 1;
          while (k < lines.length && lines[k].trim() === "") k++;
          if (k < lines.length && leadingSpaces(lines[k]) > baseIndent) {
            insertAt++;
            continue;
          }
          break;
        }
        if (leadingSpaces(next) <= baseIndent) break;
        lastChildLine = insertAt;
        insertAt++;
      }
      lines.splice(lastChildLine + 1, 0, `${indent}  ${marker} [ ] ${subText}`);
    } else {
      return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }

    const nextBody = lines.join("\n").replace(/\n*$/, "\n");
    const nextFm = { ...rec.frontmatter, updated: localIsoDate() };
    const now = Date.now();
    st.files[filePath] = { frontmatter: nextFm, content: nextBody, mtime: now };
    st.gitDirty += 1;
    persistState();

    return jsonResponse({
      ok: true,
      filePath,
      content: nextBody,
      frontmatter: nextFm,
      mtime: now,
    });
  }

  if (url.pathname === "/api/quick-entry" && method === "POST") {
    const body = await readJsonBody();
    const text = String(body.text || "").trim();
    const note = String(body.note || "").trim();
    const heading = String(body.heading || "").trim();
    const rawTarget = String(body.target || "inbox").trim();
    if (!text) return jsonResponse({ error: "Empty entry text" }, 400);

    const targetRel =
      rawTarget === "inbox"
        ? "Inbox.md"
        : rawTarget === "todo"
          ? "ToDo.md"
          : rawTarget.replace(/^\/+/, "");
    ensureFolderChain(st, targetRel);

    const existing = st.files[targetRel];
    const stamp = localStamp();
    const isoDate = stamp.slice(0, 10);
    const fm: Record<string, unknown> = existing
      ? { ...existing.frontmatter }
      : targetRel === "Inbox.md"
        ? { icon: "📥" }
        : targetRel === "ToDo.md"
          ? { icon: "🎯" }
          : {};
    fm.updated = isoDate;
    const existingBody = existing ? existing.content : "";

    let nextBody = "";
    if (targetRel === "Inbox.md") {
      const parts = [`### ${stamp}`, text];
      if (note) parts.push(note);
      parts.push("---");
      const block = parts.join("\n\n");
      nextBody = existingBody ? `${block}\n\n${existingBody}` : `${block}\n`;
    } else {
      const asTask = body.asTask !== false;
      const headLine = asTask
        ? buildTaskLine("-", false, text, {
            when: (body.when as string | null) || null,
            evening: Boolean(body.evening),
            someday: Boolean(body.someday),
            deadline: (body.deadline as string | null) || null,
          })
        : text;
      let itemBlock = headLine;
      if (note) {
        const indented = note
          .split("\n")
          .map((l) => (l.trim() === "" ? "" : `  ${l}`))
          .join("\n");
        itemBlock = asTask ? `${headLine}\n\n${indented}` : `${headLine}\n${note}`;
      }

      const lines = existingBody ? existingBody.split("\n") : [];
      let insertIdx = -1;
      if (heading) {
        const needle = cleanHeading(heading).toLowerCase();
        const hIdx = lines.findIndex((l) => {
          const hm = l.match(H2_RE);
          return hm && cleanHeading(hm[1]).toLowerCase() === needle;
        });
        if (hIdx !== -1) {
          insertIdx = hIdx + 1;
          while (insertIdx < lines.length && lines[insertIdx].trim() === "") insertIdx++;
        }
      } else if (targetRel === "ToDo.md") {
        const firstH2 = lines.findIndex((l) => /^##[ \t]+\S/.test(l));
        if (firstH2 !== -1) {
          insertIdx = firstH2 + 1;
          while (insertIdx < lines.length && lines[insertIdx].trim() === "") insertIdx++;
        }
      }

      if (insertIdx !== -1) {
        const toInsert =
          note && insertIdx < lines.length && lines[insertIdx].trim() !== ""
            ? `${itemBlock}\n`
            : itemBlock;
        lines.splice(insertIdx, 0, toInsert);
        nextBody = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
      } else {
        nextBody = existingBody.trim()
          ? `${existingBody.trim()}\n\n${itemBlock}\n`
          : `${itemBlock}\n`;
      }
    }

    const now = Date.now();
    st.files[targetRel] = { frontmatter: fm, content: nextBody, mtime: now };
    st.gitDirty += 1;
    persistState();
    return jsonResponse({
      ok: true,
      path: targetRel,
      content: nextBody,
      frontmatter: fm,
      mtime: now,
    });
  }

  if (url.pathname === "/api/archive-done" && method === "POST") {
    const body = await readJsonBody();
    const rel = String(body.path || "");
    const locale = body.locale === "ru" ? "ru" : "en";
    const rec = st.files[rel];
    if (!rec) return jsonResponse({ error: "Not found" }, 404);

    const sourceContent = typeof body.content === "string" ? body.content : rec.content;
    const sourceFm =
      (body.frontmatter as Record<string, unknown> | undefined) || rec.frontmatter || {};
    const lines = sourceContent.replace(/\r\n/g, "\n").split("\n");
    const kept: string[] = [];
    const movedBlocks: string[] = [];
    const pageName = fileBaseName(rel);

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const tm = line.match(TASK_RE);
      if (tm && leadingSpaces(line) === 0 && tm[4].toLowerCase() === "x") {
        const block = [
          pageName !== "ToDo" ? `${line} *(from ${pageName})*` : line,
        ];
        let j = i + 1;
        while (j < lines.length) {
          const next = lines[j];
          if (next.trim() === "") {
            let k = j + 1;
            while (k < lines.length && lines[k].trim() === "") k++;
            if (k < lines.length && leadingSpaces(lines[k]) > 0) {
              block.push(next);
              j++;
              continue;
            }
            break;
          }
          if (leadingSpaces(next) === 0) break;
          block.push(next);
          j++;
        }
        movedBlocks.push(block.join("\n"));
        i = j;
        continue;
      }
      kept.push(line);
      i++;
    }

    if (movedBlocks.length === 0) {
      return jsonResponse({ ok: true, movedCount: 0 });
    }

    const todayIso = localIsoDate();
    const monthKey = todayIso.slice(0, 7);
    const targetRel = `${DONE_DIR}/${monthKey}.md`;
    ensureFolderChain(st, targetRel);
    st.folderIcons[DONE_DIR] = "✅";

    const existingDone = st.files[targetRel];
    const doneBody = existingDone ? existingDone.content : "";
    const headingLine = `## ${localDayHeading(new Date(), locale)}`;
    const insertion = movedBlocks.join("\n");
    let nextDoneBody: string;
    const doneLines = doneBody.split("\n");
    const hIdx = doneLines.findIndex((l) => l.trim() === headingLine);
    if (hIdx !== -1) {
      doneLines.splice(hIdx + 1, 0, insertion);
      nextDoneBody = doneLines.join("\n").trim() + "\n";
    } else {
      nextDoneBody = `${headingLine}\n${insertion}\n\n${doneBody}`.trim() + "\n";
    }

    const now = Date.now();
    st.files[targetRel] = {
      frontmatter: { ...(existingDone?.frontmatter || { icon: "✅" }), updated: todayIso },
      content: nextDoneBody,
      mtime: now,
    };

    const nextSourceContent = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
    const nextSourceFm = { ...sourceFm, updated: todayIso };
    st.files[rel] = { frontmatter: nextSourceFm, content: nextSourceContent, mtime: now };
    st.gitDirty += 1;
    persistState();

    return jsonResponse({
      ok: true,
      movedCount: movedBlocks.length,
      targetPath: targetRel,
      monthKey,
      content: nextSourceContent,
      frontmatter: nextSourceFm,
      mtime: now,
    });
  }

  if (url.pathname === "/api/upload" && method === "POST") {
    const blob = init?.body instanceof Blob ? init.body : new Blob([]);
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read file"));
      reader.readAsDataURL(blob);
    });
    return jsonResponse({ ok: true, url: dataUrl, path: "inline" }, 201);
  }

  if (url.pathname === "/api/git/commit" && method === "POST") {
    const committed = st.gitDirty > 0;
    st.gitDirty = 0;
    st.gitLastCommit = new Date().toISOString();
    persistState();
    return jsonResponse({
      enabled: true,
      dirty: 0,
      hasRemote: true,
      lastCommit: st.gitLastCommit,
      committed,
      synced: true,
      syncError: null,
    });
  }

  if (url.pathname === "/api/import-notion" && method === "POST") {
    return jsonResponse(
      { error: "Notion .zip import runs in the local / Docker self-hosted server." },
      400
    );
  }

  return jsonResponse({ error: "Unknown demo endpoint" }, 404);
}

export function installDemoApi(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  loadState();

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (
      rawUrl.startsWith("/api/") ||
      rawUrl.startsWith(`${window.location.origin}/api/`)
    ) {
      return handleDemoRequest(input, init);
    }
    return nativeFetch(input, init);
  };
}
