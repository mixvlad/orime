import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  CalendarBlank,
  Flag,
  Moon,
  Star,
  Sun,
  X,
} from "@phosphor-icons/react";
import { useLocale } from "../i18n";
import { ICON_SIZE, ICON_WEIGHT, IconButton } from "./ui";
import {
  addDaysIso,
  isoToUtcDate,
  parseNaturalDate,
} from "../utils/dateParser";

export interface DateSelection {
  when?: string | null;
  evening?: boolean;
  someday?: boolean;
  deadline?: string | null;
}

interface DatePickerPopoverProps {
  mode: "when" | "deadline";
  todayIso: string;
  currentWhen?: string | null;
  currentEvening?: boolean;
  currentSomeday?: boolean;
  currentDeadline?: string | null;
  anchorRect: { top: number; left: number; bottom: number; right: number };
  onSelect: (sel: DateSelection) => void;
  onClose: () => void;
}

export function DatePickerPopover({
  mode,
  todayIso,
  currentWhen,
  currentEvening,
  currentSomeday,
  currentDeadline,
  anchorRect,
  onSelect,
  onClose,
}: DatePickerPopoverProps) {
  const { locale, t } = useLocale();
  const [query, setQuery] = useState("");
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: anchorRect.bottom + 6,
    left: anchorRect.left,
  });

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el) return;
    const w = el.offsetWidth || 256;
    const h = el.offsetHeight || 280;
    const pad = 10;
    let left =
      mode === "deadline" ? anchorRect.right - w : anchorRect.left;
    if (left + w > window.innerWidth - pad) left = window.innerWidth - w - pad;
    if (left < pad) left = pad;

    let top = anchorRect.bottom + 6;
    if (top + h > window.innerHeight - pad) {
      top = Math.max(pad, anchorRect.top - h - 6);
    }
    setPos({ top, left });
  }, [anchorRect, mode]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const parsed = parseNaturalDate(query, todayIso, mode === "when", locale);
  const tomorrowIso = addDaysIso(todayIso, 1);
  const nextWeekIso = addDaysIso(todayIso, 7);

  const curDow = isoToUtcDate(todayIso).getUTCDay();
  const daysToSunday = curDow === 0 ? 7 : 7 - curDow;
  const endOfWeekIso = addDaysIso(todayIso, daysToSunday);

  const applyParsed = () => {
    if (!parsed) return;
    if (mode === "when") {
      onSelect({
        when: parsed.someday ? null : parsed.when ?? null,
        evening: Boolean(parsed.evening),
        someday: Boolean(parsed.someday),
      });
    } else if (parsed.when) {
      onSelect({ deadline: parsed.when });
    }
    onClose();
  };

  const hasCurrent =
    mode === "when"
      ? Boolean(currentWhen || currentEvening || currentSomeday)
      : Boolean(currentDeadline);

  return (
    <div
      ref={popRef}
      className="dp-popover"
      style={{ top: pos.top, left: pos.left }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="dp-head">
        <span>{mode === "when" ? t.whenStartHead : t.deadlineHead}</span>
        <IconButton size="sm" tooltip={t.close} shortcut="Esc" onClick={onClose}>
          <X size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
        </IconButton>
      </div>

      <div className="dp-input-wrap">
        <input
          autoFocus
          className="dp-text-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && parsed) {
              e.preventDefault();
              applyParsed();
            }
          }}
          placeholder={mode === "when" ? t.whenPlaceholder : t.deadlinePlaceholder}
        />
        {parsed && (
          <button
            type="button"
            className="dp-parsed-preview"
            onClick={applyParsed}
          >
            <span>{parsed.label}</span>
            <kbd>↵</kbd>
          </button>
        )}
      </div>

      {mode === "when" ? (
        <div className="dp-presets">
          <button
            type="button"
            className={`dp-row ${
              currentWhen === todayIso && !currentEvening && !currentSomeday
                ? "active"
                : ""
            }`}
            onClick={() => {
              onSelect({ when: todayIso, evening: false, someday: false });
              onClose();
            }}
          >
            <Star size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="dp-ico today" />
            <span>{t.today}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentEvening && !currentSomeday ? "active" : ""}`}
            onClick={() => {
              onSelect({ when: todayIso, evening: true, someday: false });
              onClose();
            }}
          >
            <Moon size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="dp-ico evening" />
            <span>{t.evening}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentWhen === tomorrowIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ when: tomorrowIso, evening: false, someday: false });
              onClose();
            }}
          >
            <Sun size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.tomorrow}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentWhen === nextWeekIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ when: nextWeekIso, evening: false, someday: false });
              onClose();
            }}
          >
            <CalendarBlank size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.nextWeek}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentSomeday ? "active" : ""}`}
            onClick={() => {
              onSelect({ when: null, evening: false, someday: true });
              onClose();
            }}
          >
            <Archive size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.somedayTab}</span>
          </button>
        </div>
      ) : (
        <div className="dp-presets">
          <button
            type="button"
            className={`dp-row ${currentDeadline === todayIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ deadline: todayIso });
              onClose();
            }}
          >
            <Flag size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} className="dp-ico deadline" />
            <span>{t.today}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentDeadline === tomorrowIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ deadline: tomorrowIso });
              onClose();
            }}
          >
            <Flag size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.tomorrow}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentDeadline === endOfWeekIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ deadline: endOfWeekIso });
              onClose();
            }}
          >
            <Flag size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.endOfWeek}</span>
          </button>
          <button
            type="button"
            className={`dp-row ${currentDeadline === nextWeekIso ? "active" : ""}`}
            onClick={() => {
              onSelect({ deadline: nextWeekIso });
              onClose();
            }}
          >
            <Flag size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} className="dp-ico muted" />
            <span>{t.nextWeek}</span>
          </button>
        </div>
      )}

      <div className="dp-calendar-row">
        <input
          type="date"
          className="dp-date-native"
          value={
            mode === "when"
              ? currentWhen || ""
              : currentDeadline || ""
          }
          onChange={(e) => {
            const val = e.target.value;
            if (!val) return;
            if (mode === "when") {
              onSelect({ when: val, evening: false, someday: false });
            } else {
              onSelect({ deadline: val });
            }
            onClose();
          }}
        />
        {hasCurrent && (
          <button
            type="button"
            className="dp-clear-btn"
            onClick={() => {
              if (mode === "when") {
                onSelect({ when: null, evening: false, someday: false });
              } else {
                onSelect({ deadline: null });
              }
              onClose();
            }}
          >
            {t.clear}
          </button>
        )}
      </div>
    </div>
  );
}
