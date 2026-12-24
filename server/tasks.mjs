import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { isArchivedPath, isSomedayFile, localIsoDate } from "./config.mjs";

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;
const H2_RE = /^##[ \t]+(.+?)[ \t]*#*$/;
const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;

const WHEN_TOKEN_RE = /(?:^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
const EVENING_TOKEN_RE = /(?:^|\s)@(evening|вечером)(?=\s|$)/i;
const SOMEDAY_TOKEN_RE = /(?:^|\s)@(someday|потом)(?=\s|$)/i;
const DEADLINE_TOKEN_RE = /(?:^|\s)(?:⚑|due:)(\d{4}-\d{2}-\d{2})(?=\s|$)/i;

export function isExcludedFromTasks(rel) {
  return isArchivedPath(rel) || rel === "Inbox.md";
}

function cleanHeading(raw) {
  return String(raw || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .trim();
}

function leadingSpaces(line) {
  const m = line.match(/^([ \t]*)/);
  return m ? m[1].replace(/\t/g, "  ").length : 0;
}

function stripUrls(str) {
  return str
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "");
}

export function parseTaskTokens(rawText) {
  const text = String(rawText || "");
  const whenMatch = text.match(WHEN_TOKEN_RE);
  const eveningMatch = text.match(EVENING_TOKEN_RE);
  const somedayMatch = text.match(SOMEDAY_TOKEN_RE);
  const deadlineMatch = text.match(DEADLINE_TOKEN_RE);

  const when = whenMatch ? whenMatch[1] : null;
  const evening = Boolean(eveningMatch);
  const someday = Boolean(somedayMatch);
  const deadline = deadlineMatch ? deadlineMatch[1] : null;

  // Strip control tokens for display title
  const title = text
    .replace(/(?:^|\s)@\d{4}-\d{2}-\d{2}(?=\s|$)/g, " ")
    .replace(/(?:^|\s)@(?:evening|вечером)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)@(?:someday|потом)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)(?:⚑|due:)\d{4}-\d{2}-\d{2}(?=\s|$)/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  // Extract #tags outside URLs
  const tags = [];
  const plainForTags = stripUrls(title);
  const tagRe = /(?:^|\s)#([\p{L}\p{N}_-]+)/gu;
  let tm;
  while ((tm = tagRe.exec(plainForTags)) !== null) {
    const tag = tm[1].toLowerCase();
    if (!tags.includes(tag)) tags.push(tag);
  }

  return { title, when, evening, someday, deadline, tags };
}

export function buildTaskLine(marker, checked, title, tokens) {
  const cleanTitle = String(title || "")
    .replace(/(?:^|\s)@\d{4}-\d{2}-\d{2}(?=\s|$)/g, " ")
    .replace(/(?:^|\s)@(?:evening|вечером)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)@(?:someday|потом)(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)(?:⚑|due:)\d{4}-\d{2}-\d{2}(?=\s|$)/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  const parts = [];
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

function normalizeFm(data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v instanceof Date) out[k] = v.toISOString().slice(0, 10);
    else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(v)) {
      out[k] = v.slice(0, 10);
    } else out[k] = v;
  }
  return out;
}

/**
 * Parse top-level tasks (indent 0) from a Markdown file body, capturing nested
 * checklist subtasks, indented note lines, and nested images inside each task.
 */
export function parseTasksFromMarkdown(body, meta) {
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const tasks = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let currentSection = "";

  const isImplicitSomeday = isSomedayFile(meta.filePath);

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

      const subtasks = [];
      const noteLines = [];
      const images = [];

      // Check inline images on the task line itself
      let inlineWithoutImgs = rawText.replace(IMAGE_RE, (_full, alt, url) => {
        images.push({ alt: alt || "image", url: url.split(/\s+/)[0] });
        return "";
      }).trim();

      // Collect indented child block lines belonging to this task
      let j = i + 1;
      let childFence = false;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() === "") {
          // Look ahead: keep blank line only if followed by indented child line
          let k = j + 1;
          while (k < lines.length && lines[k].trim() === "") k++;
          if (k < lines.length && leadingSpaces(lines[k]) > 0) {
            j++;
            continue;
          }
          break;
        }
        const ind = leadingSpaces(next);
        if (ind === 0) break;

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
          const extracted = trimmed.replace(IMAGE_RE, (_full, alt, url) => {
            images.push({ alt: alt || "image", url: url.split(/\s+/)[0] });
            return "";
          }).trim();
          if (extracted) noteLines.push(extracted);
        }
        j++;
      }

      const parsed = parseTaskTokens(inlineWithoutImgs);
      const hasAnyContent =
        parsed.title.length > 0 ||
        subtasks.length > 0 ||
        noteLines.length > 0 ||
        images.length > 0;

      if (hasAnyContent) {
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
          title: parsed.title || (images.length > 0 ? "Вложение" : ""),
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

export function collectAllTasks(notesRoot) {
  const allTasks = [];

  const walk = (dirAbs, relBase = "") => {
    if (!fs.existsSync(dirAbs)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (
        entry.name.startsWith(".") ||
        entry.name === "_attachments" ||
        entry.name === "node_modules"
      ) {
        continue;
      }
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      const abs = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        if (isArchivedPath(rel)) continue;
        walk(abs, rel);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        if (isExcludedFromTasks(rel)) continue;
        let raw = "";
        try {
          raw = fs.readFileSync(abs, "utf-8");
        } catch {
          continue;
        }
        let parsed;
        try {
          parsed = matter(raw);
        } catch {
          parsed = { data: {}, content: raw };
        }
        const fm = normalizeFm(parsed.data);
        const body = (parsed.content || "").replace(/^\n+/, "");
        const fileName = entry.name.replace(/\.md$/, "");
        const topSeg = rel.split("/")[0].replace(/\.md$/, "");
        const tasks = parseTasksFromMarkdown(body, {
          filePath: rel,
          fileName,
          fileIcon: fm.icon ? String(fm.icon) : "",
          area: topSeg,
        });
        for (const t of tasks) allTasks.push(t);
      }
    }
  };

  walk(notesRoot);
  return {
    today: localIsoDate(),
    tasks: allTasks,
  };
}

function locateLineIndex(lines, lineIndex, rawLine) {
  if (
    Number.isInteger(lineIndex) &&
    lineIndex >= 0 &&
    lineIndex < lines.length &&
    lines[lineIndex] === rawLine
  ) {
    return lineIndex;
  }
  const exact = lines.indexOf(rawLine);
  if (exact !== -1) return exact;
  return -1;
}

/**
 * Safely mutate a single task (or subtask) line inside its source `.md` file,
 * preserving YAML frontmatter, surrounding content, and nested children.
 */
export function mutateTaskInFile(notesRoot, safeResolve, payload) {
  const { filePath, lineIndex, rawLine, action } = payload;
  if (!filePath || !String(filePath).endsWith(".md")) {
    throw new Error("Invalid filePath");
  }
  const abs = safeResolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error("Source file not found");
  }

  const rawFile = fs.readFileSync(abs, "utf-8");
  const parsed = matter(rawFile);
  const fm = normalizeFm(parsed.data);
  const hadLeadingNewlines = parsed.content.match(/^\n+/)?.[0] || "";
  const body = parsed.content.replace(/^\n+/, "");
  const lines = body.replace(/\r\n/g, "\n").split("\n");

  const idx = locateLineIndex(lines, lineIndex, rawLine);
  if (idx === -1) {
    const err = new Error("Задача была изменена в файле — обновите список");
    err.statusCode = 409;
    throw err;
  }

  const targetLine = lines[idx];
  const m = targetLine.match(TASK_RE);
  if (!m) {
    throw new Error("Target line is not a task item");
  }

  const indent = m[1];
  const marker = m[2];
  const currentChecked = m[4].toLowerCase() === "x";
  const currentRest = (m[5] || "").trim();

  if (action === "toggle") {
    const nextChecked =
      typeof payload.checked === "boolean" ? payload.checked : !currentChecked;
    const box = nextChecked ? "x" : " ";
    lines[idx] = currentRest
      ? `${indent}${marker} [${box}] ${currentRest}`
      : `${indent}${marker} [${box}] `;
  } else if (action === "update") {
    // Preserve any inline image Markdown if it was on the line
    const inlineImages = [];
    const restWithoutImgs = currentRest
      .replace(IMAGE_RE, (full) => {
        inlineImages.push(full);
        return "";
      })
      .trim();
    const cur = parseTaskTokens(restWithoutImgs);

    const nextTitle =
      typeof payload.title === "string" ? payload.title.trim() : cur.title;
    const nextChecked =
      typeof payload.checked === "boolean" ? payload.checked : currentChecked;

    const nextWhen =
      payload.when !== undefined ? (payload.when || null) : cur.when;
    const nextEvening =
      payload.evening !== undefined ? Boolean(payload.evening) : cur.evening;
    const nextSomeday =
      payload.someday !== undefined ? Boolean(payload.someday) : cur.someday;
    const nextDeadline =
      payload.deadline !== undefined ? (payload.deadline || null) : cur.deadline;

    const titleWithImgs = [nextTitle, ...inlineImages].filter(Boolean).join(" ");
    lines[idx] =
      indent +
      buildTaskLine(marker, nextChecked, titleWithImgs, {
        when: nextWhen,
        evening: nextEvening,
        someday: nextSomeday,
        deadline: nextDeadline,
      });
  } else if (action === "add-subtask") {
    const subText = String(payload.text || "").trim();
    if (!subText) throw new Error("Empty subtask text");
    // Find end of this task's nested children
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
    const subIndent = indent + "  ";
    lines.splice(lastChildLine + 1, 0, `${subIndent}${marker} [ ] ${subText}`);
  } else {
    throw new Error(`Unknown action: ${action}`);
  }

  fm.updated = moscowIsoDate();
  const nextBody = lines.join("\n").replace(/\n*$/, "\n");
  const fullBody = hadLeadingNewlines ? hadLeadingNewlines + nextBody : nextBody;
  const out = Object.keys(fm).length > 0 ? matter.stringify(fullBody, fm) : nextBody;

  fs.writeFileSync(abs, out, "utf-8");
  const stat = fs.statSync(abs);

  return {
    ok: true,
    filePath,
    content: nextBody,
    frontmatter: fm,
    mtime: stat.mtimeMs,
  };
}
