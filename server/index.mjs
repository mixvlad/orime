import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNotesApi, mimeFor, NOTES_ROOT, runGitSync } from "./api.mjs";
import { startTelegramInboxBot } from "./telegram-bot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../dist");
const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || "127.0.0.1";

const api = createNotesApi();

const server = http.createServer(async (req, res) => {
  const handled = await api.handleRequest(req, res);
  if (handled) return;

  // Serve built static frontend from dist/
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  let target = path.resolve(DIST_DIR, rel || "index.html");
  if (!target.startsWith(DIST_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, "index.html");
  }
  if (!fs.existsSync(target)) {
    res.statusCode = 503;
    res.end("Frontend not built. Run `npm run build`.");
    return;
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", mimeFor(target));
  if (target.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  } else {
    res.setHeader("Cache-Control", "no-cache");
  }
  fs.createReadStream(target).pipe(res);
});

// Two-way Git sync (commit + pull --rebase + push) on startup and every 2 minutes
runGitSync("Startup sync").catch(() => {});
const autoSyncTimer = setInterval(() => {
  runGitSync("Auto-sync notes").catch(() => {});
}, 2 * 60 * 1000);
autoSyncTimer.unref();

server.listen(PORT, HOST, () => {
  console.log(`orime listening on http://${HOST}:${PORT} (notes: ${NOTES_ROOT})`);
  startTelegramInboxBot();
});
