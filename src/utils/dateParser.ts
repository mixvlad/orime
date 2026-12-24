import type { Locale } from "../i18n";

/**
 * Bilingual (English + Russian) natural date parser for "When" & "Deadline" inputs.
 */

export interface ParsedNaturalDate {
  when?: string | null;
  evening?: boolean;
  someday?: boolean;
  label: string;
}

const MONTHS: Array<[RegExp, number]> = [
  [/^янв/i, 1],
  [/^фев/i, 2],
  [/^мар/i, 3],
  [/^апр/i, 4],
  [/^ма[йяюе]/i, 5],
  [/^июн/i, 6],
  [/^июл/i, 7],
  [/^авг/i, 8],
  [/^сен/i, 9],
  [/^окт/i, 10],
  [/^ноя/i, 11],
  [/^дек/i, 12],
  [/^jan/i, 1],
  [/^feb/i, 2],
  [/^mar/i, 3],
  [/^apr/i, 4],
  [/^may/i, 5],
  [/^jun/i, 6],
  [/^jul/i, 7],
  [/^aug/i, 8],
  [/^sep/i, 9],
  [/^oct/i, 10],
  [/^nov/i, 11],
  [/^dec/i, 12],
];

const WEEKDAYS: Array<[RegExp, number]> = [
  [/^(?:в\s+|on\s+|next\s+)?(?:пн|пон|понед|mon)/i, 1],
  [/^(?:во?\s+|on\s+|next\s+)?(?:вт|втор|tue)/i, 2],
  [/^(?:в\s+|on\s+|next\s+)?(?:ср|сред|wed)/i, 3],
  [/^(?:в\s+|on\s+|next\s+)?(?:чт|четв|thu)/i, 4],
  [/^(?:в\s+|on\s+|next\s+)?(?:пт|пятн|fri)/i, 5],
  [/^(?:в\s+|on\s+|next\s+)?(?:сб|суб|sat)/i, 6],
  [/^(?:в\s+|on\s+|next\s+)?(?:вс|воскр|sun)/i, 0],
];

export function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isoToUtcDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function utcDateToIso(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysIso(baseIso: string, delta: number): string {
  const d = isoToUtcDate(baseIso);
  d.setUTCDate(d.getUTCDate() + delta);
  return utcDateToIso(d);
}

export function diffDaysIso(targetIso: string, baseIso: string): number {
  const a = isoToUtcDate(targetIso).getTime();
  const b = isoToUtcDate(baseIso).getTime();
  return Math.round((a - b) / (24 * 60 * 60 * 1000));
}

export function formatShortDate(
  iso: string,
  todayIso: string,
  locale: Locale = "en"
): string {
  const diff = diffDaysIso(iso, todayIso);
  if (diff === 0) return locale === "ru" ? "Сегодня" : "Today";
  if (diff === 1) return locale === "ru" ? "Завтра" : "Tomorrow";
  if (diff === -1) return locale === "ru" ? "Вчера" : "Yesterday";
  const d = isoToUtcDate(iso);
  const sameYear = iso.slice(0, 4) === todayIso.slice(0, 4);
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "2-digit" }),
  })
    .format(d)
    .replace(/\.$/, "");
}

export function formatDeadlineCountdown(
  deadlineIso: string,
  todayIso: string,
  locale: Locale = "en"
): {
  text: string;
  tone: "overdue" | "today" | "soon" | "normal";
} {
  const diff = diffDaysIso(deadlineIso, todayIso);
  if (diff < 0) {
    const abs = Math.abs(diff);
    return {
      text: locale === "ru" ? `просрочено ${abs} дн` : `${abs}d overdue`,
      tone: "overdue",
    };
  }
  if (diff === 0) return { text: locale === "ru" ? "сегодня" : "today", tone: "today" };
  if (diff === 1) return { text: locale === "ru" ? "завтра" : "tomorrow", tone: "soon" };
  if (diff <= 4) return { text: locale === "ru" ? `${diff} дн` : `${diff}d`, tone: "soon" };
  return { text: formatShortDate(deadlineIso, todayIso, locale), tone: "normal" };
}

export function formatFullDate(iso: string, locale: Locale = "en"): string {
  const d = isoToUtcDate(iso);
  const raw = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "long",
  }).format(d);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function parseNaturalDate(
  rawInput: string,
  todayIso: string,
  allowSomeday = true,
  locale: Locale = "en"
): ParsedNaturalDate | null {
  const q = rawInput.trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
  if (!q) return null;

  if (/^(сегодня|сег|today|tod)$/.test(q)) {
    return {
      when: todayIso,
      evening: false,
      someday: false,
      label:
        locale === "ru"
          ? `Сегодня (${formatShortDate(todayIso, todayIso, locale)})`
          : `Today (${formatFullDate(todayIso, locale)})`,
    };
  }
  if (allowSomeday && /^(вечером|вечер|evening|this evening|tonight)$/.test(q)) {
    return {
      when: todayIso,
      evening: true,
      someday: false,
      label: locale === "ru" ? "Сегодня вечером" : "This Evening",
    };
  }
  if (/^(завтра|зав|tomorrow|tom)$/.test(q)) {
    const iso = addDaysIso(todayIso, 1);
    return {
      when: iso,
      evening: false,
      someday: false,
      label: `${locale === "ru" ? "Завтра" : "Tomorrow"} · ${formatFullDate(iso, locale)}`,
    };
  }
  if (/^(послезавтра)$/.test(q)) {
    const iso = addDaysIso(todayIso, 2);
    return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
  }
  if (allowSomeday && /^(когда-нибудь|когда нибудь|потом|someday|some|later)$/.test(q)) {
    return {
      when: null,
      evening: false,
      someday: true,
      label: locale === "ru" ? "Когда-нибудь" : "Someday",
    };
  }

  // +Nd / через N дней / in N days
  const relDays =
    q.match(/^(?:через\s+|in\s+|\+)(\d+)\s*(?:д|дн|дня|дней|d|days?)?$/) ||
    q.match(/^(\d+)\s*(?:д|дн|дня|дней|d|days?)$/);
  if (relDays) {
    const n = Number(relDays[1]);
    if (n >= 0 && n <= 3650) {
      const iso = addDaysIso(todayIso, n);
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // через неделю / in N weeks / next week
  const relWeeks = q.match(/^(?:через\s+|in\s+|\+)?(\d+)?\s*(?:нед|неделю|недели|недель|w|weeks?)$/);
  if (relWeeks || /^(на следующей неделе|next week)$/.test(q)) {
    const n = relWeeks && relWeeks[1] ? Number(relWeeks[1]) : 1;
    if (n >= 1 && n <= 520) {
      const iso = addDaysIso(todayIso, n * 7);
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // Weekdays ("в пт", "суббота", "fri", "next mon")
  for (const [re, targetDow] of WEEKDAYS) {
    if (re.test(q)) {
      const curDow = isoToUtcDate(todayIso).getUTCDay();
      let delta = (targetDow - curDow + 7) % 7;
      if (delta === 0) delta = 7;
      const iso = addDaysIso(todayIso, delta);
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // ISO YYYY-MM-DD
  const isoM = q.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoM) {
    const y = Number(isoM[1]);
    const m = Number(isoM[2]);
    const d = Number(isoM[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // DD.MM or DD.MM.YYYY
  const dotM = q.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
  if (dotM) {
    const d = Number(dotM[1]);
    const m = Number(dotM[2]);
    let y = dotM[3] ? Number(dotM[3]) : Number(todayIso.slice(0, 4));
    if (y < 100) y += 2000;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      let iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!dotM[3] && iso < todayIso) {
        iso = `${y + 1}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // "28 дек", "5 января", "28 dec"
  const dayFirst = q.match(/^(\d{1,2})\s+([а-яa-z]+)(?:\s+(\d{4}))?$/);
  if (dayFirst) {
    const d = Number(dayFirst[1]);
    const found = MONTHS.find(([re]) => re.test(dayFirst[2]));
    if (found && d >= 1 && d <= 31) {
      const y = dayFirst[3] ? Number(dayFirst[3]) : Number(todayIso.slice(0, 4));
      let iso = `${y}-${String(found[1]).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!dayFirst[3] && iso < todayIso) {
        iso = `${y + 1}-${String(found[1]).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  // "dec 31", "jan 5 2027"
  const monthFirst = q.match(/^([a-z]+)\s+(\d{1,2})(?:\s+(\d{4}))?$/);
  if (monthFirst) {
    const found = MONTHS.find(([re]) => re.test(monthFirst[1]));
    const d = Number(monthFirst[2]);
    if (found && d >= 1 && d <= 31) {
      const y = monthFirst[3] ? Number(monthFirst[3]) : Number(todayIso.slice(0, 4));
      let iso = `${y}-${String(found[1]).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!monthFirst[3] && iso < todayIso) {
        iso = `${y + 1}-${String(found[1]).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
      return { when: iso, evening: false, someday: false, label: formatFullDate(iso, locale) };
    }
  }

  return null;
}
