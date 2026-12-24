import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import matter from "gray-matter";
import { NOTES_ROOT, runGitSync } from "./api.mjs";
import { localDayHeading, localIsoDate, localStamp } from "./config.mjs";

const BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const ALLOWED_USER_ID = String(process.env.TELEGRAM_ALLOWED_USER_ID || "").trim();
const BOT_LANG = (process.env.TELEGRAM_BOT_LANG || "en").trim().toLowerCase() === "ru" ? "ru" : "en";
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const API_BASE = BOT_TOKEN ? `https://api.telegram.org/bot${BOT_TOKEN}` : "";
const FILE_BASE = BOT_TOKEN ? `https://api.telegram.org/file/bot${BOT_TOKEN}` : "";

// Optional custom slash routes via env: e.g. TELEGRAM_ROUTES="ideas:Ideas.md,work:Projects/Work.md"
function parseExtraRoutes() {
  const map = new Map();
  const raw = (process.env.TELEGRAM_ROUTES || "").trim();
  if (!raw) return map;
  for (const pair of raw.split(",")) {
    const idx = pair.indexOf(":");
    if (idx <= 0) continue;
    const cmd = pair.slice(0, idx).trim().replace(/^\/+/, "").toLowerCase();
    const target = pair.slice(idx + 1).trim().replace(/^\/+/, "");
    if (cmd && target.endsWith(".md")) {
      map.set(cmd, target);
    }
  }
  return map;
}

const EXTRA_ROUTES = parseExtraRoutes();

let syncDebounce = null;
function scheduleSync() {
  if (syncDebounce) clearTimeout(syncDebounce);
  syncDebounce = setTimeout(() => {
    syncDebounce = null;
    runGitSync("Telegram Inbox").catch((err) => {
      console.error("[tg-bot] git sync failed:", err?.message || err);
    });
  }, 2000);
}

function dateKey(date = new Date()) {
  return localIsoDate(date).replace(/-/g, "");
}

async function tgApi(method, payload) {
  const res = await fetch(`${API_BASE}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  }
  return data.result;
}

async function sendReply(chatId, text, replyToId) {
  try {
    await tgApi("sendMessage", {
      chat_id: chatId,
      text,
      reply_to_message_id: replyToId,
      disable_web_page_preview: true,
    });
  } catch (err) {
    console.error("[tg-bot] sendMessage error:", err?.message || err);
  }
}

function renderEntities(text, entities) {
  if (!text) return "";
  if (!Array.isArray(entities) || entities.length === 0) return text;

  const links = entities
    .filter((e) => e.type === "text_link" && e.url)
    .sort((a, b) => b.offset - a.offset);

  let out = text;
  for (const e of links) {
    const label = out.slice(e.offset, e.offset + e.length);
    out = out.slice(0, e.offset) + `[${label}](${e.url})` + out.slice(e.offset + e.length);
  }
  return out;
}

function getForwardAttribution(msg) {
  const origin = msg.forward_origin;
  if (origin) {
    if (origin.type === "channel" && origin.chat?.title) {
      return origin.chat.username
        ? `${origin.chat.title} (@${origin.chat.username})`
        : origin.chat.title;
    }
    if (origin.type === "user" && origin.sender_user) {
      const u = origin.sender_user;
      return [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || "Telegram";
    }
    if (origin.type === "hidden_user" && origin.sender_user_name) {
      return origin.sender_user_name;
    }
    if (origin.type === "chat" && origin.sender_chat?.title) {
      return origin.sender_chat.title;
    }
  }
  if (msg.forward_from_chat?.title) return msg.forward_from_chat.title;
  if (msg.forward_from?.first_name) {
    return [msg.forward_from.first_name, msg.forward_from.last_name].filter(Boolean).join(" ");
  }
  if (msg.forward_sender_name) return msg.forward_sender_name;
  return null;
}

async function downloadTelegramFile(fileId, preferredName, fallbackExt) {
  const info = await tgApi("getFile", { file_id: fileId });
  if (!info.file_path) throw new Error("Missing file_path");
  const tooLargeMsg = BOT_LANG === "ru" ? "слишком большой (>15 МБ)" : "file too large (>15 MB)";
  if (info.file_size && info.file_size > MAX_DOWNLOAD_BYTES) {
    return { skipped: true, reason: tooLargeMsg };
  }
  const resp = await fetch(`${FILE_BASE}/${info.file_path}`);
  if (!resp.ok) throw new Error(`File download HTTP ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) {
    return { skipped: true, reason: tooLargeMsg };
  }

  const ext = path.extname(preferredName || info.file_path) || fallbackExt || ".bin";
  const rawBase = path.basename(preferredName || info.file_path, ext);
  const cleanBase =
    rawBase
      .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 42) || "file";
  const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 6);
  const finalName = `tg-${dateKey()}-${hash}-${cleanBase}${ext.toLowerCase()}`;

  const attDir = path.join(NOTES_ROOT, "_attachments");
  fs.mkdirSync(attDir, { recursive: true });
  fs.writeFileSync(path.join(attDir, finalName), buf);
  return { skipped: false, url: `/attachments/${finalName}`, filename: preferredName || finalName };
}

function prependToNote(relPath, defaultFm, blockMarkdown) {
  const abs = path.join(NOTES_ROOT, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  let fm = { ...defaultFm };
  let body = "";
  if (fs.existsSync(abs)) {
    const parsed = matter(fs.readFileSync(abs, "utf-8"));
    fm = { ...parsed.data };
    for (const [k, v] of Object.entries(fm)) {
      if (v instanceof Date) fm[k] = v.toISOString().slice(0, 10);
    }
    body = parsed.content.replace(/^\n+/, "");
  }
  fm.updated = localIsoDate();
  const nextBody = `${blockMarkdown.trim()}\n\n${body}`.trim() + "\n";
  fs.writeFileSync(abs, matter.stringify(nextBody, fm), "utf-8");
}

function prependToDo(taskText) {
  const abs = path.join(NOTES_ROOT, "ToDo.md");
  const todayHeading = localDayHeading(new Date(), BOT_LANG === "ru" ? "ru-RU" : "en-US");
  let fm = { icon: "⏰" };
  let body = "";
  if (fs.existsSync(abs)) {
    const parsed = matter(fs.readFileSync(abs, "utf-8"));
    fm = { ...parsed.data };
    for (const [k, v] of Object.entries(fm)) {
      if (v instanceof Date) fm[k] = v.toISOString().slice(0, 10);
    }
    body = parsed.content.replace(/^\n+/, "");
  }
  const lines = body.split("\n");
  const firstNonEmpty = lines.findIndex((l) => l.trim().length > 0);
  const item = `- [ ] ${taskText.trim()}`;
  let nextBody;
  if (firstNonEmpty !== -1 && lines[firstNonEmpty].trim().toLowerCase() === todayHeading.toLowerCase()) {
    lines.splice(firstNonEmpty + 1, 0, item);
    nextBody = lines.join("\n");
  } else {
    nextBody = `${todayHeading}\n${item}\n\n${body}`;
  }
  fs.writeFileSync(abs, matter.stringify(nextBody.trim() + "\n", fm), "utf-8");
}

function appendTaskToFile(relPath, text) {
  const abs = path.join(NOTES_ROOT, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  let fm = {};
  let body = "";
  if (fs.existsSync(abs)) {
    const parsed = matter(fs.readFileSync(abs, "utf-8"));
    fm = { ...parsed.data };
    for (const [k, v] of Object.entries(fm)) {
      if (v instanceof Date) fm[k] = v.toISOString().slice(0, 10);
    }
    body = parsed.content.replace(/^\n+/, "");
  }
  const stamp = localIsoDate();
  fm.updated = stamp;
  const nextBody = `${body.trim()}\n\n- [ ] ${text.trim()} *(Telegram, ${stamp})*\n`.replace(/^\n+/, "");
  fs.writeFileSync(abs, matter.stringify(nextBody, fm), "utf-8");
}

async function handleMessage(msg) {
  if (!msg || !msg.chat || !msg.from) return;
  const senderId = String(msg.from.id);
  if (!ALLOWED_USER_ID || senderId !== ALLOWED_USER_ID) {
    console.warn(`[tg-bot] Ignored unauthorized message from user ${senderId}`);
    return;
  }

  const chatId = msg.chat.id;
  const rawText = renderEntities(msg.text || msg.caption || "", msg.entities || msg.caption_entities).trim();
  const isRu = BOT_LANG === "ru";

  if (rawText === "/start" || rawText === "/help") {
    const extraLines = [...EXTRA_ROUTES.entries()].map(([cmd, target]) =>
      isRu ? `• /${cmd} <текст> → добавит в ${target}` : `• /${cmd} <text> → append to ${target}`
    );
    const helpLines = isRu
      ? [
          "📥 Личный Inbox-бот для Orime готов!",
          "",
          "• Любой текст, ссылка, фото, файл, голосовое или пересланный пост → сразу в Inbox.md",
          "• /todo <задача> → добавит чекбокс наверх ToDo.md",
          ...extraLines,
          "",
          "Синхронизация с Git автоматическая (~2 сек).",
        ]
      : [
          "📥 Your personal Orime Inbox bot is ready!",
          "",
          "• Any text, link, photo, file, voice note, or forwarded post → Inbox.md",
          "• /todo <task> → prepends a checkbox to ToDo.md",
          ...extraLines,
          "",
          "Git sync runs automatically (~2s).",
        ];
    await sendReply(chatId, helpLines.join("\n"), msg.message_id);
    return;
  }

  if (rawText.startsWith("/todo ") || /^todo:\s*/i.test(rawText)) {
    const task = rawText.replace(/^(\/todo\s+|todo:\s*)/i, "").trim();
    if (!task) {
      await sendReply(chatId, isRu ? "Напиши задачу после /todo" : "Add task text after /todo", msg.message_id);
      return;
    }
    prependToDo(task);
    scheduleSync();
    await sendReply(chatId, isRu ? "✅ Добавлено в ToDo.md" : "✅ Added to ToDo.md", msg.message_id);
    return;
  }

  // Custom configured slash routes via TELEGRAM_ROUTES
  const cmdMatch = rawText.match(/^\/([a-z0-9_-]+)\s+([\s\S]+)$/i);
  if (cmdMatch) {
    const cmd = cmdMatch[1].toLowerCase();
    const targetFile = EXTRA_ROUTES.get(cmd);
    if (targetFile) {
      appendTaskToFile(targetFile, cmdMatch[2]);
      scheduleSync();
      await sendReply(
        chatId,
        isRu ? `📝 Добавлено в ${targetFile}` : `📝 Added to ${targetFile}`,
        msg.message_id
      );
      return;
    }
  }

  // Default: save to Inbox.md (newest on top)
  const parts = [];
  const stamp = localStamp();
  const fwd = getForwardAttribution(msg);
  parts.push(
    fwd
      ? isRu
        ? `### ${stamp} · *из ${fwd}*`
        : `### ${stamp} · *from ${fwd}*`
      : `### ${stamp}`
  );

  if (rawText) {
    parts.push(rawText);
  }

  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const best = msg.photo[msg.photo.length - 1];
    try {
      const dl = await downloadTelegramFile(best.file_id, `photo-${msg.message_id}.jpg`, ".jpg");
      if (dl.skipped) parts.push(`*(Photo skipped: ${dl.reason})*`);
      else parts.push(`![photo](${dl.url})`);
    } catch (err) {
      parts.push(`*(Failed to download photo: ${err?.message || err})*`);
    }
  }

  if (msg.document) {
    try {
      const dl = await downloadTelegramFile(
        msg.document.file_id,
        msg.document.file_name || `doc-${msg.message_id}`,
        ""
      );
      if (dl.skipped) parts.push(`*(File ${msg.document.file_name || ""} skipped: ${dl.reason})*`);
      else parts.push(`📎 [${dl.filename}](${dl.url})`);
    } catch (err) {
      parts.push(`*(Failed to download file: ${err?.message || err})*`);
    }
  }

  if (msg.voice) {
    try {
      const dl = await downloadTelegramFile(
        msg.voice.file_id,
        `voice-${msg.message_id}.ogg`,
        ".ogg"
      );
      const sec = msg.voice.duration ? ` (${msg.voice.duration}s)` : "";
      if (dl.skipped) parts.push(`*(Voice note${sec} skipped: ${dl.reason})*`);
      else parts.push(`🎙️ [${isRu ? "Голосовое сообщение" : "Voice note"}${sec}](${dl.url})`);
    } catch (err) {
      parts.push(`*(Failed to download voice note: ${err?.message || err})*`);
    }
  }

  if (parts.length === 1) {
    parts.push(isRu ? "*(Медиа-сообщение без текста)*" : "*(Media message without text)*");
  }

  parts.push("---");
  prependToNote("Inbox.md", { icon: "📥" }, parts.join("\n\n"));
  scheduleSync();
  await sendReply(chatId, isRu ? "📥 Сохранено в Inbox.md" : "📥 Saved to Inbox.md", msg.message_id);
}

export function startTelegramInboxBot() {
  if (!BOT_TOKEN) {
    return;
  }
  if (!ALLOWED_USER_ID) {
    console.warn("[tg-bot] TELEGRAM_BOT_TOKEN is set, but TELEGRAM_ALLOWED_USER_ID is missing — bot disabled for safety.");
    return;
  }

  let offset = 0;
  let backoffMs = 2000;
  console.log(`[tg-bot] Starting Telegram Inbox bot (allowed user: ${ALLOWED_USER_ID})`);

  const loop = async () => {
    while (true) {
      try {
        const res = await fetch(`${API_BASE}/getUpdates`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            offset,
            timeout: 30,
            allowed_updates: ["message"],
          }),
          signal: AbortSignal.timeout(45000),
        });
        const data = await res.json();
        if (!data.ok) {
          throw new Error(data.description || `HTTP ${res.status}`);
        }
        backoffMs = 2000;
        for (const upd of data.result || []) {
          offset = upd.update_id + 1;
          if (upd.message) {
            await handleMessage(upd.message);
          }
        }
      } catch (err) {
        console.error("[tg-bot] poll error:", err?.message || err);
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 30000);
      }
    }
  };

  loop();
}
