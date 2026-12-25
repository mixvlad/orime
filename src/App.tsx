import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MantineProvider, Tooltip } from "@mantine/core";
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  ArrowsClockwise,
  BookBookmark,
  CalendarBlank,
  CaretDown,
  CaretRight,
  CheckCircle,
  Clock,
  DotsThree,
  FileArrowDown,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  MagnifyingGlass,
  Moon,
  PencilSimple,
  Plus,
  Question,
  SidebarSimple,
  SlidersHorizontal,
  Smiley,
  Stack,
  Star,
  Sun,
  Table,
  Trash,
  Tray,
} from "@phosphor-icons/react";
import {
  archiveDoneTasks,
  commitGit,
  createFolder,
  createNote,
  deletePath,
  fetchNote,
  fetchTasks,
  fetchTree,
  flattenFiles,
  importNotionZip,
  moveNote,
  mutateTask,
  renameNote,
  saveNote,
  setFolderIcon,
  type AggregatedTask,
  type FileStats,
  type GitStatus,
  type NoteFile,
  type TreeNode,
} from "./api";
import { BlockEditor } from "./components/BlockEditor";
import { DecisionsTable } from "./components/DecisionsTable";
import { EmojiPickerPopover } from "./components/EmojiPickerPopover";
import { ProgressPie } from "./components/ProgressPie";
import { QuickEntryModal } from "./components/QuickEntryModal";
import { QuickFindModal } from "./components/QuickFindModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { TasksView, type TasksViewMode } from "./components/TasksView";
import { AppTooltip, ICON_SIZE, ICON_WEIGHT, IconButton } from "./components/ui";
import { useLocale } from "./i18n";
import { todayIsoLocal } from "./utils/dateParser";
import { isArchivedPath, isDecisionPath, isDonePath } from "./utils/paths";

interface MergedNode {
  kind: "page-folder" | "folder" | "page";
  name: string;
  key: string;
  filePath?: string;
  folderPath?: string;
  frontmatter?: Record<string, unknown>;
  stats?: FileStats;
  children?: MergedNode[];
}

const ROOT_PRIORITY: Record<string, number> = {
  Inbox: 0,
  ToDo: 1,
  Projects: 2,
  Personal: 3,
  Archive: 99,
  Архив: 99,
};

function mergeNotionTree(nodes: TreeNode[], locale: "en" | "ru" = "en", isRoot = true): MergedNode[] {
  const folderMap = new Map<string, TreeNode>();
  const fileMap = new Map<string, TreeNode>();
  for (const n of nodes) {
    if (n.type === "folder") folderMap.set(n.name, n);
    else fileMap.set(n.name, n);
  }

  const out: MergedNode[] = [];
  const consumedFiles = new Set<string>();

  for (const folder of folderMap.values()) {
    const siblingFile = fileMap.get(folder.name);
    const children = mergeNotionTree(folder.children || [], locale, false);
    if (siblingFile) {
      consumedFiles.add(siblingFile.name);
      out.push({
        kind: "page-folder",
        name: folder.name,
        key: `pf:${folder.path}`,
        filePath: siblingFile.path,
        folderPath: folder.path,
        frontmatter: siblingFile.frontmatter,
        stats: siblingFile.stats,
        children,
      });
    } else {
      out.push({
        kind: "folder",
        name: folder.name,
        key: `f:${folder.path}`,
        folderPath: folder.path,
        children,
      });
    }
  }

  for (const file of fileMap.values()) {
    if (consumedFiles.has(file.name)) continue;
    out.push({
      kind: "page",
      name: file.name,
      key: `p:${file.path}`,
      filePath: file.path,
      frontmatter: file.frontmatter,
      stats: file.stats,
    });
  }

  // Root level keeps core folders first and Archive last.
  // Subfolders place folders/page-folders before standalone pages; YYYY-MM entries sort newest-first.
  const isDateName = (s: string) => /^\d{4}-\d{2}/.test(s);
  out.sort((a, b) => {
    if (isRoot) {
      const pa = ROOT_PRIORITY[a.name] ?? 50;
      const pb = ROOT_PRIORITY[b.name] ?? 50;
      if (pa !== pb) return pa - pb;
    }
    const aGroup = a.kind === "page" ? 1 : 0;
    const bGroup = b.kind === "page" ? 1 : 0;
    if (aGroup !== bGroup) return aGroup - bGroup;
    if (isDateName(a.name) && isDateName(b.name)) {
      return b.name.localeCompare(a.name, locale, { numeric: true });
    }
    return a.name.localeCompare(b.name, locale, { numeric: true });
  });

  return out;
}

const IS_DEMO = import.meta.env.VITE_DEMO_MODE === "true";

type ViewMode =
  | { kind: "note"; path: string }
  | { kind: "decisions-table" }
  | { kind: "tasks"; mode: TasksViewMode };

function tasksModeToUrl(mode: TasksViewMode): string {
  if (mode === "today") return "/today";
  if (mode === "upcoming") return "/upcoming";
  return "/tasks";
}

function notePathToUrl(notePath: string): string {
  const withoutExt = notePath.replace(/\.md$/i, "");
  return (
    "/note/" +
    withoutExt
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/")
  );
}

function currentRoutePath(): string {
  if (IS_DEMO) {
    return window.location.hash.replace(/^#/, "").replace(/\/+$/, "");
  }
  return window.location.pathname.replace(/\/+$/, "");
}

function writeRoute(
  state: unknown,
  routePath: string,
  historyMode: "push" | "replace" | "none"
) {
  if (historyMode === "none") return;
  if (IS_DEMO) {
    const targetHash = `#${routePath}`;
    if (window.location.hash === targetHash) return;
    if (historyMode === "push") {
      window.history.pushState(state, "", targetHash);
    } else {
      window.history.replaceState(state, "", targetHash);
    }
    return;
  }
  if (window.location.pathname === routePath) return;
  if (historyMode === "push") {
    window.history.pushState(state, "", routePath);
  } else {
    window.history.replaceState(state, "", routePath);
  }
}

function parseLocationView(): ViewMode | null {
  const pathname = currentRoutePath();
  if (pathname === "/decisions") {
    return { kind: "decisions-table" };
  }
  if (pathname === "/today") {
    return { kind: "tasks", mode: "today" };
  }
  if (pathname === "/upcoming") {
    return { kind: "tasks", mode: "upcoming" };
  }
  if (pathname === "/tasks") {
    return { kind: "tasks", mode: "all" };
  }
  if (pathname.startsWith("/note/")) {
    const raw = pathname.slice("/note/".length);
    if (!raw) return null;
    try {
      const decoded = raw
        .split("/")
        .map((seg) => decodeURIComponent(seg))
        .join("/");
      return {
        kind: "note",
        path: decoded.endsWith(".md") ? decoded : `${decoded}.md`,
      };
    } catch {
      return null;
    }
  }
  return null;
}

function ancestorFolders(notePath: string): string[] {
  const parts = notePath.split("/");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    out.push(parts.slice(0, i).join("/"));
  }
  return out;
}

const PROP_ORDER = [
  "status",
  "area",
  "pr",
  "recommendation",
  "effort",
  "source",
  "project",
  "imported_from",
  "updated",
];

const HIDDEN_PROPS = new Set(["icon", "imported_from", "updated", "kind"]);

function isDecidedStatus(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  return s === "решено" || s === "done" || s === "decided" || s === "resolved";
}

function countTasks(md: string): { open: number; done: number } {
  const clean = String(md || "").replace(
    /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[ \t]*$/gm,
    ""
  );
  const openMatches = clean.match(/^[ \t]*[-*+]\s+\[ \][ \t]+\S/gm);
  const doneMatches = clean.match(/^[ \t]*[-*+]\s+\[[xX]\][ \t]+\S/gm);
  return {
    open: openMatches ? openMatches.length : 0,
    done: doneMatches ? doneMatches.length : 0,
  };
}

function shouldShowProjectPie(
  filePath: string | undefined,
  frontmatter: Record<string, unknown> | undefined,
  open: number,
  done: number,
  depth: number
): boolean {
  if (!filePath || isArchivedPath(filePath)) return false;
  const total = open + done;
  if (total === 0) return false;
  if (String(frontmatter?.kind || "").toLowerCase() === "project") return true;
  if (depth === 0) return false;
  if (filePath.startsWith("Projects/")) return true;
  return done > 0;
}

export function App() {
  const { locale, setLocale, t } = useLocale();
  const [colorScheme, setColorScheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("notes-theme");
    return saved === "dark" ? "dark" : "light";
  });
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [folderIcons, setFolderIcons] = useState<Record<string, string>>({});
  const [emojiPicker, setEmojiPicker] = useState<{
    kind: "file" | "folder";
    path: string;
    currentIcon: string;
    anchorRect: { top: number; left: number; bottom: number };
  } | null>(null);
  const [git, setGit] = useState<GitStatus>({
    enabled: false,
    dirty: 0,
    hasRemote: false,
    lastCommit: null,
  });
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (window.innerWidth <= 768) return false;
    const saved = localStorage.getItem("notes-sidebar-open");
    return saved === "0" ? false : true;
  });
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem("notes-expanded-folders");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, boolean>;
        }
      }
    } catch {
      // ignore corrupted storage
    }
    return { ToDo: true };
  });
  const [view, setView] = useState<ViewMode>({
    kind: "tasks",
    mode: "today",
  });
  const [note, setNote] = useState<NoteFile | null>(null);
  const [docKey, setDocKey] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [taskCounts, setTaskCounts] = useState<{ open: number; done: number }>({
    open: 0,
    done: 0,
  });
  const [archivingDone, setArchivingDone] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [externalChanged, setExternalChanged] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [quickEntryPreset, setQuickEntryPreset] = useState<{
    when?: string | null;
    evening?: boolean;
  } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [showAllProps, setShowAllProps] = useState(false);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const [allTasks, setAllTasks] = useState<AggregatedTask[]>([]);
  const [tasksTodayIso, setTasksTodayIso] = useState<string>(() => todayIsoLocal());
  const [tasksLoading, setTasksLoading] = useState(false);
  const [scrollTarget, setScrollTarget] = useState<{ heading: string; nonce: number } | null>(
    null
  );
  const [recentPaths, setRecentPaths] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("notes-recent-pages");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((x): x is string => typeof x === "string").slice(0, 12);
        }
      }
    } catch {
      // ignore corrupted storage
    }
    return [];
  });

  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const checkedCount = taskCounts.done;

  const notionFileInputRef = useRef<HTMLInputElement | null>(null);
  const latestContentRef = useRef("");
  const latestFrontmatterRef = useRef<Record<string, unknown>>({});
  const currentNotePathRef = useRef<string | null>(null);
  const lastLocalEditAtRef = useRef<number>(0);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", colorScheme);
    localStorage.setItem("notes-theme", colorScheme);
  }, [colorScheme]);

  useEffect(() => {
    try {
      localStorage.setItem("notes-expanded-folders", JSON.stringify(expanded));
    } catch {
      // ignore storage quota errors
    }
  }, [expanded]);

  useEffect(() => {
    if (window.innerWidth > 768) {
      try {
        localStorage.setItem("notes-sidebar-open", sidebarOpen ? "1" : "0");
      } catch {
        // ignore
      }
    }
  }, [sidebarOpen]);

  // Browser tab title sync (favicon stays static /favicon.svg)
  useEffect(() => {
    if (view.kind === "decisions-table") {
      document.title = `${t.decisionsTable} — ${t.brand}`;
      return;
    }
    if (view.kind === "tasks") {
      const titles: Record<TasksViewMode, string> = {
        today: `${t.today} — ${t.brand}`,
        upcoming: `${t.upcoming} — ${t.brand}`,
        all: `${t.allTasks} — ${t.brand}`,
      };
      document.title = titles[view.mode];
      return;
    }
    if (note) {
      const em = note.frontmatter?.icon ? String(note.frontmatter.icon) : "";
      document.title = `${em ? em + " " : ""}${note.name} — ${t.brand}`;
    } else {
      document.title = t.brand;
    }
  }, [view, note, t]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const allFiles = useMemo(() => flattenFiles(tree), [tree]);
  const mergedTree = useMemo(() => mergeNotionTree(tree, locale), [tree, locale]);
  const sidebarTree = useMemo(
    () =>
      mergedTree.filter(
        (n) => !(n.kind === "page" && n.filePath === "Inbox.md")
      ),
    [mergedTree]
  );

  const decisionFiles = useMemo(
    () => allFiles.filter((f) => isDecisionPath(f.path)),
    [allFiles]
  );

  const hasDecisions = decisionFiles.length > 0;

  const openDecisionsCount = useMemo(
    () =>
      decisionFiles.filter((f) => !isDecidedStatus(f.frontmatter?.status)).length,
    [decisionFiles]
  );

  const inboxCount = useMemo(() => {
    const inbox = allFiles.find((f) => f.path === "Inbox.md");
    return inbox?.stats?.inboxCount ?? 0;
  }, [allFiles]);

  const todayCount = useMemo(
    () =>
      allTasks.filter((t) => {
        if (t.checked || t.someday) return false;
        if (t.when && t.when <= tasksTodayIso) return true;
        if (t.evening && !t.when) return true;
        if (t.deadline && t.deadline <= tasksTodayIso && (!t.when || t.when <= tasksTodayIso)) {
          return true;
        }
        return false;
      }).length,
    [allTasks, tasksTodayIso]
  );

  const upcomingCount = useMemo(
    () =>
      allTasks.filter(
        (t) =>
          !t.checked &&
          !t.someday &&
          ((t.when && t.when > tasksTodayIso) || Boolean(t.deadline))
      ).length,
    [allTasks, tasksTodayIso]
  );

  const allActiveTasksCount = useMemo(
    () => allTasks.filter((t) => !t.checked && !t.someday).length,
    [allTasks]
  );

  const latestDoneFile = useMemo(() => {
    const doneFiles = allFiles
      .filter((f) => isDonePath(f.path))
      .sort((a, b) => b.name.localeCompare(a.name, locale, { numeric: true }));
    return doneFiles[0] || null;
  }, [allFiles, locale]);

  const doneMonthCount = latestDoneFile?.stats?.tasksDone ?? 0;

  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    try {
      const res = await fetchTasks();
      setAllTasks(res.tasks);
      if (res.today) setTasksTodayIso(res.today);
    } catch {
      // ignore transient errors
    } finally {
      setTasksLoading(false);
    }
  }, []);

  const loadTree = useCallback(async () => {
    const res = await fetchTree();
    setTree(res.tree);
    if (res.git) setGit(res.git);
    if (res.folderIcons) setFolderIcons(res.folderIcons);
    return res.tree;
  }, []);

  const openNote = useCallback(
    async (
      path: string,
      opts?: { history?: "push" | "replace" | "none"; heading?: string }
    ) => {
      const historyMode = opts?.history ?? "push";
      setView({ kind: "note", path });
      setSaveState("idle");
      setExternalChanged(false);
      setPageMenuOpen(false);
      setShowAllProps(false);
      const loaded = await fetchNote(path);
      setNote(loaded);
      setTitleDraft(loaded.name);
      setTaskCounts(countTasks(loaded.content));
      currentNotePathRef.current = loaded.path;
      latestContentRef.current = loaded.content;
      latestFrontmatterRef.current = loaded.frontmatter || {};
      setDocKey(`${loaded.path}::${loaded.mtime}`);
      if (opts?.heading) {
        setScrollTarget({ heading: opts.heading, nonce: Date.now() });
      } else {
        setScrollTarget(null);
      }

      setRecentPaths((prev) => {
        const next = [loaded.path, ...prev.filter((p) => p !== loaded.path)].slice(0, 12);
        try {
          localStorage.setItem("notes-recent-pages", JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });

      // Expand ancestor folders in sidebar so the active page is visible
      const ancestors = ancestorFolders(loaded.path);
      if (ancestors.length > 0) {
        setExpanded((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const a of ancestors) {
            if (!next[a]) {
              next[a] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      const targetUrl = notePathToUrl(loaded.path);
      writeRoute({ kind: "note", path: loaded.path }, targetUrl, historyMode);

      try {
        localStorage.setItem(
          "notes-last-view",
          JSON.stringify({ kind: "note", path: loaded.path })
        );
      } catch {
        // ignore storage errors
      }
      const icon = loaded.frontmatter?.icon ? `${String(loaded.frontmatter.icon)} ` : "";
      document.title = `${icon}${loaded.name} — Orime`;
      if (window.innerWidth <= 768) setSidebarOpen(false);
    },
    []
  );

  const openDecisionsTable = useCallback(
    (historyMode: "push" | "replace" | "none" = "push") => {
      setView({ kind: "decisions-table" });
      setPageMenuOpen(false);
      writeRoute({ kind: "decisions-table" }, "/decisions", historyMode);
      try {
        localStorage.setItem(
          "notes-last-view",
          JSON.stringify({ kind: "decisions-table" })
        );
      } catch {
        // ignore storage errors
      }
      if (window.innerWidth <= 768) setSidebarOpen(false);
    },
    []
  );

  const openTasksView = useCallback(
    (
      mode: TasksViewMode,
      historyMode: "push" | "replace" | "none" = "push"
    ) => {
      setView({ kind: "tasks", mode });
      setPageMenuOpen(false);
      const targetUrl = tasksModeToUrl(mode);
      writeRoute({ kind: "tasks", mode }, targetUrl, historyMode);
      try {
        localStorage.setItem(
          "notes-last-view",
          JSON.stringify({ kind: "tasks", mode })
        );
      } catch {
        // ignore storage errors
      }
      if (window.innerWidth <= 768) setSidebarOpen(false);
      loadTasks();
    },
    [loadTasks]
  );

  useEffect(() => {
    loadTasks();
    loadTree().then((t) => {
      const flat = flattenFiles(t);
      const fromUrl = parseLocationView();
      if (fromUrl?.kind === "decisions-table") {
        openDecisionsTable("replace");
        return;
      }
      if (fromUrl?.kind === "tasks") {
        openTasksView(fromUrl.mode, "replace");
        return;
      }
      if (fromUrl?.kind === "note") {
        const hit = flat.find((f) => f.path === fromUrl.path);
        if (hit) {
          openNote(hit.path, { history: "replace" });
          return;
        }
      }

      // If bare "/", restore last opened view from localStorage
      try {
        const savedRaw = localStorage.getItem("notes-last-view");
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as ViewMode;
          if (saved.kind === "decisions-table") {
            openDecisionsTable("replace");
            return;
          }
          if (saved.kind === "tasks") {
            openTasksView(saved.mode, "replace");
            return;
          }
          if (saved.kind === "note") {
            const hit = flat.find((f) => f.path === saved.path);
            if (hit) {
              openNote(hit.path, { history: "replace" });
              return;
            }
          }
        }
      } catch {
        // ignore invalid localStorage
      }

      if (IS_DEMO) {
        openTasksView("today", "replace");
        return;
      }

      const preferred =
        flat.find((f) => f.path === "ToDo.md") ||
        flat.find((f) => !isArchivedPath(f.path));
      if (preferred) {
        openNote(preferred.path, { history: "replace" });
      } else if (flat[0]) {
        openNote(flat[0].path, { history: "replace" });
      } else {
        openTasksView("today", "replace");
      }
    });
  }, [loadTree, loadTasks, openNote, openDecisionsTable, openTasksView]);

  // Browser Back / Forward support
  useEffect(() => {
    const onPopState = () => {
      const target = parseLocationView();
      if (target?.kind === "decisions-table") {
        openDecisionsTable("none");
      } else if (target?.kind === "tasks") {
        openTasksView(target.mode, "none");
      } else if (target?.kind === "note") {
        openNote(target.path, { history: "none" }).catch(() => {});
      }
    };
    window.addEventListener("popstate", onPopState);
    if (IS_DEMO) window.addEventListener("hashchange", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (IS_DEMO) window.removeEventListener("hashchange", onPopState);
    };
  }, [openNote, openDecisionsTable, openTasksView]);

  // Live SSE watcher for external edits by agents (Claude / Codex / Antigravity)
  useEffect(() => {
    if (IS_DEMO) return;
    const es = new EventSource("/api/events");
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "fs-change") {
          loadTree();
          loadTasks();
          const cur = currentNotePathRef.current;
          if (
            cur &&
            Array.isArray(msg.externalPaths) &&
            msg.externalPaths.includes(cur)
          ) {
            if (Date.now() - lastLocalEditAtRef.current > 1500) {
              openNote(cur, { history: "none" });
              showToast(t.pageReloadedFromDisk);
            } else {
              setExternalChanged(true);
            }
          }
        }
      } catch {
        // ignore parse issues
      }
    };
    return () => es.close();
  }, [loadTree, loadTasks, openNote, showToast]);

  const handleArchiveDoneRef = useRef<() => void>(() => {});

  // Global keyboard shortcuts (layout-independent via e.code so RU & EN both work)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      if (mod && !e.shiftKey && !e.altKey && e.code === "KeyK") {
        e.preventDefault();
        setQuickEntryOpen(false);
        setShortcutsOpen(false);
        setSearchOpen((v) => !v);
        return;
      }

      if (
        (mod && e.shiftKey && !e.altKey && e.code === "KeyE") ||
        (mod && e.altKey && !e.shiftKey && e.code === "KeyN")
      ) {
        e.preventDefault();
        setSearchOpen(false);
        setShortcutsOpen(false);
        setQuickEntryOpen((v) => !v);
        return;
      }

      if (mod && e.shiftKey && !e.altKey && e.code === "KeyL") {
        e.preventDefault();
        handleArchiveDoneRef.current();
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && e.code === "Backslash") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }

      if (e.key === "Escape") {
        setSearchOpen(false);
        setQuickEntryOpen(false);
        setShortcutsOpen(false);
        setPageMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Close page ••• popover on outside click
  useEffect(() => {
    if (!pageMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        pageMenuRef.current &&
        !pageMenuRef.current.contains(e.target as Node)
      ) {
        setPageMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [pageMenuOpen]);

  const persistCurrent = useCallback(
    async (nextContent: string, nextFm: Record<string, unknown>) => {
      const targetPath = currentNotePathRef.current;
      if (!targetPath) return;
      setSaveState("saving");
      try {
        const res = await saveNote(targetPath, nextContent, nextFm);
        setNote((prev) =>
          prev && prev.path === targetPath
            ? { ...prev, content: nextContent, frontmatter: nextFm, mtime: res.mtime }
            : prev
        );
        setSaveState("saved");
        loadTree();
        loadTasks();
      } catch {
        setSaveState("error");
      }
    },
    [loadTree, loadTasks]
  );

  const handleMarkdownChange = useCallback(
    (md: string) => {
      lastLocalEditAtRef.current = Date.now();
      latestContentRef.current = md;
      setTaskCounts(countTasks(md));
      persistCurrent(md, latestFrontmatterRef.current);
    },
    [persistCurrent]
  );

  const handleArchiveDone = async () => {
    if (!note || archivingDone || isDonePath(note.path)) return;
    if (taskCounts.done === 0) return;
    setArchivingDone(true);
    try {
      const res = await archiveDoneTasks(
        note.path,
        latestContentRef.current,
        latestFrontmatterRef.current,
        locale
      );
      if (res.movedCount === 0) {
        showToast(t.noDoneToMove);
        setTaskCounts((prev) => ({ ...prev, done: 0 }));
        return;
      }
      const nextContent = res.content ?? latestContentRef.current;
      const nextFm = res.frontmatter ?? latestFrontmatterRef.current;
      const nextMtime = res.mtime ?? Date.now();
      latestContentRef.current = nextContent;
      latestFrontmatterRef.current = nextFm;
      setTaskCounts(countTasks(nextContent));
      setNote((prev) =>
        prev && prev.path === note.path
          ? { ...prev, content: nextContent, frontmatter: nextFm, mtime: nextMtime }
          : prev
      );
      setDocKey(`${note.path}::${nextMtime}`);
      setSaveState("saved");
      await Promise.all([loadTree(), loadTasks()]);
      showToast(t.movedToDoneToast(res.movedCount, res.monthKey || ""));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.moveDoneFailed);
    } finally {
      setArchivingDone(false);
    }
  };

  handleArchiveDoneRef.current = handleArchiveDone;

  const handleQuickEntrySubmitted = async (res: {
    path: string;
    content: string;
    frontmatter: Record<string, unknown>;
    mtime: number;
    targetLabel: string;
  }) => {
    if (currentNotePathRef.current === res.path) {
      latestContentRef.current = res.content;
      latestFrontmatterRef.current = res.frontmatter;
      setTaskCounts(countTasks(res.content));
      setNote((prev) =>
        prev && prev.path === res.path
          ? {
              ...prev,
              content: res.content,
              frontmatter: res.frontmatter,
              mtime: res.mtime,
            }
          : prev
      );
      setDocKey(`${res.path}::${res.mtime}`);
    }
    await Promise.all([loadTree(), loadTasks()]);
    showToast(t.addedToast(res.targetLabel));
  };

  const handleMutateTask = async (payload: {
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
  }) => {
    try {
      const res = await mutateTask(payload);
      if (currentNotePathRef.current === res.filePath) {
        latestContentRef.current = res.content;
        latestFrontmatterRef.current = res.frontmatter;
        setTaskCounts(countTasks(res.content));
        setNote((prev) =>
          prev && prev.path === res.filePath
            ? {
                ...prev,
                content: res.content,
                frontmatter: res.frontmatter,
                mtime: res.mtime,
              }
            : prev
        );
        setDocKey(`${res.filePath}::${res.mtime}`);
      }
      await Promise.all([loadTasks(), loadTree()]);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : t.taskUpdateFailed
      );
      await loadTasks();
    }
  };

  const handleArchiveTaskFiles = async (filePaths: string[]) => {
    let totalMoved = 0;
    let lastMonth = "";
    try {
      for (const p of filePaths) {
        const res = await archiveDoneTasks(p, undefined, undefined, locale);
        totalMoved += res.movedCount || 0;
        if (res.monthKey) lastMonth = res.monthKey;
        if (currentNotePathRef.current === p && res.content !== undefined) {
          latestContentRef.current = res.content;
          latestFrontmatterRef.current = res.frontmatter ?? latestFrontmatterRef.current;
          setTaskCounts(countTasks(res.content));
          setNote((prev) =>
            prev && prev.path === p
              ? {
                  ...prev,
                  content: res.content!,
                  frontmatter: res.frontmatter ?? prev.frontmatter,
                  mtime: res.mtime ?? Date.now(),
                }
              : prev
          );
          setDocKey(`${p}::${res.mtime ?? Date.now()}`);
        }
      }
      await Promise.all([loadTasks(), loadTree()]);
      if (totalMoved > 0) {
        showToast(t.movedToDoneToast(totalMoved, lastMonth));
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : t.moveDoneFailed
      );
    }
  };

  const handleUpdateProp = async (key: string, value: string) => {
    const nextFm = { ...latestFrontmatterRef.current };
    if (value.trim() === "") {
      delete nextFm[key];
    } else {
      nextFm[key] = value;
    }
    nextFm.updated = new Date().toISOString().slice(0, 10);
    latestFrontmatterRef.current = nextFm;
    await persistCurrent(latestContentRef.current, nextFm);
  };

  const handleAddProperty = async () => {
    const name = window.prompt(t.propPrompt);
    if (!name || !name.trim()) return;
    const key = name.trim();
    const defaultVal = key === "status" ? t.defaultStatusOpen : "—";
    await handleUpdateProp(key, defaultVal);
  };

  const handleToggleCurrentStatus = async () => {
    const curr = String(latestFrontmatterRef.current.status || t.defaultStatusOpen);
    const next = isDecidedStatus(curr) ? t.defaultStatusOpen : t.defaultStatusDone;
    await handleUpdateProp("status", next);
  };

  const handleToggleTableStatus = async (path: string, currentStatus: string) => {
    const loaded = await fetchNote(path);
    const next = isDecidedStatus(currentStatus) ? t.defaultStatusOpen : t.defaultStatusDone;
    const nextFm = {
      ...loaded.frontmatter,
      status: next,
      updated: new Date().toISOString().slice(0, 10),
    };
    await saveNote(path, loaded.content, nextFm);
    await loadTree();
  };

  const handleCreateNote = async (folder = "") => {
    const res = await createNote(folder, t.newNoteDefaultTitle, {
      updated: new Date().toISOString().slice(0, 10),
    });
    if (folder) {
      setExpanded((e) => ({ ...e, [folder]: true }));
    }
    await loadTree();
    await openNote(res.path);
  };

  const handleCreateFolder = async (parent = "") => {
    const name = window.prompt(t.newFolderPrompt);
    if (!name || !name.trim()) return;
    const res = await createFolder(parent, name.trim());
    setExpanded((e) => ({ ...e, [res.path]: true }));
    await loadTree();
    showToast(t.folderCreated(res.path));
  };

  const handleMoveToFolder = async (itemPath: string, targetFolder: string) => {
    try {
      const res = await moveNote(itemPath, targetFolder);
      if (targetFolder) {
        setExpanded((e) => ({ ...e, [targetFolder]: true }));
      }
      await loadTree();
      const cur = currentNotePathRef.current;
      if (cur === itemPath) {
        await openNote(res.path, { history: "replace" });
      } else if (cur && cur.startsWith(itemPath + "/")) {
        const remapped = res.path + cur.slice(itemPath.length);
        await openNote(remapped, { history: "replace" });
      }
      showToast(t.movedTo(targetFolder));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.moveFailed);
    }
  };

  const handleRenameFolder = async (folderPath: string, currentName: string) => {
    const nextName = window.prompt(t.renameFolderPrompt, currentName);
    if (!nextName || !nextName.trim() || nextName.trim() === currentName) return;
    try {
      const res = await renameNote(folderPath, nextName.trim());
      setExpanded((e) => ({ ...e, [res.path]: true }));
      await loadTree();
      const cur = currentNotePathRef.current;
      if (cur && cur.startsWith(folderPath + "/")) {
        await openNote(res.path + cur.slice(folderPath.length), { history: "replace" });
      }
      showToast(t.folderRenamed(nextName.trim()));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.renameFolderFailed);
    }
  };

  const handleDeleteFolder = async (folderPath: string, folderName: string) => {
    if (!window.confirm(t.deleteFolderConfirm(folderName))) return;
    await deletePath(folderPath, true);
    const tTree = await loadTree();
    const cur = currentNotePathRef.current;
    if (cur && (cur === folderPath || cur.startsWith(folderPath + "/"))) {
      const flat = flattenFiles(tTree);
      if (flat[0]) await openNote(flat[0].path);
      else {
        setNote(null);
        currentNotePathRef.current = null;
      }
    }
    showToast(t.folderDeleted(folderName));
  };

  const handleCommitTitle = async () => {
    if (!note) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === note.name) {
      setTitleDraft(note.name);
      return;
    }
    try {
      const res = await renameNote(note.path, trimmed);
      await loadTree();
      await openNote(res.path, { history: "replace" });
    } catch {
      setTitleDraft(note.name);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!note) return;
    if (!window.confirm(t.deleteNoteConfirm(note.name))) return;
    await deletePath(note.path);
    const tTree = await loadTree();
    const flat = flattenFiles(tTree);
    if (flat[0]) {
      await openNote(flat[0].path);
    } else {
      setNote(null);
      currentNotePathRef.current = null;
    }
  };

  const handleGitCommit = async () => {
    showToast(t.gitSyncing);
    try {
      const res = await commitGit(t.gitCommitMsg);
      setGit(res);
      await loadTree();
      if (res.syncError) {
        showToast(
          res.committed
            ? t.gitLocalOnly
            : t.gitRemoteErr(res.syncError.slice(0, 60))
        );
      } else if (res.synced) {
        showToast(t.gitSyncedOk);
      } else {
        showToast(
          res.committed ? t.gitLocalSaved : t.gitAlreadySynced
        );
      }
    } catch {
      showToast(t.gitError);
    }
  };

  const handleResetDemo = useCallback(async () => {
    if (!IS_DEMO) return;
    const { resetDemoVault } = await import("./demo/demoApi");
    resetDemoVault();
    try {
      localStorage.removeItem("notes-last-view");
    } catch {
      // ignore storage errors
    }
    await loadTree();
    await loadTasks();
    openTasksView("today", "replace");
    showToast(t.demoResetToast);
  }, [loadTree, loadTasks, openTasksView, showToast, t.demoResetToast]);

  const handleNotionImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    showToast(t.notionImporting);
    try {
      const res = await importNotionZip(file, "Notion");
      setExpanded((ex) => ({ ...ex, [res.folder]: true }));
      await loadTree();
      showToast(t.notionDone(res.importedNotes, res.importedAssets, res.folder));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.notionFailed);
    }
  };

  const openEmojiPicker = (
    ev: React.MouseEvent,
    kind: "file" | "folder",
    itemPath: string,
    currentIcon: string
  ) => {
    ev.stopPropagation();
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    setEmojiPicker({
      kind,
      path: itemPath,
      currentIcon,
      anchorRect: { top: rect.top, left: rect.left, bottom: rect.bottom },
    });
  };

  const handleSelectEmoji = async (emoji: string) => {
    if (!emojiPicker) return;
    const { kind, path: targetPath } = emojiPicker;
    try {
      if (kind === "folder") {
        const res = await setFolderIcon(targetPath, emoji);
        setFolderIcons(res.folderIcons || {});
      } else if (targetPath === currentNotePathRef.current) {
        await handleUpdateProp("icon", emoji);
      } else {
        const loaded = await fetchNote(targetPath);
        const nextFm = { ...loaded.frontmatter };
        if (emoji.trim() === "") {
          delete nextFm.icon;
        } else {
          nextFm.icon = emoji;
        }
        await saveNote(targetPath, loaded.content, nextFm);
        await loadTree();
      }
    } catch {
      showToast(t.iconSaveFailed);
    }
  };

  const renderMergedTree = (nodes: MergedNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.kind === "page-folder" && node.folderPath && node.filePath) {
        const folderPath = node.folderPath;
        const filePath = node.filePath;
        const isOpen = !!expanded[folderPath];
        const isActive = view.kind === "note" && view.path === filePath;
        const isDropTarget = dragOverFolder === folderPath;
        const icon = node.frontmatter?.icon ? String(node.frontmatter.icon) : "";
        const status = node.frontmatter?.status ? String(node.frontmatter.status) : null;
        const tOpen = node.stats?.tasksOpen ?? 0;
        const tDone = node.stats?.tasksDone ?? 0;
        const showPie = shouldShowProjectPie(
          filePath,
          node.frontmatter,
          tOpen,
          tDone,
          depth
        );
        return (
          <div key={node.key}>
            <div
              draggable
              onDragStart={(ev) => {
                ev.stopPropagation();
                setDragPath(filePath);
              }}
              onDragEnd={() => {
                setDragPath(null);
                setDragOverFolder(null);
              }}
              className={`tree-row ${isActive ? "active" : ""} ${isDropTarget ? "drag-over" : ""}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() => openNote(filePath)}
              onDragOver={(ev) => {
                if (
                  !dragPath ||
                  dragPath === folderPath ||
                  dragPath === filePath ||
                  folderPath.startsWith(dragPath + "/")
                ) {
                  return;
                }
                ev.preventDefault();
                ev.stopPropagation();
                setDragOverFolder(folderPath);
              }}
              onDragLeave={() => {
                if (dragOverFolder === folderPath) setDragOverFolder(null);
              }}
              onDrop={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setDragOverFolder(null);
                if (
                  dragPath &&
                  dragPath !== folderPath &&
                  dragPath !== filePath &&
                  !folderPath.startsWith(dragPath + "/")
                ) {
                  handleMoveToFolder(dragPath, folderPath);
                  setDragPath(null);
                }
              }}
            >
              <AppTooltip label={isOpen ? t.collapseSub : t.expandSub} position="right">
                <span
                  className="tree-chevron"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setExpanded((e) => ({ ...e, [folderPath]: !e[folderPath] }));
                  }}
                >
                  {isOpen ? (
                    <CaretDown size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                  ) : (
                    <CaretRight size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                  )}
                </span>
              </AppTooltip>
              <AppTooltip label={t.changeIcon} position="right">
                <span
                  className="tree-icon-btn"
                  onClick={(ev) => openEmojiPicker(ev, "file", filePath, icon)}
                >
                  {icon ? (
                    icon
                  ) : (
                    <FileText
                      size={ICON_SIZE.sm}
                      weight={ICON_WEIGHT.ui}
                      style={{ flexShrink: 0, opacity: 0.68 }}
                    />
                  )}
                </span>
              </AppTooltip>
              <span className="tree-row-label">{node.name}</span>
              {showPie && (
                <ProgressPie
                  done={tDone}
                  total={tOpen + tDone}
                  size={13}
                  className="tree-pie"
                />
              )}
              {status && (
                <AppTooltip label={status}>
                  <span
                    className={`tree-dot ${isDecidedStatus(status) ? "done" : "open"}`}
                  />
                </AppTooltip>
              )}
              <AppTooltip label={t.createSubpageIn(node.name)}>
                <span
                  className="tree-folder-add"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    handleCreateNote(folderPath);
                  }}
                >
                  <Plus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                </span>
              </AppTooltip>
            </div>
            {isOpen && node.children && renderMergedTree(node.children, depth + 1)}
          </div>
        );
      }

      if (node.kind === "folder" && node.folderPath) {
        const folderPath = node.folderPath;
        const isOpen = !!expanded[folderPath];
        const isDropTarget = dragOverFolder === folderPath;
        const icon = folderIcons[folderPath] || "";
        return (
          <div key={node.key}>
            <div
              draggable
              onDragStart={(ev) => {
                ev.stopPropagation();
                setDragPath(folderPath);
              }}
              onDragEnd={() => {
                setDragPath(null);
                setDragOverFolder(null);
              }}
              className={`tree-row ${isDropTarget ? "drag-over" : ""}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() =>
                setExpanded((e) => ({ ...e, [folderPath]: !e[folderPath] }))
              }
              onDragOver={(ev) => {
                if (
                  !dragPath ||
                  dragPath === folderPath ||
                  folderPath.startsWith(dragPath + "/")
                ) {
                  return;
                }
                ev.preventDefault();
                ev.stopPropagation();
                setDragOverFolder(folderPath);
              }}
              onDragLeave={() => {
                if (dragOverFolder === folderPath) setDragOverFolder(null);
              }}
              onDrop={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setDragOverFolder(null);
                if (
                  dragPath &&
                  dragPath !== folderPath &&
                  !folderPath.startsWith(dragPath + "/")
                ) {
                  handleMoveToFolder(dragPath, folderPath);
                  setDragPath(null);
                }
              }}
            >
              <span className="tree-chevron">
                {isOpen ? (
                  <CaretDown size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                ) : (
                  <CaretRight size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                )}
              </span>
              <AppTooltip label={t.changeFolderIcon} position="right">
                <span
                  className="tree-icon-btn"
                  onClick={(ev) => openEmojiPicker(ev, "folder", folderPath, icon)}
                >
                  {icon ? (
                    icon
                  ) : isOpen ? (
                    <FolderOpen size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                  ) : (
                    <Folder size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                  )}
                </span>
              </AppTooltip>
              <span className="tree-row-label">{node.name}</span>
              <AppTooltip label={t.createNoteIn(node.name)}>
                <span
                  className="tree-folder-add"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    handleCreateNote(folderPath);
                  }}
                >
                  <Plus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                </span>
              </AppTooltip>
              <AppTooltip label={t.renameFolder}>
                <span
                  className="tree-folder-add"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    handleRenameFolder(folderPath, node.name);
                  }}
                >
                  <PencilSimple size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                </span>
              </AppTooltip>
              <AppTooltip label={t.deleteFolder}>
                <span
                  className="tree-folder-add"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    handleDeleteFolder(folderPath, node.name);
                  }}
                >
                  <Trash size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                </span>
              </AppTooltip>
            </div>
            {isOpen && node.children && renderMergedTree(node.children, depth + 1)}
          </div>
        );
      }

      const filePath = node.filePath!;
      const isActive = view.kind === "note" && view.path === filePath;
      const icon = node.frontmatter?.icon ? String(node.frontmatter.icon) : "";
      const status = node.frontmatter?.status ? String(node.frontmatter.status) : null;
      const tOpen = node.stats?.tasksOpen ?? 0;
      const tDone = node.stats?.tasksDone ?? 0;
      const showPie = shouldShowProjectPie(
        filePath,
        node.frontmatter,
        tOpen,
        tDone,
        depth
      );
      return (
        <div
          key={node.key}
          role="button"
          tabIndex={0}
          draggable
          onDragStart={() => setDragPath(filePath)}
          onDragEnd={() => {
            setDragPath(null);
            setDragOverFolder(null);
          }}
          className={`tree-row ${isActive ? "active" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => openNote(filePath)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              openNote(filePath);
            }
          }}
        >
          <span className="tree-chevron-spacer" />
          <AppTooltip label={t.changeIcon} position="right">
            <span
              className="tree-icon-btn"
              onClick={(ev) => openEmojiPicker(ev, "file", filePath, icon)}
            >
              {icon ? (
                icon
              ) : (
                <FileText
                  size={ICON_SIZE.sm}
                  weight={ICON_WEIGHT.ui}
                  style={{ flexShrink: 0, opacity: 0.68 }}
                />
              )}
            </span>
          </AppTooltip>
          <span className="tree-row-label">{node.name}</span>
          {showPie && (
            <ProgressPie
              done={tDone}
              total={tOpen + tDone}
              size={13}
              className="tree-pie"
            />
          )}
          {status && (
            <AppTooltip label={status}>
              <span
                className={`tree-dot ${isDecidedStatus(status) ? "done" : "open"}`}
              />
            </AppTooltip>
          )}
        </div>
      );
    });

  const hasTechnicalProps = useMemo(() => {
    if (!note) return false;
    const fm = note.frontmatter || {};
    return Boolean(fm.updated || fm.imported_from);
  }, [note]);

  const orderedProps = useMemo(() => {
    if (!note) return [];
    const fm = note.frontmatter || {};
    const keys = Object.keys(fm).filter((k) => {
      if (k === "icon" || fm[k] === undefined || fm[k] === "") return false;
      if (!showAllProps && HIDDEN_PROPS.has(k)) return false;
      return true;
    });
    keys.sort((a, b) => {
      const ia = PROP_ORDER.indexOf(a);
      const ib = PROP_ORDER.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    return keys;
  }, [note, showAllProps]);

  return (
    <MantineProvider forceColorScheme={colorScheme}>
      <Tooltip.Group openDelay={320} closeDelay={80}>
      <div className="app-shell">
        {sidebarOpen && (
          <div
            className="mobile-backdrop"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside className={`sidebar ${sidebarOpen ? "" : "collapsed"}`}>
          <div className="sidebar-head">
            <div className="workspace-pill">
              <img
                src={`${import.meta.env.BASE_URL}favicon.svg`}
                alt=""
                className="workspace-logo"
                width={20}
                height={20}
              />
              <span>{t.brand}</span>
            </div>
            <div className="icon-btn-group">
              <IconButton
                size="md"
                tooltip={t.quickEntry}
                shortcut="⌘⇧E"
                tooltipPosition="bottom"
                onClick={() => setQuickEntryOpen(true)}
              >
                <Plus size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
              </IconButton>
              <IconButton
                size="md"
                tooltip={t.hideSidebar}
                shortcut="⌘\"
                tooltipPosition="bottom"
                onClick={() => setSidebarOpen(false)}
              >
                <SidebarSimple size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
              </IconButton>
            </div>
          </div>

          <div className="sidebar-actions">
            <button
              type="button"
              className="nav-action nav-search-btn"
              onClick={() => setSearchOpen(true)}
            >
              <MagnifyingGlass size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
              <span>{t.search}</span>
              <span className="nav-kbd">⌘K</span>
            </button>

            <div className="pinned-views" role="navigation" aria-label={t.navPrimaryAria}>
              <button
                type="button"
                className={`nav-action ${
                  view.kind === "note" && view.path === "Inbox.md" ? "active" : ""
                }`}
                onClick={() => openNote("Inbox.md")}
              >
                <Tray size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon inbox" />
                <span>{t.inbox}</span>
                {inboxCount > 0 && (
                  <span className="nav-badge inbox">{inboxCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`nav-action ${
                  view.kind === "tasks" && view.mode === "today" ? "active" : ""
                }`}
                onClick={() => openTasksView("today", "push")}
              >
                <Star size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon today" />
                <span>{t.today}</span>
                {todayCount > 0 && (
                  <span className="nav-count">{todayCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`nav-action ${
                  view.kind === "tasks" && view.mode === "upcoming" ? "active" : ""
                }`}
                onClick={() => openTasksView("upcoming", "push")}
              >
                <CalendarBlank size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon upcoming" />
                <span>{t.upcoming}</span>
                {upcomingCount > 0 && (
                  <span className="nav-count">{upcomingCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`nav-action ${
                  view.kind === "tasks" && view.mode === "all" ? "active" : ""
                }`}
                onClick={() => openTasksView("all", "push")}
              >
                <Stack size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon all" />
                <span>{t.allTasks}</span>
                {allActiveTasksCount > 0 && (
                  <span className="nav-count">{allActiveTasksCount}</span>
                )}
              </button>

              {hasDecisions && (
                <button
                  type="button"
                  className={`nav-action ${view.kind === "decisions-table" ? "active" : ""}`}
                  onClick={() => openDecisionsTable("push")}
                >
                  <Table size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon decisions" />
                  <span>{t.decisions}</span>
                  {openDecisionsCount > 0 && (
                    <span className="nav-badge">{openDecisionsCount}</span>
                  )}
                </button>
              )}

              {latestDoneFile && (
                <button
                  type="button"
                  className={`nav-action ${
                    view.kind === "note" && isDonePath(view.path) ? "active" : ""
                  }`}
                  onClick={() => openNote(latestDoneFile.path)}
                >
                  <BookBookmark size={ICON_SIZE.md} weight={ICON_WEIGHT.nav} className="pin-icon logbook" />
                  <span>{t.logbook}</span>
                  {doneMonthCount > 0 && (
                    <span className="nav-count">{doneMonthCount}</span>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="sidebar-section-head">
            <span className="sidebar-section-label">{t.sections}</span>
            <div className="icon-btn-group">
              <IconButton
                size="sm"
                tooltip={t.newPage}
                onClick={() => handleCreateNote("")}
              >
                <FilePlus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
              </IconButton>
              <IconButton
                size="sm"
                tooltip={t.newFolder}
                onClick={() => handleCreateFolder("")}
              >
                <FolderPlus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
              </IconButton>
            </div>
          </div>

          <div
            className={`sidebar-tree ${dragOverFolder === "__root__" ? "drag-root" : ""}`}
            onDragOver={(ev) => {
              if (!dragPath) return;
              ev.preventDefault();
              setDragOverFolder("__root__");
            }}
            onDragLeave={(ev) => {
              if (ev.currentTarget === ev.target && dragOverFolder === "__root__") {
                setDragOverFolder(null);
              }
            }}
            onDrop={(ev) => {
              ev.preventDefault();
              setDragOverFolder(null);
              if (dragPath) {
                handleMoveToFolder(dragPath, "");
                setDragPath(null);
              }
            }}
          >
            {renderMergedTree(sidebarTree)}
          </div>

          {IS_DEMO && (
            <div className="demo-bar">
              <span className="demo-bar-label">{t.demoBadge}</span>
              <div className="demo-bar-actions">
                <AppTooltip label={t.demoResetTitle}>
                  <button
                    type="button"
                    className="demo-bar-btn"
                    onClick={handleResetDemo}
                  >
                    <ArrowCounterClockwise size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                    <span>{t.demoReset}</span>
                  </button>
                </AppTooltip>
                <a
                  href="https://github.com/mixvlad/orime"
                  target="_blank"
                  rel="noreferrer"
                  className="demo-bar-btn"
                >
                  <span>{t.demoGithub}</span>
                  <ArrowSquareOut size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                </a>
              </div>
            </div>
          )}

          <div className="sidebar-footer">
            {git.enabled ? (
              <AppTooltip
                label={
                  git.dirty > 0 ? t.gitDirtyTitle(git.dirty) : t.gitCleanTitle
                }
              >
                <button
                  type="button"
                  className={`footer-chip ${git.dirty > 0 ? "dirty" : "clean"}`}
                  onClick={handleGitCommit}
                >
                  <GitBranch size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                  <span>{git.dirty > 0 ? `Git · ${git.dirty}` : "Git ✓"}</span>
                </button>
              </AppTooltip>
            ) : (
              <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
                {t.localFolder}
              </span>
            )}

            <div className="icon-btn-group">
              <input
                ref={notionFileInputRef}
                type="file"
                accept=".zip"
                style={{ display: "none" }}
                onChange={handleNotionImportFile}
              />
              <IconButton
                size="md"
                className="lang-btn"
                tooltip={t.toggleLocale}
                onClick={() => setLocale(locale === "en" ? "ru" : "en")}
              >
                {locale.toUpperCase()}
              </IconButton>
              <IconButton
                size="md"
                tooltip={t.shortcuts}
                onClick={() => setShortcutsOpen(true)}
              >
                <Question size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
              </IconButton>
              <IconButton
                size="md"
                tooltip={t.importNotion}
                aria-label={t.importNotionAria}
                onClick={() => notionFileInputRef.current?.click()}
              >
                <FileArrowDown size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
              </IconButton>
              <IconButton
                size="md"
                tooltip={t.toggleTheme}
                aria-label={t.toggleThemeAria}
                onClick={() =>
                  setColorScheme((s) => (s === "light" ? "dark" : "light"))
                }
              >
                {colorScheme === "light" ? (
                  <Moon size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
                ) : (
                  <Sun size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
                )}
              </IconButton>
            </div>
          </div>
        </aside>

        <main className="main-pane">
          <header className="topbar">
            <div className="topbar-left">
              {!sidebarOpen && (
                <IconButton
                  size="md"
                  tooltip={t.showSidebar}
                  shortcut="⌘\"
                  tooltipPosition="bottom"
                  onClick={() => setSidebarOpen(true)}
                >
                  <SidebarSimple size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} />
                </IconButton>
              )}
              <div className="breadcrumbs">
                {view.kind === "decisions-table" ? (
                  <span className="crumb-current">{t.decisionsTable}</span>
                ) : view.kind === "tasks" ? (
                  <>
                    <span>{t.tasksCrumb}</span>
                    <span>/</span>
                    <span className="crumb-current">
                      {view.mode === "today"
                        ? t.today
                        : view.mode === "upcoming"
                          ? t.upcoming
                          : t.allTasks}
                    </span>
                  </>
                ) : (
                  note &&
                  note.path.split("/").map((seg, i, arr) => (
                    <span
                      key={i}
                      className={i === arr.length - 1 ? "crumb-current" : ""}
                    >
                      {i > 0 ? " / " : ""}
                      {seg.replace(/\.md$/, "")}
                    </span>
                  ))
                )}
              </div>
            </div>

            <div className="topbar-right">
              <AppTooltip label={t.quickEntry} shortcut="⌘⇧E" position="bottom">
                <button
                  type="button"
                  className="topbar-btn qe-topbar-btn"
                  onClick={() => setQuickEntryOpen(true)}
                >
                  <Plus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                  <span>{t.quickEntryShort}</span>
                </button>
              </AppTooltip>
              {view.kind === "note" && note && (
                <>
                  {checkedCount > 0 && !isDonePath(note.path) && (
                    <AppTooltip
                      label={t.moveDoneTitle(checkedCount).replace(/\s*\(⌘⇧L\)/, "")}
                      shortcut="⌘⇧L"
                      position="bottom"
                    >
                      <button
                        type="button"
                        className="archive-done-btn"
                        disabled={archivingDone}
                        onClick={handleArchiveDone}
                      >
                        <CheckCircle size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                        <span>
                          {archivingDone ? t.movingDone : t.moveDoneBtn(checkedCount)}
                        </span>
                      </button>
                    </AppTooltip>
                  )}
                  {externalChanged && (
                    <button
                      type="button"
                      className="external-banner"
                      onClick={() => openNote(note.path)}
                    >
                      <ArrowsClockwise size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                      <span>{t.externalReload}</span>
                    </button>
                  )}
                  <span className={`save-pill ${saveState}`}>
                    {saveState === "saving"
                      ? t.saving
                      : saveState === "saved"
                        ? t.savedMd
                        : saveState === "error"
                          ? t.saveError
                          : ""}
                  </span>
                  <div className="page-menu-wrap" ref={pageMenuRef}>
                    <IconButton
                      size="md"
                      active={pageMenuOpen}
                      tooltip={t.pageActions}
                      tooltipPosition="bottom"
                      aria-expanded={pageMenuOpen}
                      onClick={() => setPageMenuOpen((v) => !v)}
                    >
                      <DotsThree size={ICON_SIZE.md} weight={ICON_WEIGHT.bold} />
                    </IconButton>
                    {pageMenuOpen && (
                      <div className="page-menu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          className="page-menu-item"
                          onClick={() => {
                            setPageMenuOpen(false);
                            handleAddProperty();
                          }}
                        >
                          <Plus size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                          <span>{t.addProperty}</span>
                        </button>
                        {hasTechnicalProps && (
                          <button
                            type="button"
                            role="menuitem"
                            className="page-menu-item"
                            onClick={() => {
                              setShowAllProps((v) => !v);
                              setPageMenuOpen(false);
                            }}
                          >
                            <SlidersHorizontal size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                            <span>
                              {showAllProps ? t.hideMetaProps : t.showMetaProps}
                            </span>
                          </button>
                        )}
                        <div className="page-menu-divider" />
                        <button
                          type="button"
                          role="menuitem"
                          className="page-menu-item danger"
                          onClick={() => {
                            setPageMenuOpen(false);
                            handleDeleteCurrent();
                          }}
                        >
                          <Trash size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                          <span>{t.deletePage}</span>
                        </button>
                        {hasTechnicalProps && (
                          <div className="page-menu-meta">
                            {Boolean(note.frontmatter?.updated) && (
                              <span>
                                {t.updatedLabel} {String(note.frontmatter.updated).slice(0, 10)}
                              </span>
                            )}
                            {Boolean(note.frontmatter?.imported_from) && (
                              <span>
                                {t.importedLabel}: {String(note.frontmatter.imported_from)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </header>

          {view.kind === "decisions-table" ? (
            <DecisionsTable
              files={allFiles}
              onOpenNote={openNote}
              onToggleStatus={handleToggleTableStatus}
            />
          ) : view.kind === "tasks" ? (
            <TasksView
              mode={view.mode}
              todayIso={tasksTodayIso}
              tasks={allTasks}
              loading={tasksLoading}
              onMutate={handleMutateTask}
              onArchiveFiles={handleArchiveTaskFiles}
              onOpenNote={(p, opts) => openNote(p, opts)}
              onSwitchMode={(m) => openTasksView(m, "push")}
              onOpenQuickEntry={(preset) => {
                setQuickEntryPreset(preset ?? null);
                setQuickEntryOpen(true);
              }}
            />
          ) : note ? (
            <div className="doc-scroll">
              <div className="doc-inner">
                {note.frontmatter?.icon ? (
                  <div className="doc-title-row">
                    <AppTooltip label={t.changeOrRemoveIcon}>
                      <button
                        type="button"
                        className="doc-emoji-btn"
                        onClick={(ev) =>
                          openEmojiPicker(
                            ev,
                            "file",
                            note.path,
                            String(note.frontmatter.icon)
                          )
                        }
                      >
                        {String(note.frontmatter.icon)}
                      </button>
                    </AppTooltip>
                    <input
                      className="doc-title-input"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={handleCommitTitle}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder={t.untitled}
                    />
                  </div>
                ) : (
                  <>
                    <div className="doc-head-controls">
                      <button
                        type="button"
                        className="doc-add-icon-btn"
                        onClick={(ev) =>
                          openEmojiPicker(ev, "file", note.path, "")
                        }
                      >
                        <Smiley size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
                        <span>{t.addIcon}</span>
                      </button>
                    </div>
                    <input
                      className="doc-title-input"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={handleCommitTitle}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder={t.untitled}
                    />
                  </>
                )}

                {shouldShowProjectPie(
                  note.path,
                  note.frontmatter,
                  taskCounts.open,
                  taskCounts.done,
                  note.path.includes("/") ? 1 : 0
                ) && (
                  <div className="doc-project-progress">
                    <ProgressPie
                      done={taskCounts.done}
                      total={taskCounts.open + taskCounts.done}
                      size={16}
                    />
                    <span>
                      {t.completedOf(taskCounts.done, taskCounts.open + taskCounts.done)}
                    </span>
                  </div>
                )}

                {(orderedProps.length > 0 || showAllProps) && (
                  <div className="props-box">
                    {orderedProps.map((k) => {
                      const val = note.frontmatter[k];
                      const isStatus = k === "status";
                      const isDone = isDecidedStatus(val);
                      return (
                        <div className="prop-row" key={k}>
                          <div className="prop-key">{t.propLabels[k] || k}</div>
                          <div className="prop-val">
                            {isStatus ? (
                              <AppTooltip label={t.toggleStatusTitle}>
                                <button
                                  type="button"
                                  className={`status-pill ${isDone ? "done" : "open"}`}
                                  onClick={handleToggleCurrentStatus}
                                >
                                  {isDone ? (
                                    <CheckCircle size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                                  ) : (
                                    <Clock size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                                  )}
                                  <span>{String(val)}</span>
                                </button>
                              </AppTooltip>
                            ) : k === "updated" ? (
                              <span style={{ color: "var(--ink-muted)" }}>
                                {String(val).slice(0, 10)}
                              </span>
                            ) : (
                              <input
                                className="prop-inline-input"
                                defaultValue={String(val)}
                                key={`${docKey}::${k}::${String(val)}`}
                                onBlur={(ev) => {
                                  if (ev.target.value !== String(val)) {
                                    handleUpdateProp(k, ev.target.value);
                                  }
                                }}
                                onKeyDown={(ev) => {
                                  if (ev.key === "Enter") ev.currentTarget.blur();
                                }}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {showAllProps && (
                      <button
                        type="button"
                        className="add-prop-btn"
                        onClick={handleAddProperty}
                      >
                        <Plus size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                        <span>{t.addProperty}</span>
                      </button>
                    )}
                  </div>
                )}

                <BlockEditor
                  key={locale}
                  docKey={docKey}
                  currentPath={note.path}
                  initialMarkdown={note.content}
                  colorScheme={colorScheme}
                  scrollToHeading={scrollTarget?.heading ?? null}
                  scrollNonce={scrollTarget?.nonce}
                  onMarkdownChange={handleMarkdownChange}
                  onNavigateNote={openNote}
                />
              </div>
            </div>
          ) : (
            <div className="doc-scroll">
              <div className="doc-inner" style={{ color: "var(--ink-faint)" }}>
                {t.selectOrCreate}
              </div>
            </div>
          )}
        </main>

        <button
          type="button"
          className="mobile-fab"
          onClick={() => setQuickEntryOpen(true)}
          aria-label={t.quickEntry}
        >
          <Plus size={ICON_SIZE.lg} weight={ICON_WEIGHT.bold} />
        </button>

        {searchOpen && (
          <QuickFindModal
            files={allFiles}
            recentPaths={recentPaths}
            inboxCount={inboxCount}
            todayCount={todayCount}
            upcomingCount={upcomingCount}
            allTasksCount={allActiveTasksCount}
            hasDecisions={hasDecisions}
            openDecisionsCount={openDecisionsCount}
            latestDonePath={latestDoneFile?.path ?? null}
            doneMonthCount={doneMonthCount}
            onOpenNote={(p, opts) => openNote(p, opts)}
            onOpenDecisions={() => openDecisionsTable("push")}
            onOpenTasksView={(m) => openTasksView(m, "push")}
            onClose={() => setSearchOpen(false)}
          />
        )}

        {quickEntryOpen && (
          <QuickEntryModal
            files={allFiles}
            currentNotePath={view.kind === "note" ? view.path : null}
            todayIso={tasksTodayIso}
            initialWhen={quickEntryPreset?.when}
            initialEvening={quickEntryPreset?.evening}
            onSubmitted={handleQuickEntrySubmitted}
            onClose={() => {
              setQuickEntryOpen(false);
              setQuickEntryPreset(null);
            }}
          />
        )}

        {shortcutsOpen && (
          <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
        )}

        {emojiPicker && (
          <EmojiPickerPopover
            anchorRect={emojiPicker.anchorRect}
            currentIcon={emojiPicker.currentIcon}
            onSelect={handleSelectEmoji}
            onClose={() => setEmojiPicker(null)}
          />
        )}

        {toast && <div className="toast">{toast}</div>}
      </div>
      </Tooltip.Group>
    </MantineProvider>
  );
}
