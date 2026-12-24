import os from "node:os";
import path from "node:path";

function parseListEnv(name, fallback) {
  const raw = (process.env[name] || "").trim();
  if (!raw) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
}

export const NOTES_ROOT = path.resolve(
  process.env.NOTES_ROOT || path.join(os.homedir(), "Notes")
);

export const APP_TIMEZONE = (
  process.env.TZ ||
  Intl.DateTimeFormat().resolvedOptions().timeZone ||
  "UTC"
).trim();

export const ARCHIVE_ROOTS = parseListEnv("ORIME_ARCHIVE_DIRS", [
  "Archive",
  "Архив",
]);

export const DONE_DIR = (process.env.ORIME_DONE_DIR || "ToDo/Done")
  .trim()
  .replace(/^\/+|\/+$/g, "");

export const SOMEDAY_FILES = parseListEnv("ORIME_SOMEDAY_FILES", [
  "Someday.md",
  "ToDo/Someday.md",
  "ToDo/На вырост.md",
]);

export const GIT_USER_NAME = (process.env.GIT_USER_NAME || "").trim();
export const GIT_USER_EMAIL = (process.env.GIT_USER_EMAIL || "").trim();

export function isArchivedPath(rel) {
  const clean = String(rel || "").replace(/^\/+/, "");
  if (DONE_DIR && (clean === DONE_DIR || clean.startsWith(`${DONE_DIR}/`))) {
    return true;
  }
  if (clean === "Done" || clean.startsWith("Done/")) {
    return true;
  }
  for (const root of ARCHIVE_ROOTS) {
    if (clean === root || clean === `${root}.md` || clean.startsWith(`${root}/`)) {
      return true;
    }
  }
  return false;
}

export function isSomedayFile(rel) {
  const clean = String(rel || "").replace(/^\/+/, "");
  return SOMEDAY_FILES.includes(clean);
}

export function localIsoDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: APP_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function localStamp(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: APP_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function localDayHeading(date = new Date(), locale = "en-US") {
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: APP_TIMEZONE,
      day: "numeric",
      month: "long",
    }).format(date);
  } catch {
    return localIsoDate(date);
  }
}
