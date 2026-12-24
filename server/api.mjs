import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import matter from "gray-matter";
import {
  DONE_DIR,
  GIT_USER_EMAIL,
  GIT_USER_NAME,
  isArchivedPath,
  localDayHeading,
  localIsoDate,
  localStamp,
  NOTES_ROOT,
} from "./config.mjs";
import {
  buildTaskLine,
  collectAllTasks,
  mutateTaskInFile,
} from "./tasks.mjs";

const execFileAsync = promisify(execFile);

export { NOTES_ROOT };

const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

export function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

export function safeResolve(relPath) {
  const cleaned = String(relPath || "").replace(/^\/+/, "");
  const full = path.resolve(NOTES_ROOT, cleaned);
  if (full !== NOTES_ROOT && !full.startsWith(NOTES_ROOT + path.sep)) {
    throw new Error("Path outside notes root");
  }
  return full;
}

function normalizeFm(data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v instanceof Date) {
      out[k] = v.toISOString().slice(0, 10);
    } else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(v)) {
      out[k] = v.slice(0, 10);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stripCodeFences(md) {
  return String(md || "").replace(
    /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[ \t]*$/gm,
    ""
  );
}

function cleanHeadingText(raw) {
  return String(raw || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .trim();
}

function analyzeMarkdown(body, relPath) {
  const clean = stripCodeFences(body || "");
  const lines = clean.split("\n");
  const taskLineRe = /^([ \t]*)[-*+]\s+\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;

  let tasksOpen = 0;
  let tasksDone = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(taskLineRe);
    if (!m) continue;
    const text = (m[3] || "").trim();
    let hasContent = text.length > 0;
    if (!hasContent) {
      const baseIndent = m[1].replace(/\t/g, "  ").length;
      for (let k = i + 1; k < lines.length; k++) {
        if (lines[k].trim() === "") continue;
        const nextIndent = lines[k]
          .match(/^([ \t]*)/)[1]
          .replace(/\t/g, "  ").length;
        hasContent = nextIndent > baseIndent;
        break;
      }
    }
    if (!hasContent) continue;
    if (m[2] === " ") tasksOpen++;
    else tasksDone++;
  }

  const headings = [];
  if (!isArchivedPath(relPath)) {
    const h2Re = /^##[ \t]+(.+?)[ \t]*#*$/gm;
    let m;
    while ((m = h2Re.exec(clean)) !== null && headings.length < 30) {
      const heading = cleanHeadingText(m[1]);
      if (heading) headings.push(heading);
    }
  }

  let inboxCount = 0;
  if (relPath === "Inbox.md") {
    let inTimedBlock = false;
    for (const line of lines) {
      if (/^###\s+\d{4}-\d{2}-\d{2}/.test(line)) {
        inboxCount++;
        inTimedBlock = true;
      } else if (/^---+\s*$/.test(line)) {
        inTimedBlock = false;
      } else if (!inTimedBlock && /^[ \t]*[-*+]\s+\[ \][ \t]+\S/.test(line)) {
        inboxCount++;
      }
    }
  }

  return { tasksOpen, tasksDone, headings, inboxCount };
}

function scanDir(dirAbs, relBase = "") {
  if (!fs.existsSync(dirAbs)) return [];
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  const folders = [];
  const files = [];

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
      folders.push({
        type: "folder",
        name: entry.name,
        path: rel,
        children: scanDir(abs, rel),
      });
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      let fm = {};
      let mtime = 0;
      let stats = { tasksOpen: 0, tasksDone: 0 };
      let headings = [];
      try {
        const stat = fs.statSync(abs);
        mtime = stat.mtimeMs;
        const raw = fs.readFileSync(abs, "utf-8");
        const parsed = matter(raw);
        fm = normalizeFm(parsed.data);
        const analysis = analyzeMarkdown(parsed.content || "", rel);
        stats = {
          tasksOpen: analysis.tasksOpen,
          tasksDone: analysis.tasksDone,
          ...(analysis.inboxCount > 0 ? { inboxCount: analysis.inboxCount } : {}),
        };
        headings = analysis.headings;
      } catch {
        // ignore malformed frontmatter
      }
      files.push({
        type: "file",
        name: entry.name.replace(/\.md$/, ""),
        path: rel,
        frontmatter: fm,
        mtime,
        stats,
        ...(headings.length > 0 ? { headings } : {}),
      });
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  files.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return [...folders, ...files];
}

function searchAllNotes(query, opts = {}, dirAbs = NOTES_ROOT, relBase = "", results = []) {
  if (!fs.existsSync(dirAbs)) return results;
  const q = query.trim().toLowerCase();
  if (!q) return results;
  const scope = opts.scope === "quick" ? "quick" : "deep";

  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "_attachments") continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (scope === "quick" && isArchivedPath(rel)) continue;
      searchAllNotes(query, opts, abs, rel, results);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const inArchive = isArchivedPath(rel);
      if (scope === "quick" && inArchive) continue;

      const name = entry.name.replace(/\.md$/, "");
      let raw = "";
      try {
        raw = fs.readFileSync(abs, "utf-8");
      } catch {
        continue;
      }
      const parsed = matter(raw);
      const fm = normalizeFm(parsed.data);
      const body = parsed.content || "";
      const nameLower = name.toLowerCase();
      const nameHit = nameLower.includes(q);
      const nameStarts = nameLower.startsWith(q);
      const fmStr = Object.values(fm).join(" ").toLowerCase();
      const fmHit = fmStr.includes(q);

      const h2Matches = [];
      const h2Re = /^##[ \t]+(.+?)[ \t]*#*$/gm;
      let hm;
      while ((hm = h2Re.exec(body)) !== null) {
        const text = cleanHeadingText(hm[1]);
        if (text && text.toLowerCase().includes(q)) h2Matches.push(text);
      }

      if (scope === "quick") {
        if (nameHit || fmHit) {
          results.push({
            name,
            path: rel,
            score: (nameStarts ? 120 : nameHit ? 100 : 0) + (fmHit ? 40 : 0),
            snippet: "",
            frontmatter: fm,
            inArchive: false,
          });
        }
        for (const heading of h2Matches) {
          results.push({
            name: heading,
            path: rel,
            score: 80,
            snippet: name,
            frontmatter: fm,
            inArchive: false,
            matchedHeading: heading,
          });
        }
        continue;
      }

      const bodyLower = body.toLowerCase();
      const idx = bodyLower.indexOf(q);

      if (nameHit || fmHit || h2Matches.length > 0 || idx !== -1) {
        let snippet = "";
        if (idx !== -1) {
          const start = Math.max(0, idx - 48);
          const end = Math.min(body.length, idx + q.length + 88);
          snippet = body.slice(start, end).replace(/\s+/g, " ").trim();
          if (start > 0) snippet = "…" + snippet;
          if (end < body.length) snippet = snippet + "…";
        }
        const activeBoost = inArchive ? 0 : 10;
        results.push({
          name,
          path: rel,
          score:
            activeBoost +
            (nameStarts ? 7 : nameHit ? 5 : 0) +
            (h2Matches.length > 0 ? 3 : 0) +
            (fmHit ? 2 : 0) +
            (idx !== -1 ? 1 : 0),
          snippet,
          frontmatter: fm,
          inArchive,
          ...(h2Matches.length > 0 ? { matchedHeading: h2Matches[0] } : {}),
        });
      }
    }
  }
  results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ru"));
  return results.slice(0, 50);
}

function readRawBody(req, maxBytes = 200 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const META_FILE = path.join(NOTES_ROOT, ".notes-meta.json");

function readMeta() {
  try {
    if (!fs.existsSync(META_FILE)) return { folderIcons: {} };
    const parsed = JSON.parse(fs.readFileSync(META_FILE, "utf-8"));
    return { folderIcons: parsed?.folderIcons || {} };
  } catch {
    return { folderIcons: {} };
  }
}

function writeMeta(meta) {
  fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2) + "\n", "utf-8");
}

function remapFolderIconMeta(oldRel, newRel) {
  const meta = readMeta();
  let changed = false;
  const next = {};
  for (const [k, v] of Object.entries(meta.folderIcons || {})) {
    if (k === oldRel) {
      if (newRel !== null) next[newRel] = v;
      changed = true;
    } else if (k.startsWith(oldRel + "/")) {
      if (newRel !== null) next[newRel + k.slice(oldRel.length)] = v;
      changed = true;
    } else {
      next[k] = v;
    }
  }
  if (changed) {
    meta.folderIcons = next;
    writeMeta(meta);
  }
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function getGitStatus() {
  const gitDir = path.join(NOTES_ROOT, ".git");
  if (!fs.existsSync(gitDir)) {
    return { enabled: false, dirty: 0, hasRemote: false, lastCommit: null, ahead: 0, behind: 0 };
  }
  try {
    const [{ stdout: statusOut }, { stdout: remoteOut }] = await Promise.all([
      execFileAsync("git", ["-C", NOTES_ROOT, "status", "--porcelain"]),
      execFileAsync("git", ["-C", NOTES_ROOT, "remote"]).catch(() => ({ stdout: "" })),
    ]);
    let lastCommit = null;
    try {
      const { stdout: logOut } = await execFileAsync("git", [
        "-C",
        NOTES_ROOT,
        "log",
        "-1",
        "--format=%cI",
      ]);
      lastCommit = logOut.trim() || null;
    } catch {
      lastCommit = null;
    }
    const dirtyLines = statusOut
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const hasRemote = remoteOut.trim().length > 0;
    let ahead = 0;
    let behind = 0;
    if (hasRemote) {
      try {
        const { stdout: ab } = await execFileAsync("git", [
          "-C",
          NOTES_ROOT,
          "rev-list",
          "--left-right",
          "--count",
          "HEAD...@{u}",
        ]);
        const [a, b] = ab.trim().split(/\s+/).map(Number);
        ahead = Number.isFinite(a) ? a : 0;
        behind = Number.isFinite(b) ? b : 0;
      } catch {
        // upstream may not be set yet
      }
    }
    return {
      enabled: true,
      dirty: dirtyLines.length,
      hasRemote,
      lastCommit,
      ahead,
      behind,
    };
  } catch {
    return { enabled: false, dirty: 0, hasRemote: false, lastCommit: null, ahead: 0, behind: 0 };
  }
}

let syncInFlight = null;

export async function runGitSync(message = "Auto-sync notes") {
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    const st = await getGitStatus();
    if (!st.enabled) return { committed: false, synced: false, ...st };

    let committed = false;
    if (st.dirty > 0) {
      await execFileAsync("git", ["-C", NOTES_ROOT, "add", "-A"]);
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
      const gitIdentityArgs = [];
      if (GIT_USER_NAME) gitIdentityArgs.push("-c", `user.name=${GIT_USER_NAME}`);
      if (GIT_USER_EMAIL) gitIdentityArgs.push("-c", `user.email=${GIT_USER_EMAIL}`);
      try {
        await execFileAsync("git", [
          "-C",
          NOTES_ROOT,
          ...gitIdentityArgs,
          "commit",
          "-m",
          `${message} (${stamp})`,
        ]);
        committed = true;
      } catch {
        // nothing to commit
      }
    }

    let synced = false;
    let syncError = null;
    if (st.hasRemote) {
      try {
        await execFileAsync("git", ["-C", NOTES_ROOT, "fetch", "origin", "main"], {
          timeout: 120000,
        });
        try {
          await execFileAsync(
            "git",
            ["-C", NOTES_ROOT, "pull", "--rebase", "origin", "main"],
            { timeout: 120000 }
          );
        } catch {
          // If rebase conflicts on the exact same line, abort and merge keeping local edits
          await execFileAsync("git", ["-C", NOTES_ROOT, "rebase", "--abort"]).catch(() => {});
          await execFileAsync(
            "git",
            ["-C", NOTES_ROOT, "merge", "--no-edit", "-X", "ours", "origin/main"],
            { timeout: 120000 }
          );
        }
        await execFileAsync("git", ["-C", NOTES_ROOT, "push", "origin", "main"], {
          timeout: 120000,
        });
        synced = true;
      } catch (err) {
        syncError = err instanceof Error ? err.message : String(err);
      }
    }

    const after = await getGitStatus();
    return { committed, synced, syncError, ...after };
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

export const runGitAutoCommit = runGitSync;

// Strip Notion's 32-hex UUID suffix from file/folder names
function stripNotionUuid(name) {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  const cleaned = base.replace(/\s+[0-9a-fA-F]{32}$/, "").trim();
  return (cleaned || base) + ext;
}

async function importNotionZip(zipBuffer, targetSubfolder = "Notion") {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-import-"));
  try {
    const zipPath = path.join(tmpDir, "export.zip");
    const extractDir = path.join(tmpDir, "extracted");
    fs.mkdirSync(extractDir, { recursive: true });
    fs.writeFileSync(zipPath, zipBuffer);

    await execFileAsync("unzip", ["-qq", "-o", zipPath, "-d", extractDir]);

    // Notion sometimes wraps an inner Export-*.zip inside the outer zip
    const topEntries = fs.readdirSync(extractDir).filter((n) => !n.startsWith(".") && n !== "__MACOSX");
    if (topEntries.length === 1 && topEntries[0].toLowerCase().endsWith(".zip")) {
      const innerZip = path.join(extractDir, topEntries[0]);
      const innerDir = path.join(tmpDir, "inner");
      fs.mkdirSync(innerDir, { recursive: true });
      await execFileAsync("unzip", ["-qq", "-o", innerZip, "-d", innerDir]);
      fs.rmSync(extractDir, { recursive: true, force: true });
      fs.renameSync(innerDir, extractDir);
    }

    const attachmentsDir = path.join(NOTES_ROOT, "_attachments");
    fs.mkdirSync(attachmentsDir, { recursive: true });
    const destRoot = safeResolve(targetSubfolder);
    fs.mkdirSync(destRoot, { recursive: true });

    let importedNotes = 0;
    let importedAssets = 0;
    const assetMap = new Map(); // decoded relative basename -> /attachments/...

    // Pass 1: copy non-markdown assets (images, pdfs, etc.) into _attachments
    const walkAssets = (dirAbs) => {
      for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "__MACOSX") continue;
        const abs = path.join(dirAbs, entry.name);
        if (entry.isDirectory()) {
          walkAssets(abs);
        } else if (entry.isFile() && !entry.name.toLowerCase().endsWith(".md")) {
          const ext = path.extname(entry.name).toLowerCase();
          if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".pdf"].includes(ext)) {
            const hash = crypto.createHash("sha1").update(fs.readFileSync(abs)).digest("hex").slice(0, 8);
            const cleanBase = path
              .basename(entry.name, ext)
              .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, "-")
              .slice(0, 40);
            const finalName = `notion-${hash}-${cleanBase || "file"}${ext}`;
            fs.copyFileSync(abs, path.join(attachmentsDir, finalName));
            const relFromExtract = path.relative(extractDir, abs).split(path.sep).join("/");
            assetMap.set(relFromExtract, `/attachments/${finalName}`);
            assetMap.set(entry.name, `/attachments/${finalName}`);
            importedAssets++;
          }
        }
      }
    };
    walkAssets(extractDir);

    // Pass 2: copy markdown files with cleaned paths and rewritten image links
    const walkMarkdown = (dirAbs, relCleaned = "") => {
      for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "__MACOSX") continue;
        const abs = path.join(dirAbs, entry.name);
        const cleanName = stripNotionUuid(entry.name).replace(/[\\/:"*?<>|]/g, " ").trim();
        if (entry.isDirectory()) {
          // Only create subfolder if it actually has .md files inside
          const subRel = relCleaned ? `${relCleaned}/${cleanName}` : cleanName;
          walkMarkdown(abs, subRel);
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
          let md = fs.readFileSync(abs, "utf-8");
          const srcDirRel = path.relative(extractDir, dirAbs).split(path.sep).join("/");

          // Rewrite Markdown image/file links ![alt](url)
          md = md.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, alt, rawUrl) => {
            if (/^https?:\/\//i.test(rawUrl)) return full;
            const decoded = decodeURIComponent(rawUrl.trim());
            const joined = srcDirRel ? path.posix.normalize(`${srcDirRel}/${decoded}`) : path.posix.normalize(decoded);
            const mapped = assetMap.get(joined) || assetMap.get(path.posix.basename(decoded));
            return mapped ? `![${alt}](${mapped})` : full;
          });

          // Remove duplicate first H1 if it matches the note filename
          const titleBase = cleanName.replace(/\.md$/i, "");
          const lines = md.split("\n");
          if (lines[0] && lines[0].trim() === `# ${titleBase}`) {
            md = lines.slice(1).join("\n").replace(/^\n+/, "");
          }

          const outDir = relCleaned ? path.join(destRoot, relCleaned) : destRoot;
          fs.mkdirSync(outDir, { recursive: true });
          let outFile = path.join(outDir, cleanName);
          let n = 2;
          while (fs.existsSync(outFile)) {
            outFile = path.join(outDir, `${titleBase} ${n}.md`);
            n++;
          }

          const parsed = matter(md);
          const fm = {
            ...normalizeFm(parsed.data),
            imported_from: "Notion",
            updated: new Date().toISOString().slice(0, 10),
          };
          fs.writeFileSync(outFile, matter.stringify(parsed.content.replace(/^\n+/, ""), fm), "utf-8");
          importedNotes++;
        }
      }
    };
    walkMarkdown(extractDir);

    return {
      ok: true,
      importedNotes,
      importedAssets,
      folder: targetSubfolder,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function createNotesApi() {
  const sseClients = new Set();
  const recentSelfWrites = new Map(); // relPath -> timestamp
  let watcher = null;
  let watchDebounce = null;
  let pendingPaths = new Set();

  function markSelfWrite(relPath) {
    recentSelfWrites.set(relPath, Date.now());
  }

  function isSelfWrite(relPath) {
    const ts = recentSelfWrites.get(relPath);
    if (!ts) return false;
    if (Date.now() - ts < 2500) return true;
    recentSelfWrites.delete(relPath);
    return false;
  }

  function broadcast(payload) {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function ensureWatcher() {
    if (watcher) return;
    if (!fs.existsSync(NOTES_ROOT)) fs.mkdirSync(NOTES_ROOT, { recursive: true });
    try {
      watcher = fs.watch(NOTES_ROOT, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = String(filename).split(path.sep).join("/");
        if (
          rel.startsWith(".git/") ||
          rel === ".git" ||
          rel.endsWith(".DS_Store") ||
          rel.includes("/.DS_Store")
        ) {
          return;
        }
        pendingPaths.add(rel);
        if (watchDebounce) clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          const paths = Array.from(pendingPaths);
          pendingPaths = new Set();
          const externalPaths = paths.filter((p) => !isSelfWrite(p));
          broadcast({
            type: "fs-change",
            paths,
            externalPaths,
            ts: Date.now(),
          });
        }, 250);
      });
      if (typeof watcher.unref === "function") watcher.unref();
    } catch {
      // fallback if recursive watch unsupported
    }
  }

  async function handleRequest(req, res) {
    ensureWatcher();
    if (!req.url) return false;
    const url = new URL(req.url, "http://127.0.0.1");

    // Serve attachments from NOTES_ROOT/_attachments/
    if (url.pathname.startsWith("/attachments/") && req.method === "GET") {
      try {
        const name = decodeURIComponent(url.pathname.slice("/attachments/".length));
        if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) {
          res.statusCode = 400;
          res.end("Bad filename");
          return true;
        }
        const abs = path.join(NOTES_ROOT, "_attachments", name);
        if (!fs.existsSync(abs)) {
          res.statusCode = 404;
          res.end("Not found");
          return true;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", mimeFor(abs));
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        fs.createReadStream(abs).pipe(res);
        return true;
      } catch (err) {
        res.statusCode = 500;
        res.end(String(err));
        return true;
      }
    }

    if (!url.pathname.startsWith("/api/")) return false;

    try {
      if (url.pathname === "/api/events" && req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        res.write(`data: ${JSON.stringify({ type: "connected", ts: Date.now() })}\n\n`);
        sseClients.add(res);
        const hb = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(hb);
            sseClients.delete(res);
          }
        }, 25000);
        req.on("close", () => {
          clearInterval(hb);
          sseClients.delete(res);
        });
        return true;
      }

      if (url.pathname === "/api/tree" && req.method === "GET") {
        const tree = scanDir(NOTES_ROOT);
        const git = await getGitStatus();
        const meta = readMeta();
        sendJson(res, 200, { root: NOTES_ROOT, tree, git, folderIcons: meta.folderIcons });
        return true;
      }

      if (url.pathname === "/api/folder-icon" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const folderPath = String(body.path || "").replace(/^\/+|\/+$/g, "");
        const icon = String(body.icon || "").trim();
        if (!folderPath) {
          sendJson(res, 400, { error: "Missing folder path" });
          return true;
        }
        safeResolve(folderPath);
        const meta = readMeta();
        if (icon) {
          meta.folderIcons[folderPath] = icon;
        } else {
          delete meta.folderIcons[folderPath];
        }
        markSelfWrite(".notes-meta.json");
        writeMeta(meta);
        sendJson(res, 200, { ok: true, folderIcons: meta.folderIcons });
        return true;
      }

      if (url.pathname === "/api/archive-done" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const rel = String(body.path || "").replace(/^\/+/, "");
        if (!rel || !rel.endsWith(".md")) {
          sendJson(res, 400, { error: "Missing markdown path" });
          return true;
        }
        if (DONE_DIR && rel.startsWith(`${DONE_DIR}/`)) {
          sendJson(res, 400, { error: "Already in Done archive" });
          return true;
        }
        const abs = safeResolve(rel);
        if (!fs.existsSync(abs)) {
          sendJson(res, 404, { error: "Not found" });
          return true;
        }

        let fm;
        let sourceContent;
        if (typeof body.content === "string") {
          sourceContent = body.content;
          fm = normalizeFm(body.frontmatter || {});
        } else {
          const parsed = matter(fs.readFileSync(abs, "utf-8"));
          fm = normalizeFm(parsed.data);
          sourceContent = parsed.content.replace(/^\n+/, "");
        }

        const lines = sourceContent.split("\n");
        const checkedRe = /^([ \t]*)[-*]\s+\[[xX]\]\s*(.*)$/;
        const keptLines = [];
        const movedBlocks = [];

        let i = 0;
        while (i < lines.length) {
          const m = lines[i].match(checkedRe);
          if (m) {
            const baseIndent = m[1].replace(/\t/g, "  ").length;
            const mainText = m[2].trim();
            const subLines = [];
            let j = i + 1;
            while (j < lines.length) {
              const nextLine = lines[j];
              if (nextLine.trim() === "") {
                // Keep blank lines only if followed by indented child blocks of this task
                let k = j + 1;
                while (k < lines.length && lines[k].trim() === "") k++;
                if (k < lines.length) {
                  const aheadIndent = lines[k].match(/^([ \t]*)/)[1].replace(/\t/g, "  ").length;
                  if (aheadIndent > baseIndent) {
                    subLines.push("");
                    j++;
                    continue;
                  }
                }
                break;
              }
              const nextIndent = nextLine.match(/^([ \t]*)/)[1].replace(/\t/g, "  ").length;
              if (nextIndent > baseIndent) {
                subLines.push(nextLine.slice(Math.min(baseIndent, nextLine.length)));
                j++;
              } else {
                break;
              }
            }
            if (mainText || subLines.length > 0) {
              const sourceLabel =
                rel === "ToDo.md" ? "" : ` *(${path.basename(rel, ".md")})*`;
              const headLine = mainText
                ? `- [x] ${mainText}${sourceLabel}`
                : `- [x]${sourceLabel}`;
              const itemBlock = [headLine, ...subLines].join("\n");
              movedBlocks.push(itemBlock);
            }
            i = j;
          } else {
            keptLines.push(lines[i]);
            i++;
          }
        }

        if (movedBlocks.length === 0) {
          sendJson(res, 200, { ok: true, movedCount: 0 });
          return true;
        }

        // Collapse excessive blank lines left by removed items
        const nextSourceContent = keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";

        // Local date for monthly archive file (e.g. ToDo/Done/YYYY-MM.md)
        const now = new Date();
        const todayIso = localIsoDate(now);
        const monthKey = todayIso.slice(0, 7); // YYYY-MM
        const headingLocale = body.locale === "ru" ? "ru-RU" : "en-US";
        const dayHeading = localDayHeading(now, headingLocale);
        const targetRel = `${DONE_DIR}/${monthKey}.md`;
        const targetAbs = safeResolve(targetRel);
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });

        let doneFm = { icon: "✅", updated: todayIso };
        let doneBody = "";
        if (fs.existsSync(targetAbs)) {
          const parsedDone = matter(fs.readFileSync(targetAbs, "utf-8"));
          doneFm = { ...normalizeFm(parsedDone.data), updated: todayIso };
          if (!doneFm.icon) doneFm.icon = "✅";
          doneBody = parsedDone.content.replace(/^\n+/, "");
        }

        const headingLine = `## ${dayHeading}`;
        const doneLines = doneBody ? doneBody.split("\n") : [];
        const firstHeadingIdx = doneLines.findIndex(
          (l) => l.trim().toLowerCase() === headingLine.toLowerCase()
        );
        const insertion = movedBlocks.join("\n");

        let nextDoneBody;
        if (firstHeadingIdx !== -1) {
          doneLines.splice(firstHeadingIdx + 1, 0, insertion);
          nextDoneBody = doneLines.join("\n").trim() + "\n";
        } else {
          nextDoneBody = `${headingLine}\n${insertion}\n\n${doneBody}`.trim() + "\n";
        }

        // Ensure Done folder has ✅ icon in .notes-meta.json
        const meta = readMeta();
        if (DONE_DIR && !meta.folderIcons[DONE_DIR]) {
          meta.folderIcons[DONE_DIR] = "✅";
          markSelfWrite(".notes-meta.json");
          writeMeta(meta);
        }

        markSelfWrite(targetRel);
        fs.writeFileSync(targetAbs, matter.stringify(nextDoneBody, doneFm), "utf-8");

        const nextSourceFm = { ...fm, updated: todayIso };
        markSelfWrite(rel);
        const sourceOut =
          Object.keys(nextSourceFm).length > 0
            ? matter.stringify(nextSourceContent, nextSourceFm)
            : nextSourceContent;
        fs.writeFileSync(abs, sourceOut, "utf-8");
        const stat = fs.statSync(abs);

        sendJson(res, 200, {
          ok: true,
          movedCount: movedBlocks.length,
          targetPath: targetRel,
          monthKey,
          content: nextSourceContent,
          frontmatter: nextSourceFm,
          mtime: stat.mtimeMs,
        });
        return true;
      }

      if (url.pathname === "/api/quick-entry" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const text = String(body.text || "").trim();
        const note = String(body.note || "").trim();
        const heading = String(body.heading || "").trim();
        const rawTarget = String(body.target || "inbox").trim();
        if (!text) {
          sendJson(res, 400, { error: "Empty entry text" });
          return true;
        }

        const targetRel =
          rawTarget === "inbox"
            ? "Inbox.md"
            : rawTarget === "todo"
              ? "ToDo.md"
              : rawTarget.replace(/^\/+/, "");
        if (!targetRel.endsWith(".md")) {
          sendJson(res, 400, { error: "Target file must end with .md" });
          return true;
        }
        const abs = safeResolve(targetRel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });

        const stamp = localStamp();
        const isoDate = stamp.slice(0, 10);
        let fm = {};
        let existingBody = "";
        if (fs.existsSync(abs)) {
          const parsed = matter(fs.readFileSync(abs, "utf-8"));
          fm = normalizeFm(parsed.data);
          existingBody = parsed.content.replace(/^\n+/, "");
        } else if (targetRel === "Inbox.md") {
          fm = { icon: "📥" };
        } else if (targetRel === "ToDo.md") {
          fm = { icon: "⏰" };
        }
        fm.updated = isoDate;

        let nextBody;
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
                when: body.when || null,
                evening: Boolean(body.evening),
                someday: Boolean(body.someday),
                deadline: body.deadline || null,
              })
            : text;
          let itemBlock = headLine;
          if (note) {
            const noteLines = note.split("\n");
            const indented = noteLines
              .map((l) => (l.trim() === "" ? "" : `  ${l}`))
              .join("\n");
            itemBlock = asTask ? `${headLine}\n\n${indented}` : `${headLine}\n${note}`;
          }

          const lines = existingBody ? existingBody.split("\n") : [];
          let insertIdx = -1;

          if (heading) {
            const needle = cleanHeadingText(heading).toLowerCase();
            const hIdx = lines.findIndex((l) => {
              const m = l.match(/^##[ \t]+(.+?)[ \t]*#*$/);
              return m && cleanHeadingText(m[1]).toLowerCase() === needle;
            });
            if (hIdx !== -1) {
              insertIdx = hIdx + 1;
              while (insertIdx < lines.length && lines[insertIdx].trim() === "") {
                insertIdx++;
              }
            }
          } else if (targetRel === "ToDo.md") {
            // Default to the first ## section in ToDo.md if present
            const firstH2 = lines.findIndex((l) => /^##[ \t]+\S/.test(l));
            if (firstH2 !== -1) {
              insertIdx = firstH2 + 1;
              while (insertIdx < lines.length && lines[insertIdx].trim() === "") {
                insertIdx++;
              }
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

        const out = Object.keys(fm).length > 0 ? matter.stringify(nextBody, fm) : nextBody;
        markSelfWrite(targetRel);
        fs.writeFileSync(abs, out, "utf-8");
        const stat = fs.statSync(abs);
        sendJson(res, 200, {
          ok: true,
          path: targetRel,
          content: nextBody,
          frontmatter: fm,
          mtime: stat.mtimeMs,
        });
        return true;
      }

      if (url.pathname === "/api/tasks" && req.method === "GET") {
        const result = collectAllTasks(NOTES_ROOT);
        sendJson(res, 200, result);
        return true;
      }

      if (url.pathname === "/api/tasks/mutate" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        try {
          markSelfWrite(body.filePath);
          const result = mutateTaskInFile(NOTES_ROOT, safeResolve, body);
          sendJson(res, 200, result);
        } catch (err) {
          const code = err?.statusCode || 400;
          sendJson(res, code, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return true;
      }

      if (url.pathname === "/api/search" && req.method === "GET") {
        const q = url.searchParams.get("q") || "";
        const scope = url.searchParams.get("scope") || "deep";
        const hits = searchAllNotes(q, { scope });
        sendJson(res, 200, { hits });
        return true;
      }

      if (url.pathname === "/api/file" && req.method === "GET") {
        const rel = url.searchParams.get("path") || "";
        if (!rel) {
          sendJson(res, 400, { error: "Missing path" });
          return true;
        }
        const abs = safeResolve(rel);
        if (!fs.existsSync(abs)) {
          sendJson(res, 404, { error: "Not found" });
          return true;
        }
        const raw = fs.readFileSync(abs, "utf-8");
        const stat = fs.statSync(abs);
        const parsed = matter(raw);
        sendJson(res, 200, {
          path: rel,
          name: path.basename(rel, ".md"),
          frontmatter: normalizeFm(parsed.data),
          content: parsed.content.replace(/^\n+/, ""),
          mtime: stat.mtimeMs,
        });
        return true;
      }

      if (url.pathname === "/api/file" && req.method === "PUT") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const rel = body.path;
        if (!rel) {
          sendJson(res, 400, { error: "Missing path" });
          return true;
        }
        const abs = safeResolve(rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });

        const fm =
          body.frontmatter && Object.keys(body.frontmatter).length > 0
            ? normalizeFm(body.frontmatter)
            : null;
        const content = typeof body.content === "string" ? body.content : "";
        const out = fm ? matter.stringify(content, fm) : content;
        markSelfWrite(rel);
        fs.writeFileSync(abs, out, "utf-8");
        const stat = fs.statSync(abs);
        sendJson(res, 200, { ok: true, path: rel, mtime: stat.mtimeMs });
        return true;
      }

      if (url.pathname === "/api/file" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const folder = (body.folder || "").replace(/^\/+|\/+$/g, "");
        const rawTitle = (body.title || "Новая заметка")
          .trim()
          .replace(/[\\/:"*?<>|]/g, " ");
        const baseName = rawTitle || "Новая заметка";

        let candidate = folder ? `${folder}/${baseName}.md` : `${baseName}.md`;
        let n = 2;
        while (fs.existsSync(safeResolve(candidate))) {
          candidate = folder ? `${folder}/${baseName} ${n}.md` : `${baseName} ${n}.md`;
          n++;
        }

        const abs = safeResolve(candidate);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const fm = normalizeFm(
          body.frontmatter || { updated: new Date().toISOString().slice(0, 10) }
        );
        const initialContent = typeof body.content === "string" ? body.content : "";
        markSelfWrite(candidate);
        fs.writeFileSync(abs, matter.stringify(initialContent, fm), "utf-8");
        sendJson(res, 201, { ok: true, path: candidate });
        return true;
      }

      if (url.pathname === "/api/folder" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const parent = (body.parent || "").replace(/^\/+|\/+$/g, "");
        const name = (body.name || "").trim().replace(/[\\/:"*?<>|]/g, " ");
        if (!name) {
          sendJson(res, 400, { error: "Missing folder name" });
          return true;
        }
        const rel = parent ? `${parent}/${name}` : name;
        const abs = safeResolve(rel);
        fs.mkdirSync(abs, { recursive: true });
        sendJson(res, 201, { ok: true, path: rel });
        return true;
      }

      if (url.pathname === "/api/rename" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const oldRel = body.path;
        const newTitle = (body.title || "").trim().replace(/[\\/:"*?<>|]/g, " ");
        if (!oldRel || !newTitle) {
          sendJson(res, 400, { error: "Missing path or title" });
          return true;
        }
        const oldAbs = safeResolve(oldRel);
        if (!fs.existsSync(oldAbs)) {
          sendJson(res, 404, { error: "Not found" });
          return true;
        }
        const isDir = fs.statSync(oldAbs).isDirectory();
        const dir = path.dirname(oldRel);
        const newName = isDir ? newTitle : `${newTitle}.md`;
        const newRel = dir === "." ? newName : `${dir}/${newName}`;
        if (newRel === oldRel) {
          sendJson(res, 200, { ok: true, path: oldRel });
          return true;
        }
        const newAbs = safeResolve(newRel);
        if (fs.existsSync(newAbs)) {
          sendJson(res, 409, { error: "Already exists" });
          return true;
        }
        markSelfWrite(oldRel);
        markSelfWrite(newRel);
        fs.renameSync(oldAbs, newAbs);
        if (isDir) {
          markSelfWrite(".notes-meta.json");
          remapFolderIconMeta(oldRel, newRel);
        }
        sendJson(res, 200, { ok: true, path: newRel });
        return true;
      }

      if (url.pathname === "/api/move" && req.method === "POST") {
        const body = JSON.parse((await readRawBody(req)).toString("utf-8"));
        const oldRel = body.path;
        const targetFolder = String(body.targetFolder || "").replace(/^\/+|\/+$/g, "");
        if (!oldRel) {
          sendJson(res, 400, { error: "Missing path" });
          return true;
        }
        const oldAbs = safeResolve(oldRel);
        if (!fs.existsSync(oldAbs)) {
          sendJson(res, 404, { error: "Not found" });
          return true;
        }
        const isDir = fs.statSync(oldAbs).isDirectory();
        const base = path.basename(oldRel);
        const newRel = targetFolder ? `${targetFolder}/${base}` : base;
        if (newRel === oldRel) {
          sendJson(res, 200, { ok: true, path: oldRel });
          return true;
        }
        // Prevent moving a folder into itself or its own descendant
        if (targetFolder === oldRel || targetFolder.startsWith(oldRel + "/")) {
          sendJson(res, 400, { error: "Нельзя переместить папку внутрь самой себя" });
          return true;
        }
        const newAbs = safeResolve(newRel);
        if (fs.existsSync(newAbs)) {
          sendJson(res, 409, { error: "Target already exists" });
          return true;
        }
        fs.mkdirSync(path.dirname(newAbs), { recursive: true });
        markSelfWrite(oldRel);
        markSelfWrite(newRel);
        fs.renameSync(oldAbs, newAbs);
        if (isDir) {
          markSelfWrite(".notes-meta.json");
          remapFolderIconMeta(oldRel, newRel);
        }
        sendJson(res, 200, { ok: true, path: newRel });
        return true;
      }

      if (url.pathname === "/api/file" && req.method === "DELETE") {
        const rel = url.searchParams.get("path") || "";
        const recursive = url.searchParams.get("recursive") === "1";
        if (!rel) {
          sendJson(res, 400, { error: "Missing path" });
          return true;
        }
        const abs = safeResolve(rel);
        if (fs.existsSync(abs)) {
          markSelfWrite(rel);
          const stat = fs.statSync(abs);
          if (stat.isDirectory()) {
            fs.rmSync(abs, { recursive, force: recursive });
            markSelfWrite(".notes-meta.json");
            remapFolderIconMeta(rel, null);
          } else {
            fs.unlinkSync(abs);
          }
        }
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (url.pathname === "/api/upload" && req.method === "POST") {
        const buf = await readRawBody(req, 50 * 1024 * 1024);
        const rawHeaderName = req.headers["x-filename"]
          ? decodeURIComponent(String(req.headers["x-filename"]))
          : "image.png";
        const contentType = String(req.headers["content-type"] || "");
        let ext = path.extname(rawHeaderName).toLowerCase();
        if (!ext) {
          if (contentType.includes("png")) ext = ".png";
          else if (contentType.includes("jpeg") || contentType.includes("jpg")) ext = ".jpg";
          else if (contentType.includes("webp")) ext = ".webp";
          else if (contentType.includes("gif")) ext = ".gif";
          else ext = ".bin";
        }
        const slug = path
          .basename(rawHeaderName, path.extname(rawHeaderName))
          .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, "-")
          .slice(0, 40) || "clip";
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const rand = crypto.randomBytes(3).toString("hex");
        const filename = `${stamp}-${rand}-${slug}${ext}`;
        const attachmentsDir = path.join(NOTES_ROOT, "_attachments");
        fs.mkdirSync(attachmentsDir, { recursive: true });
        markSelfWrite(`_attachments/${filename}`);
        fs.writeFileSync(path.join(attachmentsDir, filename), buf);
        sendJson(res, 201, {
          ok: true,
          url: `/attachments/${filename}`,
          path: `_attachments/${filename}`,
        });
        return true;
      }

      if (url.pathname === "/api/import-notion" && req.method === "POST") {
        const buf = await readRawBody(req, 200 * 1024 * 1024);
        const folder = url.searchParams.get("folder") || "Notion";
        const result = await importNotionZip(buf, folder);
        sendJson(res, 200, result);
        return true;
      }

      if (url.pathname === "/api/git/status" && req.method === "GET") {
        sendJson(res, 200, await getGitStatus());
        return true;
      }

      if (url.pathname === "/api/git/commit" && req.method === "POST") {
        const raw = (await readRawBody(req)).toString("utf-8").trim();
        let message = "Notes snapshot";
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed.message) message = String(parsed.message);
          } catch {
            // ignore
          }
        }
        const result = await runGitAutoCommit(message);
        sendJson(res, 200, result);
        return true;
      }

      sendJson(res, 404, { error: "Unknown endpoint" });
      return true;
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      return true;
    }
  }

  return { handleRequest };
}
