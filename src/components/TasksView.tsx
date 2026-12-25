import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Flag,
  FolderKanban,
  Layers,
  ListChecks,
  Moon,
  Paperclip,
  Plus,
  Search,
  Star,
} from "lucide-react";
import {
  type AggregatedTask,
  type TaskSubItem,
} from "../api";
import { useLocale } from "../i18n";
import {
  addDaysIso,
  diffDaysIso,
  formatDeadlineCountdown,
  formatFullDate,
  formatShortDate,
} from "../utils/dateParser";
import {
  DatePickerPopover,
  type DateSelection,
} from "./DatePickerPopover";
import { InlineMarkdownText } from "./InlineMarkdownText";
import {
  AppTooltip,
  ICON_SIZE,
  ICON_STROKE,
  ICON_STROKE_CHECK,
  ICON_STROKE_HEADING,
} from "./ui";

export type TasksViewMode = "today" | "upcoming" | "all";

interface TasksViewProps {
  mode: TasksViewMode;
  todayIso: string;
  tasks: AggregatedTask[];
  loading: boolean;
  onMutate: (payload: {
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
  }) => Promise<void>;
  onArchiveFiles: (filePaths: string[]) => Promise<void>;
  onOpenNote: (path: string, opts?: { heading?: string }) => void;
  onSwitchMode: (mode: TasksViewMode) => void;
  onOpenQuickEntry: (preset?: { when?: string | null; evening?: boolean }) => void;
}

const AREA_PRIORITY: Record<string, number> = {
  ToDo: 0,
  Projects: 1,
  Personal: 2,
};

function isTaskToday(t: AggregatedTask, todayIso: string): boolean {
  if (t.someday) return false;
  if (t.when && t.when <= todayIso) return true;
  if (t.evening && !t.when) return true;
  if (t.deadline && t.deadline <= todayIso && (!t.when || t.when <= todayIso)) {
    return true;
  }
  return false;
}

function isTaskUpcoming(t: AggregatedTask, todayIso: string): boolean {
  if (t.someday) return false;
  if (t.when && t.when > todayIso) return true;
  if (t.deadline) return true;
  return false;
}

function ackStorageKey(todayIso: string): string {
  return `notes-acked-today-${todayIso}`;
}

export function TasksView({
  mode,
  todayIso,
  tasks,
  loading,
  onMutate,
  onArchiveFiles,
  onOpenNote,
  onSwitchMode,
  onOpenQuickEntry,
}: TasksViewProps) {
  const { locale, t } = useLocale();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [keepInViewKey, setKeepInViewKey] = useState<string | null>(null);
  const [sessionCheckedKeys, setSessionCheckedKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [archiving, setArchiving] = useState(false);

  const [groupBySource, setGroupBySource] = useState<boolean>(() => {
    return localStorage.getItem("notes-today-grouped") !== "0";
  });
  const [upcomingTab, setUpcomingTab] = useState<"dates" | "deadlines">("dates");
  const [allTab, setAllTab] = useState<"active" | "someday">("active");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [filterText, setFilterText] = useState("");

  const [titleDraft, setTitleDraft] = useState("");
  const [newSubtask, setNewSubtask] = useState("");
  const [picker, setPicker] = useState<{
    mode: "when" | "deadline";
    task: AggregatedTask;
    anchorRect: { top: number; left: number; bottom: number; right: number };
  } | null>(null);

  // Highlight dot for tasks newly surfaced in Today (dismissed per day)
  const [ackedToday, setAckedToday] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(ackStorageKey(todayIso));
      if (raw) return new Set(JSON.parse(raw));
    } catch {
      // ignore
    }
    return new Set();
  });

  const ackTask = useCallback(
    (taskKey: string) => {
      setAckedToday((prev) => {
        if (prev.has(taskKey)) return prev;
        const next = new Set(prev);
        next.add(taskKey);
        try {
          localStorage.setItem(ackStorageKey(todayIso), JSON.stringify([...next]));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [todayIso]
  );

  useEffect(() => {
    setExpandedKey(null);
    setKeepInViewKey(null);
    setPicker(null);
    setTagFilter(null);
    setFilterText("");
  }, [mode]);

  useEffect(() => {
    localStorage.setItem("notes-today-grouped", groupBySource ? "1" : "0");
  }, [groupBySource]);

  useEffect(() => {
    if (!expandedKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !picker) {
        setExpandedKey(null);
        setKeepInViewKey(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedKey, picker]);

  const keyOf = (task: AggregatedTask) => `${task.filePath}::${task.lineIndex}`;

  const expandedTask = useMemo(
    () => tasks.find((task) => keyOf(task) === expandedKey) || null,
    [tasks, expandedKey]
  );

  useEffect(() => {
    if (expandedTask) {
      setTitleDraft(expandedTask.title);
      setNewSubtask("");
    }
  }, [expandedTask?.id, expandedTask?.title]);

  const baseTasks = useMemo(
    () =>
      tasks.filter(
        (task) =>
          !task.checked ||
          sessionCheckedKeys.has(keyOf(task)) ||
          keyOf(task) === expandedKey
      ),
    [tasks, sessionCheckedKeys, expandedKey]
  );

  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of baseTasks) {
      if (allTab === "someday" ? !task.someday : task.someday) continue;
      if (task.checked) continue;
      counts.set(task.area, (counts.get(task.area) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => {
      const pa = AREA_PRIORITY[a[0]] ?? 50;
      const pb = AREA_PRIORITY[b[0]] ?? 50;
      if (pa !== pb) return pa - pb;
      return a[0].localeCompare(b[0], locale);
    });
  }, [baseTasks, allTab, locale]);

  const modeTasks = useMemo(() => {
    const matchesMode = (task: AggregatedTask) => {
      if (keyOf(task) === keepInViewKey && keyOf(task) === expandedKey) return true;
      if (mode === "today") return isTaskToday(task, todayIso);
      if (mode === "upcoming") {
        if (upcomingTab === "deadlines") return Boolean(task.deadline);
        return isTaskUpcoming(task, todayIso);
      }
      return allTab === "someday" ? task.someday : !task.someday;
    };
    return baseTasks.filter(matchesMode);
  }, [
    baseTasks,
    mode,
    todayIso,
    upcomingTab,
    allTab,
    keepInViewKey,
    expandedKey,
  ]);

  // Show tag filter bar only when tags exist in current view
  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const task of modeTasks) {
      for (const tag of task.tags) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b, locale));
  }, [modeTasks, locale]);

  const filteredTasks = useMemo(() => {
    const q = filterText.trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
    return modeTasks.filter((task) => {
      if (keyOf(task) === keepInViewKey && keyOf(task) === expandedKey) return true;
      if (mode === "all" && areaFilter !== "all" && task.area !== areaFilter) {
        return false;
      }
      if (tagFilter && !task.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${task.title} ${task.fileName} ${task.section} ${task.noteLines.join(" ")}`
          .toLocaleLowerCase("ru")
          .replace(/ё/g, "е");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    modeTasks,
    mode,
    areaFilter,
    tagFilter,
    filterText,
    keepInViewKey,
    expandedKey,
  ]);

  const checkedVisible = useMemo(
    () => filteredTasks.filter((task) => task.checked),
    [filteredTasks]
  );

  const handleToggleTask = async (task: AggregatedTask) => {
    const k = keyOf(task);
    ackTask(k);
    const nextChecked = !task.checked;
    setSessionCheckedKeys((prev) => {
      const next = new Set(prev);
      if (nextChecked) next.add(k);
      else next.delete(k);
      return next;
    });
    await onMutate({
      filePath: task.filePath,
      lineIndex: task.lineIndex,
      rawLine: task.rawLine,
      action: "toggle",
      checked: nextChecked,
    });
  };

  const handleToggleSubtask = async (
    task: AggregatedTask,
    sub: TaskSubItem
  ) => {
    ackTask(keyOf(task));
    await onMutate({
      filePath: task.filePath,
      lineIndex: sub.lineIndex,
      rawLine: sub.rawLine,
      action: "toggle",
      checked: !sub.checked,
    });
  };

  const handleApplyDate = async (task: AggregatedTask, sel: DateSelection) => {
    const k = keyOf(task);
    ackTask(k);
    if (expandedKey === k) {
      setKeepInViewKey(k);
    }
    await onMutate({
      filePath: task.filePath,
      lineIndex: task.lineIndex,
      rawLine: task.rawLine,
      action: "update",
      ...sel,
    });
  };

  const handleCommitTitle = async (task: AggregatedTask) => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === task.title) {
      setTitleDraft(task.title);
      return;
    }
    await onMutate({
      filePath: task.filePath,
      lineIndex: task.lineIndex,
      rawLine: task.rawLine,
      action: "update",
      title: trimmed,
    });
  };

  const handleAddSubtask = async (task: AggregatedTask) => {
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    setNewSubtask("");
    await onMutate({
      filePath: task.filePath,
      lineIndex: task.lineIndex,
      rawLine: task.rawLine,
      action: "add-subtask",
      text: trimmed,
    });
  };

  const handleArchiveChecked = async () => {
    if (checkedVisible.length === 0 || archiving) return;
    setArchiving(true);
    try {
      const paths = [...new Set(checkedVisible.map((task) => task.filePath))];
      await onArchiveFiles(paths);
      setSessionCheckedKeys(new Set());
      setExpandedKey(null);
      setKeepInViewKey(null);
    } finally {
      setArchiving(false);
    }
  };

  const openPicker = (
    e: React.MouseEvent,
    pickerMode: "when" | "deadline",
    task: AggregatedTask
  ) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPicker({
      mode: pickerMode,
      task,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      },
    });
  };

  const renderTaskRow = (
    task: AggregatedTask,
    opts?: { hideSource?: boolean; showQuickStar?: boolean }
  ) => {
    const k = keyOf(task);
    const isOpen = expandedKey === k;
    const subTotal = task.subtasks.length;
    const subDone = task.subtasks.filter((s) => s.checked).length;
    const deadlineInfo = task.deadline
      ? formatDeadlineCountdown(task.deadline, todayIso, locale)
      : null;

    const showYellowDot =
      mode === "today" &&
      !task.checked &&
      !ackedToday.has(k) &&
      (task.when === todayIso || task.deadline === todayIso);

    const whenLabel = task.someday
      ? t.somedayTab
      : task.evening
        ? t.evening
        : task.when
          ? formatShortDate(task.when, todayIso, locale)
          : null;

    if (isOpen) {
      return (
        <div
          key={k}
          className="tv-sheet"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="tv-sheet-head">
            <button
              type="button"
              className={`tv-check ${task.checked ? "checked" : ""}`}
              onClick={() => handleToggleTask(task)}
              aria-label={task.checked ? t.uncheckTaskAria : t.checkTaskAria}
            >
              {task.checked && <Check size={ICON_SIZE.xs} strokeWidth={ICON_STROKE_CHECK} />}
            </button>
            <input
              className={`tv-sheet-title ${task.checked ? "checked" : ""}`}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => handleCommitTitle(task)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              aria-label={t.taskTitleAria}
            />
            <AppTooltip label={t.openFileTitle(task.filePath)}>
              <button
                type="button"
                className="tv-source-link"
                onClick={() =>
                  onOpenNote(
                    task.filePath,
                    task.section ? { heading: task.section } : undefined
                  )
                }
              >
                {task.fileIcon && <span style={{ flexShrink: 0 }}>{task.fileIcon}</span>}
                <span className="tv-source-link-text">
                  {task.fileName}
                  {task.section ? ` · ${task.section}` : ""}
                </span>
                <ExternalLink size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} style={{ flexShrink: 0 }} />
              </button>
            </AppTooltip>
          </div>

          {task.noteLines.length > 0 && (
            <div className="tv-sheet-notes">
              {task.noteLines.map((line, idx) => (
                <p key={idx}>
                  <InlineMarkdownText
                    text={line}
                    sourcePath={task.filePath}
                    onNavigateNote={(p) => onOpenNote(p)}
                  />
                </p>
              ))}
            </div>
          )}

          {task.images.length > 0 && (
            <div className="tv-sheet-images">
              {task.images.map((img, idx) => (
                <a
                  key={idx}
                  href={img.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tv-sheet-img-wrap"
                >
                  <img src={img.url} alt={img.alt} loading="lazy" />
                </a>
              ))}
            </div>
          )}

          <div className="tv-checklist">
            {task.subtasks.map((sub) => (
              <div
                key={`${sub.lineIndex}-${sub.text}`}
                className={`tv-sub-row ${sub.checked ? "checked" : ""}`}
              >
                <button
                  type="button"
                  className={`tv-sub-circle ${sub.checked ? "checked" : ""}`}
                  onClick={() => handleToggleSubtask(task, sub)}
                  aria-label={sub.checked ? t.uncheckStepAria : t.checkStepAria}
                >
                  {sub.checked && <Check size={10} strokeWidth={ICON_STROKE_CHECK} />}
                </button>
                <span className="tv-sub-text">
                  <InlineMarkdownText
                    text={sub.text}
                    sourcePath={task.filePath}
                    onNavigateNote={(p) => onOpenNote(p)}
                  />
                </span>
              </div>
            ))}
            <div className="tv-sub-add">
              <Plus size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} className="tv-sub-add-ico" />
              <input
                className="tv-sub-input"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newSubtask.trim()) {
                    e.preventDefault();
                    handleAddSubtask(task);
                  }
                }}
                placeholder={t.addStepPlaceholder}
              />
            </div>
          </div>

          <div className="tv-sheet-footer">
            <button
              type="button"
              className={`tv-meta-btn ${
                task.evening
                  ? "evening"
                  : task.when === todayIso
                    ? "today"
                    : task.when || task.someday
                      ? "set"
                      : ""
              }`}
              onClick={(e) => openPicker(e, "when", task)}
            >
              {task.evening ? (
                <Moon size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              ) : task.when === todayIso ? (
                <Star size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              ) : task.someday ? (
                <Archive size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              ) : (
                <Calendar size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              )}
              <span>{whenLabel || t.whenBtn}</span>
            </button>

            <div className="tv-sheet-footer-right">
              <button
                type="button"
                className={`tv-meta-btn ${
                  deadlineInfo ? `deadline-${deadlineInfo.tone}` : ""
                }`}
                onClick={(e) => openPicker(e, "deadline", task)}
              >
                <Flag size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                <span>
                  {deadlineInfo
                    ? (() => {
                        const short = formatShortDate(task.deadline!, todayIso, locale);
                        const d = diffDaysIso(task.deadline!, todayIso);
                        if (d > 1) return `${short} · ${t.daysShort(d)}`;
                        if (short.toLowerCase() === deadlineInfo.text.toLowerCase()) {
                          return short;
                        }
                        return `${short} · ${deadlineInfo.text}`;
                      })()
                    : t.deadlineBtn}
                </span>
              </button>
              <button
                type="button"
                className="tv-collapse-btn"
                onClick={() => {
                  setExpandedKey(null);
                  setKeepInViewKey(null);
                }}
              >
                {t.collapseBtn}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        key={k}
        className={`tv-row ${task.checked ? "checked" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          ackTask(k);
          setKeepInViewKey(null);
          setExpandedKey(k);
        }}
      >
        <button
          type="button"
          className={`tv-check ${task.checked ? "checked" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            handleToggleTask(task);
          }}
          aria-label={task.checked ? t.uncheckTaskAria : t.checkTaskAria}
        >
          {task.checked && <Check size={11} strokeWidth={3} />}
        </button>

        {showYellowDot && (
          <AppTooltip label={t.yellowDotTitle}>
            <span className="tv-yellow-dot" />
          </AppTooltip>
        )}

        <div className="tv-row-main">
          <span className="tv-row-title">
            <InlineMarkdownText
              text={task.title}
              sourcePath={task.filePath}
              onNavigateNote={(p) => onOpenNote(p)}
            />
          </span>
        </div>

        <div className="tv-row-meta">
          {subTotal > 0 && (
            <AppTooltip label={t.stepsTitle(subDone, subTotal)}>
              <span className="tv-meta-chip">
                <ListChecks size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                <span>
                  {subDone}/{subTotal}
                </span>
              </span>
            </AppTooltip>
          )}
          {task.noteLines.length > 0 && (
            <AppTooltip label={t.hasNoteTitle}>
              <span className="tv-meta-chip icon-only">
                <FileText size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
              </span>
            </AppTooltip>
          )}
          {task.images.length > 0 && (
            <AppTooltip label={t.attachmentsTitle(task.images.length)}>
              <span className="tv-meta-chip">
                <Paperclip size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                {task.images.length > 1 && <span>{task.images.length}</span>}
              </span>
            </AppTooltip>
          )}
          {!opts?.hideSource && (
            <AppTooltip label={task.filePath}>
              <span className="tv-source-tag">
                {task.fileName}
              </span>
            </AppTooltip>
          )}
          {mode !== "today" && whenLabel && (
            <AppTooltip label={t.changeWhenTitle}>
              <button
                type="button"
                className={`tv-when-pill ${
                  task.evening
                    ? "evening"
                    : task.when === todayIso
                      ? "today"
                      : ""
                }`}
                onClick={(e) => openPicker(e, "when", task)}
              >
                {task.evening ? (
                  <Moon size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                ) : task.when === todayIso ? (
                  <Star size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                ) : null}
                <span>{whenLabel}</span>
              </button>
            </AppTooltip>
          )}
          {deadlineInfo && (
            <AppTooltip label={t.deadlineTitle(task.deadline!)}>
              <button
                type="button"
                className={`tv-deadline-pill ${deadlineInfo.tone}`}
                onClick={(e) => openPicker(e, "deadline", task)}
              >
                <Flag size={ICON_SIZE.xs} strokeWidth={ICON_STROKE} />
                <span>{deadlineInfo.text}</span>
              </button>
            </AppTooltip>
          )}
          {opts?.showQuickStar &&
            !task.checked &&
            task.when !== todayIso && (
              <AppTooltip label={t.pullToToday}>
                <button
                  type="button"
                  className="tv-quick-star"
                  aria-label={t.pullToToday}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleApplyDate(task, {
                      when: todayIso,
                      evening: false,
                      someday: false,
                    });
                  }}
                >
                  <Star size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                </button>
              </AppTooltip>
            )}
        </div>
      </div>
    );
  };

  const renderBody = () => {
    if (loading && tasks.length === 0) {
      return <div className="tv-empty-muted">{t.loadingTasks}</div>;
    }

    if (mode === "today") {
      const daytime = filteredTasks.filter((task) => !task.evening);
      const evening = filteredTasks.filter((task) => task.evening);

      if (daytime.length === 0 && evening.length === 0) {
        return (
          <div className="tv-empty-state">
            <Star size={ICON_SIZE.xl} strokeWidth={ICON_STROKE} className="tv-empty-ico" />
            <p className="tv-empty-title">{t.todayEmptyTitle}</p>
            <p className="tv-empty-sub">{t.todayEmptySub}</p>
            <div className="tv-empty-actions">
              <button
                type="button"
                className="tv-primary-btn"
                onClick={() => onSwitchMode("all")}
              >
                {t.pickFromAll}
              </button>
              <button
                type="button"
                className="tv-secondary-btn"
                onClick={() => onOpenQuickEntry({ when: todayIso })}
              >
                {t.newForToday}
              </button>
            </div>
          </div>
        );
      }

      const renderDaytime = () => {
        if (!groupBySource) {
          return (
            <div className="tv-group-list">
              {daytime.map((task) => renderTaskRow(task))}
            </div>
          );
        }
        const byFile = new Map<string, AggregatedTask[]>();
        for (const task of daytime) {
          const list = byFile.get(task.filePath) || [];
          list.push(task);
          byFile.set(task.filePath, list);
        }
        return [...byFile.entries()].map(([filePath, list]) => {
          const first = list[0];
          return (
            <section className="tv-section" key={filePath}>
              <button
                type="button"
                className="tv-heading-btn"
                onClick={() => onOpenNote(filePath)}
              >
                {first.fileIcon && <span>{first.fileIcon}</span>}
                <span>{first.fileName}</span>
                <small>{list.length}</small>
              </button>
              <div className="tv-group-list">
                {list.map((task) => renderTaskRow(task, { hideSource: true }))}
              </div>
            </section>
          );
        });
      };

      return (
        <>
          {daytime.length > 0 && renderDaytime()}
          {evening.length > 0 && (
            <section className="tv-section evening-section">
              <div className="tv-heading evening">
                <Moon size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                <span>{t.evening}</span>
                <small>{evening.length}</small>
              </div>
              <div className="tv-group-list">
                {evening.map((task) => renderTaskRow(task))}
              </div>
            </section>
          )}
        </>
      );
    }

    if (mode === "upcoming") {
      if (filteredTasks.length === 0) {
        return (
          <div className="tv-empty-state">
            <Calendar size={ICON_SIZE.xl} strokeWidth={ICON_STROKE} className="tv-empty-ico muted" />
            <p className="tv-empty-title">
              {upcomingTab === "deadlines"
                ? t.upcomingDeadlinesEmpty
                : t.upcomingDatesEmpty}
            </p>
            <p className="tv-empty-sub">{t.upcomingEmptySub}</p>
            <div className="tv-empty-actions">
              <button
                type="button"
                className="tv-secondary-btn"
                onClick={() => onSwitchMode("all")}
              >
                {t.goToAllTasks}
              </button>
            </div>
          </div>
        );
      }

      if (upcomingTab === "deadlines") {
        const sorted = [...filteredTasks].sort((a, b) =>
          (a.deadline || "9999").localeCompare(b.deadline || "9999")
        );
        return (
          <div className="tv-group-list">
            {sorted.map((task) => renderTaskRow(task))}
          </div>
        );
      }

      const tomorrowIso = addDaysIso(todayIso, 1);
      const weekEndIso = addDaysIso(todayIso, 7);
      const tomorrowShort = formatFullDate(tomorrowIso, locale);
      const buckets: Array<{ id: string; label: string; items: AggregatedTask[] }> = [
        { id: "overdue", label: t.bucketOverdueToday, items: [] },
        { id: "tomorrow", label: t.bucketTomorrow(tomorrowShort), items: [] },
        { id: "week", label: t.bucketWeek, items: [] },
        { id: "later", label: t.bucketLater, items: [] },
      ];

      for (const task of filteredTasks) {
        const anchor = task.when || task.deadline || "9999-12-31";
        if (anchor <= todayIso) buckets[0].items.push(task);
        else if (anchor === tomorrowIso) buckets[1].items.push(task);
        else if (anchor <= weekEndIso) buckets[2].items.push(task);
        else buckets[3].items.push(task);
      }

      for (const b of buckets) {
        b.items.sort((a, b2) => {
          const da = a.when || a.deadline || "9999";
          const db = b2.when || b2.deadline || "9999";
          return da.localeCompare(db);
        });
      }

      return buckets
        .filter((b) => b.items.length > 0)
        .map((b) => (
          <section className="tv-section" key={b.id}>
            <div className={`tv-heading ${b.id === "overdue" ? "danger" : ""}`}>
              <span>{b.label}</span>
              <small>{b.items.length}</small>
            </div>
            <div className="tv-group-list">
              {b.items.map((task) => renderTaskRow(task))}
            </div>
          </section>
        ));
    }

    if (filteredTasks.length === 0) {
      return (
        <div className="tv-empty-muted">
          {filterText.trim()
            ? t.filterEmpty
            : allTab === "someday"
              ? t.somedayEmpty
              : t.noOpenTasks}
        </div>
      );
    }

    const groups = new Map<
      string,
      { label: string; icon: string; filePath: string; heading?: string; items: AggregatedTask[] }
    >();

    for (const task of filteredTasks) {
      const groupKey =
        task.filePath === "ToDo.md" && task.section
          ? `ToDo.md::${task.section}`
          : task.filePath;
      let g = groups.get(groupKey);
      if (!g) {
        g = {
          label:
            task.filePath === "ToDo.md" && task.section
              ? task.section
              : task.fileName,
          icon: task.filePath === "ToDo.md" && task.section ? "" : task.fileIcon,
          filePath: task.filePath,
          heading: task.filePath === "ToDo.md" && task.section ? task.section : undefined,
          items: [],
        };
        groups.set(groupKey, g);
      }
      g.items.push(task);
    }

    const orderedGroups = [...groups.values()].sort((a, b) => {
      if (a.filePath === "ToDo.md" && b.filePath !== "ToDo.md") return -1;
      if (b.filePath === "ToDo.md" && a.filePath !== "ToDo.md") return 1;
      if (a.filePath === "ToDo.md" && b.filePath === "ToDo.md") return 0;
      const areaA = a.filePath.split("/")[0].replace(/\.md$/, "");
      const areaB = b.filePath.split("/")[0].replace(/\.md$/, "");
      const pa = AREA_PRIORITY[areaA] ?? 50;
      const pb = AREA_PRIORITY[areaB] ?? 50;
      if (pa !== pb) return pa - pb;
      return b.items.length - a.items.length;
    });

    return orderedGroups.map((g) => (
      <section
        className="tv-section"
        key={`${g.filePath}::${g.heading || ""}`}
      >
        <button
          type="button"
          className="tv-heading-btn"
          onClick={() =>
            onOpenNote(
              g.filePath,
              g.heading ? { heading: g.heading } : undefined
            )
          }
        >
          {g.icon && <span>{g.icon}</span>}
          <span>{g.label}</span>
          {g.filePath !== "ToDo.md" && g.filePath.includes("/") && (
            <span className="tv-heading-path">
              {g.filePath.split("/").slice(0, -1).join(" / ")}
            </span>
          )}
          <small>{g.items.length}</small>
        </button>
        <div className="tv-group-list">
          {g.items.map((task) =>
            renderTaskRow(task, { hideSource: true, showQuickStar: true })
          )}
        </div>
      </section>
    ));
  };

  const todayFormatted = useMemo(
    () => formatFullDate(todayIso, locale),
    [todayIso, locale]
  );
  const overdueDeadlineCount = useMemo(
    () =>
      tasks.filter(
        (task) =>
          !task.checked && task.deadline && diffDaysIso(task.deadline, todayIso) < 0
      ).length,
    [tasks, todayIso]
  );

  return (
    <div
      className="tv-scroll"
      onClick={() => {
        if (expandedKey) {
          setExpandedKey(null);
          setKeepInViewKey(null);
        }
      }}
    >
      <div className="tv-inner">
        <header className="tv-header">
          <div className="tv-header-left">
            <div className="tv-title-row">
              {mode === "today" ? (
                <Star size={ICON_SIZE.lg} strokeWidth={ICON_STROKE_HEADING} className="tv-head-ico today" />
              ) : mode === "upcoming" ? (
                <Calendar size={ICON_SIZE.lg} strokeWidth={ICON_STROKE_HEADING} className="tv-head-ico upcoming" />
              ) : (
                <Layers size={ICON_SIZE.lg} strokeWidth={ICON_STROKE_HEADING} className="tv-head-ico all" />
              )}
              <h1 className="tv-title">
                {mode === "today"
                  ? t.today
                  : mode === "upcoming"
                    ? t.upcoming
                    : t.allTasks}
              </h1>
              {mode === "today" && (
                <span className="tv-date-sub">{todayFormatted}</span>
              )}
            </div>
          </div>

          <div className="tv-header-actions" onClick={(e) => e.stopPropagation()}>
            {checkedVisible.length > 0 && (
              <AppTooltip
                label={t.moveDoneTitle(checkedVisible.length).replace(/\s*\(⌘⇧L\)/, "")}
                shortcut="⌘⇧L"
              >
                <button
                  type="button"
                  className="archive-done-btn"
                  disabled={archiving}
                  onClick={handleArchiveChecked}
                >
                  <CheckCircle2 size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                  <span>
                    {archiving
                      ? t.movingDone
                      : t.moveDoneBtn(checkedVisible.length)}
                  </span>
                </button>
              </AppTooltip>
            )}
            {mode === "today" && (
              <AppTooltip label={t.groupByProjectTitle}>
                <button
                  type="button"
                  className={`tv-ghost-btn ${groupBySource ? "active" : ""}`}
                  onClick={() => setGroupBySource((v) => !v)}
                >
                  <FolderKanban size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
                  <span>{t.groupByProject}</span>
                </button>
              </AppTooltip>
            )}
            <button
              type="button"
              className="tv-ghost-btn"
              onClick={() =>
                onOpenQuickEntry(mode === "today" ? { when: todayIso } : undefined)
              }
            >
              <Plus size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              <span>{t.addTaskBtn}</span>
            </button>
          </div>
        </header>

        {mode === "upcoming" && (
          <div className="tv-subbar" onClick={(e) => e.stopPropagation()}>
            <div className="tv-pills">
              <button
                type="button"
                className={`tv-pill ${upcomingTab === "dates" ? "active" : ""}`}
                onClick={() => setUpcomingTab("dates")}
              >
                {t.byDates}
              </button>
              <button
                type="button"
                className={`tv-pill ${upcomingTab === "deadlines" ? "active" : ""}`}
                onClick={() => setUpcomingTab("deadlines")}
              >
                {t.deadlines}
                {overdueDeadlineCount > 0 && (
                  <span className="tv-pill-alert">{overdueDeadlineCount}</span>
                )}
              </button>
            </div>
          </div>
        )}

        {mode === "all" && (
          <div className="tv-subbar" onClick={(e) => e.stopPropagation()}>
            <div className="tv-pills">
              <button
                type="button"
                className={`tv-pill ${allTab === "active" ? "active" : ""}`}
                onClick={() => {
                  setAllTab("active");
                  setAreaFilter("all");
                }}
              >
                {t.activeTab}
              </button>
              <button
                type="button"
                className={`tv-pill ${allTab === "someday" ? "active" : ""}`}
                onClick={() => {
                  setAllTab("someday");
                  setAreaFilter("all");
                }}
              >
                {t.somedayTab}
              </button>
            </div>

            <label className="tv-filter-input-wrap">
              <Search size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} />
              <input
                className="tv-filter-input"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={t.filterPlaceholder}
              />
            </label>
          </div>
        )}

        {mode === "all" && areas.length > 1 && (
          <div className="tv-area-bar" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`tv-chip-btn ${areaFilter === "all" ? "active" : ""}`}
              onClick={() => setAreaFilter("all")}
            >
              {t.allChip}
            </button>
            {areas.map(([area, count]) => (
              <button
                key={area}
                type="button"
                className={`tv-chip-btn ${areaFilter === area ? "active" : ""}`}
                onClick={() => setAreaFilter(area)}
              >
                <span>{area}</span>
                <small>{count}</small>
              </button>
            ))}
          </div>
        )}

        {availableTags.length > 0 && (
          <div className="tv-tag-bar" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`tv-chip-btn ${tagFilter === null ? "active" : ""}`}
              onClick={() => setTagFilter(null)}
            >
              {t.allTags}
            </button>
            {availableTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`tv-chip-btn ${tagFilter === tag ? "active" : ""}`}
                onClick={() => setTagFilter((cur) => (cur === tag ? null : tag))}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        <div className="tv-body">{renderBody()}</div>
      </div>

      {picker && (
        <DatePickerPopover
          mode={picker.mode}
          todayIso={todayIso}
          currentWhen={picker.task.when}
          currentEvening={picker.task.evening}
          currentSomeday={picker.task.someday}
          currentDeadline={picker.task.deadline}
          anchorRect={picker.anchorRect}
          onSelect={(sel) => handleApplyDate(picker.task, sel)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
