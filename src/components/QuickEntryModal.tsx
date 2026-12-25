import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  CalendarBlank,
  CheckSquare,
  FileText,
  Flag,
  Moon,
  Star,
  Tray,
  X,
} from "@phosphor-icons/react";
import { createQuickEntry, type TreeNode } from "../api";
import { useLocale } from "../i18n";
import { formatShortDate } from "../utils/dateParser";
import { isArchivedPath } from "../utils/paths";
import { DatePickerPopover } from "./DatePickerPopover";
import { AppTooltip, ICON_SIZE, ICON_WEIGHT, IconButton } from "./ui";

interface QuickEntryModalProps {
  files: TreeNode[];
  currentNotePath: string | null;
  todayIso: string;
  initialWhen?: string | null;
  initialEvening?: boolean;
  onSubmitted: (res: {
    path: string;
    content: string;
    frontmatter: Record<string, unknown>;
    mtime: number;
    targetLabel: string;
  }) => void;
  onClose: () => void;
}

type DestMode = "inbox" | "todo" | "page";

const LS_MODE_KEY = "notes-qe-mode";
const LS_HEADING_KEY = "notes-qe-todo-heading";
const LS_PAGE_KEY = "notes-qe-page";

export function QuickEntryModal({
  files,
  currentNotePath,
  todayIso,
  initialWhen,
  initialEvening,
  onSubmitted,
  onClose,
}: QuickEntryModalProps) {
  const { locale, t } = useLocale();

  const activePages = useMemo(
    () =>
      files
        .filter(
          (f) =>
            !isArchivedPath(f.path) &&
            f.path !== "Inbox.md" &&
            f.path !== "ToDo.md"
        )
        .sort((a, b) => a.path.localeCompare(b.path, locale, { numeric: true })),
    [files, locale]
  );

  const todoFile = useMemo(
    () => files.find((f) => f.path === "ToDo.md") || null,
    [files]
  );

  const [mode, setMode] = useState<DestMode>(() => {
    if (initialWhen || initialEvening) return "todo";
    const saved = localStorage.getItem(LS_MODE_KEY);
    if (saved === "inbox" || saved === "todo" || saved === "page") return saved;
    return "todo";
  });

  const [selectedPage, setSelectedPage] = useState<string>(() => {
    if (
      currentNotePath &&
      currentNotePath !== "Inbox.md" &&
      currentNotePath !== "ToDo.md" &&
      !isArchivedPath(currentNotePath)
    ) {
      return currentNotePath;
    }
    const saved = localStorage.getItem(LS_PAGE_KEY);
    if (saved && activePages.some((f) => f.path === saved)) return saved;
    return activePages[0]?.path || "";
  });

  const targetFile = useMemo(() => {
    if (mode === "todo") return todoFile;
    if (mode === "page") {
      return activePages.find((f) => f.path === selectedPage) || null;
    }
    return null;
  }, [mode, todoFile, activePages, selectedPage]);

  const headings = useMemo(() => targetFile?.headings ?? [], [targetFile]);

  const [selectedHeading, setSelectedHeading] = useState<string>(() => {
    const saved = localStorage.getItem(LS_HEADING_KEY) || "";
    if (saved && todoFile?.headings?.includes(saved)) return saved;
    return todoFile?.headings?.[0] || "";
  });

  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState<string | null>(initialWhen ?? null);
  const [evening, setEvening] = useState<boolean>(Boolean(initialEvening));
  const [someday, setSomeday] = useState<boolean>(false);
  const [deadline, setDeadline] = useState<string | null>(null);
  const [datePicker, setDatePicker] = useState<{
    mode: "when" | "deadline";
    anchorRect: { top: number; left: number; bottom: number; right: number };
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (mode === "todo") {
      const saved = localStorage.getItem(LS_HEADING_KEY) || "";
      if (saved && headings.includes(saved)) setSelectedHeading(saved);
      else setSelectedHeading(headings[0] || "");
    } else if (mode === "page") {
      setSelectedHeading("");
    }
  }, [mode, selectedPage, headings]);

  useEffect(() => {
    localStorage.setItem(LS_MODE_KEY, mode);
  }, [mode]);

  useEffect(() => {
    if (selectedPage) localStorage.setItem(LS_PAGE_KEY, selectedPage);
  }, [selectedPage]);

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed || saving) return;

    const target =
      mode === "inbox" ? "inbox" : mode === "todo" ? "todo" : selectedPage;
    if (!target) return;

    setSaving(true);
    setError(null);
    try {
      if (mode === "todo" && selectedHeading) {
        localStorage.setItem(LS_HEADING_KEY, selectedHeading);
      }
      const res = await createQuickEntry({
        target,
        text: trimmed,
        note: note.trim() || undefined,
        heading: mode !== "inbox" && selectedHeading ? selectedHeading : undefined,
        asTask: mode !== "inbox",
        when: mode !== "inbox" ? when : undefined,
        evening: mode !== "inbox" ? evening : undefined,
        someday: mode !== "inbox" ? someday : undefined,
        deadline: mode !== "inbox" ? deadline : undefined,
      });
      const label =
        mode === "inbox"
          ? t.inbox
          : mode === "todo"
            ? selectedHeading
              ? `${t.tasksTab} → ${selectedHeading}`
              : t.tasksTab
            : target.replace(/\.md$/, "");
      onSubmitted({ ...res, targetLabel: label });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.saveFailed);
      setSaving(false);
    }
  };

  const handleModalKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      onKeyDown={handleModalKeyDown}
    >
      <div
        className="qe-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.quickEntry}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qe-head">
          <div className="qe-dest-tabs" role="tablist" aria-label={t.saveToAria}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "inbox"}
              className={`qe-dest-btn ${mode === "inbox" ? "active" : ""}`}
              onClick={() => {
                setMode("inbox");
                titleInputRef.current?.focus();
              }}
            >
              <Tray size={ICON_SIZE.sm} weight={mode === "inbox" ? ICON_WEIGHT.nav : ICON_WEIGHT.ui} />
              <span>{t.inbox}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "todo"}
              className={`qe-dest-btn ${mode === "todo" ? "active" : ""}`}
              onClick={() => {
                setMode("todo");
                titleInputRef.current?.focus();
              }}
            >
              <CheckSquare size={ICON_SIZE.sm} weight={mode === "todo" ? ICON_WEIGHT.nav : ICON_WEIGHT.ui} />
              <span>{t.tasksTab}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "page"}
              className={`qe-dest-btn ${mode === "page" ? "active" : ""}`}
              onClick={() => {
                setMode("page");
                titleInputRef.current?.focus();
              }}
            >
              <FileText size={ICON_SIZE.sm} weight={mode === "page" ? ICON_WEIGHT.nav : ICON_WEIGHT.ui} />
              <span>{t.pageTab}</span>
            </button>
          </div>
          <IconButton size="sm" tooltip={t.close} shortcut="Esc" onClick={onClose}>
            <X size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
          </IconButton>
        </div>

        <div className="qe-body">
          <input
            ref={titleInputRef}
            autoFocus
            className="qe-title-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === "Enter" && e.shiftKey) {
                e.preventDefault();
                noteInputRef.current?.focus();
              }
            }}
            placeholder={
              mode === "inbox" ? t.inboxPlaceholder : t.taskPlaceholder
            }
          />
          <textarea
            ref={noteInputRef}
            className="qe-note-input"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.noteDetailsPlaceholder}
          />
          {error && <div className="qe-error">{error}</div>}
        </div>

        <div className="qe-footer">
          <div className="qe-selectors">
            {mode === "page" && (
              <select
                className="qe-select"
                value={selectedPage}
                onChange={(e) => setSelectedPage(e.target.value)}
                aria-label={t.targetPageAria}
              >
                {activePages.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.path.replace(/\.md$/, "")}
                  </option>
                ))}
              </select>
            )}
            {mode !== "inbox" && headings.length > 0 && (
              <select
                className="qe-select"
                value={selectedHeading}
                onChange={(e) => setSelectedHeading(e.target.value)}
                aria-label={t.pageSectionAria}
              >
                {mode === "page" && <option value="">{t.appendBottom}</option>}
                {headings.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            )}
            {mode !== "inbox" && (
              <>
                <AppTooltip label={t.whenStartHead}>
                  <button
                    type="button"
                    className={`qe-date-btn ${
                      evening
                        ? "evening"
                        : when === todayIso
                          ? "today"
                          : when || someday
                            ? "set"
                            : ""
                    }`}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setDatePicker({
                        mode: "when",
                        anchorRect: {
                          top: r.top,
                          left: r.left,
                          bottom: r.bottom,
                          right: r.right,
                        },
                      });
                    }}
                  >
                    {evening ? (
                      <Moon size={ICON_SIZE.xs} weight={ICON_WEIGHT.nav} />
                    ) : when === todayIso ? (
                      <Star size={ICON_SIZE.xs} weight={ICON_WEIGHT.nav} />
                    ) : someday ? (
                      <Archive size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                    ) : (
                      <CalendarBlank size={ICON_SIZE.xs} weight={ICON_WEIGHT.ui} />
                    )}
                    <span>
                      {someday
                        ? t.somedayShort
                        : evening
                          ? t.evening
                          : when
                            ? formatShortDate(when, todayIso, locale)
                            : t.whenShort}
                    </span>
                  </button>
                </AppTooltip>
                <AppTooltip label={t.deadlineHead}>
                  <button
                    type="button"
                    className={`qe-date-btn ${deadline ? "deadline" : ""}`}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setDatePicker({
                        mode: "deadline",
                        anchorRect: {
                          top: r.top,
                          left: r.left,
                          bottom: r.bottom,
                          right: r.right,
                        },
                      });
                    }}
                  >
                    <Flag size={ICON_SIZE.xs} weight={deadline ? ICON_WEIGHT.nav : ICON_WEIGHT.ui} />
                    <span>
                      {deadline
                        ? formatShortDate(deadline, todayIso, locale)
                        : t.deadlineShort}
                    </span>
                  </button>
                </AppTooltip>
              </>
            )}
          </div>

          <button
            type="button"
            className="qe-submit-btn"
            disabled={!text.trim() || saving}
            onClick={handleSubmit}
          >
            <span>{saving ? t.saving : t.addBtn}</span>
            <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>

      {datePicker && (
        <DatePickerPopover
          mode={datePicker.mode}
          todayIso={todayIso}
          currentWhen={when}
          currentEvening={evening}
          currentSomeday={someday}
          currentDeadline={deadline}
          anchorRect={datePicker.anchorRect}
          onSelect={(sel) => {
            if (datePicker.mode === "when") {
              setWhen(sel.when ?? null);
              setEvening(Boolean(sel.evening));
              setSomeday(Boolean(sel.someday));
            } else {
              setDeadline(sel.deadline ?? null);
            }
          }}
          onClose={() => setDatePicker(null)}
        />
      )}
    </div>
  );
}
