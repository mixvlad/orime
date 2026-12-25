import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookBookmark,
  CalendarBlank,
  FileText,
  Hash,
  MagnifyingGlass,
  Stack,
  Star,
  Table,
  Tray,
} from "@phosphor-icons/react";
import { searchNotes, type SearchHit, type TreeNode } from "../api";
import { useLocale } from "../i18n";
import { AppTooltip, ICON_SIZE, ICON_WEIGHT } from "./ui";
import { isArchivedPath, isDonePath } from "../utils/paths";
import type { TasksViewMode } from "./TasksView";

interface QuickFindModalProps {
  files: TreeNode[];
  recentPaths: string[];
  inboxCount: number;
  todayCount: number;
  upcomingCount: number;
  allTasksCount: number;
  hasDecisions: boolean;
  openDecisionsCount: number;
  latestDonePath: string | null;
  doneMonthCount: number;
  onOpenNote: (path: string, opts?: { heading?: string }) => void;
  onOpenDecisions: () => void;
  onOpenTasksView: (mode: TasksViewMode) => void;
  onClose: () => void;
}

interface FindRow {
  id: string;
  section: string;
  kind: "view" | "page" | "heading" | "deep-action";
  label: string;
  pathLabel?: string;
  snippet?: string;
  icon?: string;
  viewIcon?:
    | "inbox"
    | "today"
    | "upcoming"
    | "all"
    | "decisions"
    | "logbook"
    | "heading"
    | "search";
  badge?: string;
  inArchive?: boolean;
  onSelect: () => void;
}

function normalizeQuery(str: string): string {
  return str.trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
}

export function QuickFindModal({
  files,
  recentPaths,
  inboxCount,
  todayCount,
  upcomingCount,
  allTasksCount,
  hasDecisions,
  openDecisionsCount,
  latestDonePath,
  doneMonthCount,
  onOpenNote,
  onOpenDecisions,
  onOpenTasksView,
  onClose,
}: QuickFindModalProps) {
  const { locale, t } = useLocale();
  const [query, setQuery] = useState("");
  const [deepMode, setDeepMode] = useState(false);
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepHits, setDeepHits] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);

  const fileMap = useMemo(() => {
    const map = new Map<string, TreeNode>();
    for (const f of files) map.set(f.path, f);
    return map;
  }, [files]);

  const activeFiles = useMemo(
    () => files.filter((f) => !isArchivedPath(f.path)),
    [files]
  );

  const normQ = normalizeQuery(query);

  // Pass 1 (synchronous, 0ms): smart views, active page titles/paths, H2 headings
  const pass1Rows = useMemo<FindRow[]>(() => {
    const smartViews: Array<{
      id: string;
      label: string;
      keywords: string[];
      viewIcon: FindRow["viewIcon"];
      badge?: string;
      onSelect: () => void;
    }> = [
      {
        id: "view:inbox",
        label: t.inbox,
        keywords: ["входящие", "inbox", "инбокс"],
        viewIcon: "inbox",
        badge: inboxCount > 0 ? String(inboxCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenNote("Inbox.md");
        },
      },
      {
        id: "view:today",
        label: t.today,
        keywords: ["сегодня", "today", "вечером", "evening"],
        viewIcon: "today",
        badge: todayCount > 0 ? String(todayCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenTasksView("today");
        },
      },
      {
        id: "view:upcoming",
        label: t.upcomingAndDeadlines,
        keywords: ["ближайшие", "upcoming", "дедлайны", "deadlines", "завтра", "tomorrow", "сроки"],
        viewIcon: "upcoming",
        badge: upcomingCount > 0 ? String(upcomingCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenTasksView("upcoming");
        },
      },
      {
        id: "view:all-tasks",
        label: t.allTasks,
        keywords: ["все задачи", "задачи", "all tasks", "tasks", "anytime", "когда-нибудь", "someday", "дела"],
        viewIcon: "all",
        badge: allTasksCount > 0 ? String(allTasksCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenTasksView("all");
        },
      },
    ];

    if (hasDecisions) {
      smartViews.push({
        id: "view:decisions",
        label: t.decisionsTable,
        keywords: ["решения", "таблица решений", "decisions"],
        viewIcon: "decisions",
        badge: openDecisionsCount > 0 ? String(openDecisionsCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenDecisions();
        },
      });
    }

    if (latestDonePath) {
      smartViews.push({
        id: "view:logbook",
        label: t.logbookDone,
        keywords: ["журнал", "done", "logbook", "выполненные", "готово", "completed"],
        viewIcon: "logbook",
        badge: doneMonthCount > 0 ? String(doneMonthCount) : undefined,
        onSelect: () => {
          onClose();
          onOpenNote(latestDonePath);
        },
      });
    }

    if (!normQ) {
      const rows: FindRow[] = smartViews.map((v) => ({
        id: v.id,
        section: t.sectionQuickJump,
        kind: "view",
        label: v.label,
        viewIcon: v.viewIcon,
        badge: v.badge,
        onSelect: v.onSelect,
      }));

      const seenRecent = new Set<string>();
      for (const p of recentPaths) {
        if (seenRecent.has(p)) continue;
        const f = fileMap.get(p);
        if (!f) continue;
        seenRecent.add(p);
        rows.push({
          id: `recent:${f.path}`,
          section: t.sectionRecent,
          kind: "page",
          label: f.name,
          pathLabel: f.path.replace(/\.md$/, ""),
          icon: f.frontmatter?.icon ? String(f.frontmatter.icon) : undefined,
          inArchive: isArchivedPath(f.path),
          onSelect: () => {
            onClose();
            onOpenNote(f.path);
          },
        });
        if (seenRecent.size >= 7) break;
      }

      return rows;
    }

    const scored: Array<{ score: number; row: FindRow }> = [];

    for (const v of smartViews) {
      const hit = v.keywords.some((k) => k.includes(normQ));
      if (hit) {
        const starts = v.keywords.some((k) => k.startsWith(normQ));
        scored.push({
          score: starts ? 140 : 115,
          row: {
            id: v.id,
            section: t.sectionQuickJump,
            kind: "view",
            label: v.label,
            viewIcon: v.viewIcon,
            badge: v.badge,
            onSelect: v.onSelect,
          },
        });
      }
    }

    for (const f of activeFiles) {
      const nameNorm = normalizeQuery(f.name);
      const pathNorm = normalizeQuery(f.path.replace(/\.md$/, ""));
      const fmStr = normalizeQuery(
        Object.entries(f.frontmatter || {})
          .filter(([k]) => k !== "icon" && k !== "updated")
          .map(([, val]) => String(val))
          .join(" ")
      );

      const nameHit = nameNorm.includes(normQ);
      const pathHit = !nameHit && pathNorm.includes(normQ);
      const fmHit = fmStr.includes(normQ);

      if (nameHit || pathHit || fmHit) {
        const starts = nameNorm.startsWith(normQ);
        scored.push({
          score:
            (starts ? 120 : nameHit ? 100 : 0) +
            (pathHit ? 70 : 0) +
            (fmHit ? 45 : 0),
          row: {
            id: `page:${f.path}`,
            section: t.sectionPages,
            kind: "page",
            label: f.name,
            pathLabel: f.path.replace(/\.md$/, ""),
            icon: f.frontmatter?.icon ? String(f.frontmatter.icon) : undefined,
            onSelect: () => {
              onClose();
              onOpenNote(f.path);
            },
          },
        });
      }

      if (f.headings && f.headings.length > 0) {
        for (const heading of f.headings) {
          const hNorm = normalizeQuery(heading);
          if (hNorm.includes(normQ)) {
            scored.push({
              score: hNorm.startsWith(normQ) ? 92 : 78,
              row: {
                id: `heading:${f.path}::${heading}`,
                section: t.sectionHeadings,
                kind: "heading",
                label: heading,
                pathLabel: f.name,
                viewIcon: "heading",
                onSelect: () => {
                  onClose();
                  onOpenNote(f.path, { heading });
                },
              },
            });
          }
        }
      }
    }

    scored.sort(
      (a, b) =>
        b.score - a.score || a.row.label.localeCompare(b.row.label, locale)
    );

    return scored.slice(0, 24).map((s) => s.row);
  }, [
    normQ,
    activeFiles,
    fileMap,
    recentPaths,
    inboxCount,
    todayCount,
    upcomingCount,
    allTasksCount,
    hasDecisions,
    openDecisionsCount,
    latestDonePath,
    doneMonthCount,
    locale,
    t,
    onClose,
    onOpenDecisions,
    onOpenNote,
    onOpenTasksView,
  ]);

  useEffect(() => {
    if (!normQ) {
      setDeepMode(false);
      setDeepHits([]);
      setDeepLoading(false);
    }
  }, [normQ]);

  useEffect(() => {
    if (!normQ) return;
    if (!deepMode && pass1Rows.length > 0) return;

    let cancelled = false;
    setDeepLoading(true);
    const timer = window.setTimeout(() => {
      searchNotes(query.trim(), "deep")
        .then((hits) => {
          if (!cancelled) {
            setDeepHits(hits);
            setDeepLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setDeepHits([]);
            setDeepLoading(false);
          }
        });
    }, deepMode ? 80 : 130);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, normQ, deepMode, pass1Rows.length]);

  const effectiveDeep = Boolean(normQ) && (deepMode || pass1Rows.length === 0);

  const rows = useMemo<FindRow[]>(() => {
    if (!normQ) return pass1Rows;

    if (!effectiveDeep) {
      return [
        ...pass1Rows,
        {
          id: "action:deep-search",
          section: t.sectionContinue,
          kind: "deep-action",
          label: t.deepSearchAction(query.trim()),
          viewIcon: "search",
          badge: "Tab",
          onSelect: () => {
            setDeepMode(true);
            setActiveIndex(0);
          },
        },
      ];
    }

    const activeDeep: FindRow[] = [];
    const archiveDeep: FindRow[] = [];

    for (const hit of deepHits) {
      const isDone = isDonePath(hit.path);
      const row: FindRow = {
        id: `deep:${hit.path}`,
        section: hit.inArchive ? t.sectionArchive : t.sectionInText,
        kind: "page",
        label: hit.name,
        pathLabel: hit.path.replace(/\.md$/, ""),
        snippet: hit.snippet || undefined,
        icon: hit.frontmatter?.icon ? String(hit.frontmatter.icon) : undefined,
        badge: hit.inArchive ? (isDone ? "Done" : t.badgeArchive) : undefined,
        inArchive: hit.inArchive,
        onSelect: () => {
          onClose();
          onOpenNote(hit.path, hit.matchedHeading ? { heading: hit.matchedHeading } : undefined);
        },
      };
      if (hit.inArchive) archiveDeep.push(row);
      else activeDeep.push(row);
    }

    return [...activeDeep, ...archiveDeep];
  }, [normQ, query, pass1Rows, effectiveDeep, deepHits, t, onClose, onOpenNote]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (rows.length === 0) return 0;
      return Math.min(prev, rows.length - 1);
    });
  }, [rows.length]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, effectiveDeep]);

  useEffect(() => {
    const el = listRef.current?.querySelector(
      `[data-qf-idx="${activeIndex}"]`
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, rows.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown" || (e.ctrlKey && e.code === "KeyN")) {
      e.preventDefault();
      if (rows.length > 0) {
        setActiveIndex((i) => (i + 1) % rows.length);
      }
      return;
    }
    if (e.key === "ArrowUp" || (e.ctrlKey && e.code === "KeyP")) {
      e.preventDefault();
      if (rows.length > 0) {
        setActiveIndex((i) => (i - 1 + rows.length) % rows.length);
      }
      return;
    }
    if (e.key === "Tab" && normQ) {
      e.preventDefault();
      setDeepMode((v) => !v);
      setActiveIndex(0);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = rows[activeIndex];
      if (target) target.onSelect();
    }
  };

  const renderIcon = (row: FindRow) => {
    if (row.icon) {
      return <span className="qf-emoji">{row.icon}</span>;
    }
    switch (row.viewIcon) {
      case "inbox":
        return <Tray size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon inbox" />;
      case "today":
        return <Star size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon today" />;
      case "upcoming":
        return <CalendarBlank size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon upcoming" />;
      case "all":
        return <Stack size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon all" />;
      case "decisions":
        return <Table size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon decisions" />;
      case "logbook":
        return <BookBookmark size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="qf-icon logbook" />;
      case "heading":
        return <Hash size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="qf-icon muted" />;
      case "search":
        return <MagnifyingGlass size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="qf-icon accent" />;
      default:
        return <FileText size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="qf-icon muted" />;
    }
  };

  let lastSection = "";

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="search-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.quickFindAria}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="search-input-wrap">
          <MagnifyingGlass size={ICON_SIZE.md} weight={ICON_WEIGHT.ui} className="qf-search-glyph" />
          <input
            ref={inputRef}
            autoFocus
            className="search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (deepMode) setDeepMode(false);
            }}
            placeholder={t.quickFindPlaceholder}
          />
          {normQ && (
            <AppTooltip label={t.toggleSearchScope}>
              <button
                type="button"
                className={`qf-scope-pill ${effectiveDeep ? "active" : ""}`}
                onClick={() => {
                  setDeepMode((v) => !v);
                  inputRef.current?.focus();
                }}
              >
                {effectiveDeep ? t.scopeTextArchive : t.scopeTitles}
              </button>
            </AppTooltip>
          )}
        </div>

        <div className="search-list" ref={listRef}>
          {rows.map((row, idx) => {
            const showSection = row.section !== lastSection;
            lastSection = row.section;
            const isSelected = idx === activeIndex;
            return (
              <div key={row.id}>
                {showSection && (
                  <div className="qf-section-label">{row.section}</div>
                )}
                <button
                  type="button"
                  data-qf-idx={idx}
                  className={`search-item ${isSelected ? "selected" : ""} ${
                    row.kind === "deep-action" ? "deep-action" : ""
                  } ${row.inArchive ? "archived" : ""}`}
                  onMouseMove={(ev) => {
                    const prev = lastMousePosRef.current;
                    if (
                      !prev ||
                      Math.abs(prev.x - ev.clientX) > 2 ||
                      Math.abs(prev.y - ev.clientY) > 2
                    ) {
                      lastMousePosRef.current = { x: ev.clientX, y: ev.clientY };
                      if (activeIndex !== idx) setActiveIndex(idx);
                    }
                  }}
                  onClick={row.onSelect}
                >
                  <div className="search-item-head">
                    {renderIcon(row)}
                    <span className="qf-item-label">{row.label}</span>
                    {row.pathLabel && (
                      <span className="search-item-path">{row.pathLabel}</span>
                    )}
                    {row.badge && (
                      <span
                        className={`qf-badge ${
                          row.kind === "deep-action" ? "kbd" : ""
                        }`}
                      >
                        {row.badge}
                      </span>
                    )}
                  </div>
                  {row.snippet && (
                    <div className="search-item-snippet">{row.snippet}</div>
                  )}
                </button>
              </div>
            );
          })}

          {effectiveDeep && deepLoading && rows.length === 0 && (
            <div className="qf-empty">{t.searchingDeep}</div>
          )}

          {(!effectiveDeep || !deepLoading) && rows.length === 0 && (
            <div className="qf-empty">{t.nothingFound}</div>
          )}
        </div>

        <div className="qf-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t.qfSelect}
          </span>
          <span>
            <kbd>↵</kbd> {t.qfOpen}
          </span>
          {normQ && (
            <span>
              <kbd>Tab</kbd> {effectiveDeep ? t.qfTitlesOnly : t.qfTextArchive}
            </span>
          )}
          <span style={{ marginLeft: "auto" }}>
            <kbd>Esc</kbd> {t.qfClose}
          </span>
        </div>
      </div>
    </div>
  );
}
