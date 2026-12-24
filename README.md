<p align="center">
  <img src="public/icon-512.png" alt="Orime" width="84" height="84" />
</p>

<h1 align="center">Orime</h1>

<p align="center">
  <strong>Local-first Markdown notes &amp; tasks over plain <code>.md</code> files.</strong><br/>
  Calm block editing, scheduled tasks &amp; deadlines, live Git sync, and an optional Telegram Inbox bot — zero lock-in, works seamlessly alongside AI coding agents.
</p>

<p align="center">
  <strong><a href="https://mixvlad.github.io/orime/">Try Live Demo →</a></strong> &nbsp;•&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;•&nbsp;
  <a href="#features">Features</a> &nbsp;•&nbsp;
  <a href="#markdown-format">Markdown Format</a> &nbsp;•&nbsp;
  <a href="#docker--self-hosting">Docker</a> &nbsp;•&nbsp;
  <a href="#telegram-inbox-bot">Telegram Bot</a>
</p>

<p align="center">
  <em>Interactive browser demo runs entirely in <code>localStorage</code> — no signup, no server required.</em>
</p>

---

<p align="center">
  <img src="docs/demo.gif" alt="Orime live walkthrough: Today, inline task card, Quick Entry, Quick Find, BlockNote, Dark Mode" width="100%" />
</p>

## Why Orime?

*Orime* (折り目) means a crisp fold or crease in paper — and, idiomatically, neatness and order.

Most note apps trap your writing inside a proprietary cloud database, while most plain-text editors make daily task planning feel like maintaining a plugin stack. **Orime** puts a fast, quiet block editor and aggregated task workspace directly on top of a regular folder of `.md` files:

- **Your files stay plain Markdown + YAML frontmatter.** Open the same folder in VS Code, Obsidian, Vim, or let AI agents (Claude Code, Codex, Cursor) read and edit your notes directly — external changes reload live via SSE.
- **No database, no sync vendor.** Versioning and multi-device sync run on standard Git (`commit + pull --rebase + push`).
- **One UI for both notes and daily execution.** Write long-form docs with drag handles, slash commands, and inline screenshots, while every `- [ ]` checkbox across active files feeds into **Today**, **Upcoming**, and **All Tasks**.

### Live sync with AI coding agents & external editors

<p align="center">
  <img src="docs/demo-ai-sync.gif" alt="Claude Code editing ToDo.md on disk while Orime updates Today live via SSE" width="100%" />
</p>

<details>
<summary>More screenshots (Today Light, Editor Dark)</summary>

<p align="center">
  <img src="docs/today-light.png" alt="Orime Today view (Light)" width="100%" />
</p>

<p align="center">
  <img src="docs/editor-dark.png" alt="Orime BlockNote editor (Dark)" width="100%" />
</p>

</details>

## Features

- **Aggregated Task Views (`/today`, `/upcoming`, `/tasks`)**
  - Pulls open tasks from across your active `.md` files while keeping `Archive/` and `ToDo/Done/` out of the way.
  - Expand any task inline into an elevated card to edit title, notes, checklist subtasks, start date (**When**), and **Deadline** — written straight back to the source Markdown line.
  - Natural date input in English and Russian (`tomorrow`, `fri`, `in 3 days`, `Dec 31`, `evening`, `someday`, `завтра`, `в пт`, `через 3 дня`).
  - One-click **To Done (`⌘⇧L`)** moves completed tasks into monthly `ToDo/Done/YYYY-MM.md` logbooks.
- **Block Editor (BlockNote)**
  - Clean page headers, optional emoji icons, project progress rings, drag handles, `/` block menu, internal `.md` links, and pasting/dragging screenshots directly inside checkboxes (`_attachments/`).
- **Fast Navigation & Capture**
  - Two-pass **Quick Find (`⌘K`)**: instant titles, headings, and recent pages first; press `Tab` for full-text and archive search.
  - **Quick Entry (`⌘⇧E`)**: drop a note into `Inbox.md` or schedule a task into any page/section without leaving your current screen.
- **Self-Hosted Friendly**
  - Built-in two-way **Git auto-sync** (startup, manual button, and every 2 minutes).
  - **Notion export importer** (`.zip` Markdown & CSV) with automatic asset relinking.
  - Optional **Telegram Inbox bot** for capturing links, photos, files, and voice notes from mobile straight into `Inbox.md` or `ToDo.md`.
  - **English & Russian UI** (auto-detected from browser language, toggleable anytime via `EN` / `RU` in the sidebar footer), light & dark themes, and mobile PWA support.

## Markdown Format

Orime adds only minimal inline tokens to standard Markdown checkboxes — files remain completely readable in any plain-text editor:

```markdown
## Focus

- [ ] Publish Orime open-source release @2026-12-24 ⚑2026-12-28 #release
  Keep README crisp: quickstart, plain Markdown format, and live screenshots.
  - [x] Verify Docker Compose build on clean directory
  - [ ] Tag release on GitHub
- [ ] Book dentist appointment @2026-12-24 @evening #personal
- [ ] Read A Pattern Language @someday
```

| Token | Meaning |
| :--- | :--- |
| `@YYYY-MM-DD` | Start date (**When**) — surfaces in **Today** on that date |
| `@evening` | **This Evening** section in Today |
| `@someday` | Moves task to **Someday** tab |
| `⚑YYYY-MM-DD` (or `due:YYYY-MM-DD`) | Hard **Deadline** with countdown & overdue indicator |
| `#tag` | Optional tag filter chip (tag bar appears only when tags exist) |

## Quick Start

### Option 1: Docker one-liner (recommended)

Prebuilt multi-arch images (`linux/amd64` and `linux/arm64`) are published to GitHub Container Registry:

```bash
docker run -d \
  --name orime \
  -p 127.0.0.1:4321:4321 \
  -v ~/Notes:/data/notes \
  -e TZ="$(readlink /etc/localtime 2>/dev/null | sed 's|.*/zoneinfo/||' || echo UTC)" \
  ghcr.io/mixvlad/orime:latest
```

Open **http://127.0.0.1:4321**.

### Option 2: Run locally with Node.js 22+

```bash
git clone https://github.com/mixvlad/orime.git
cd orime
npm install
npm run build

NOTES_ROOT=~/Notes npm start
```

Open **http://127.0.0.1:4321**.

For hot-reload development:

```bash
NOTES_ROOT=~/Notes npm run dev
```

## Docker & Self-Hosting

Using Docker Compose (pulls `ghcr.io/mixvlad/orime:latest`, or pass `--build` to build locally):

```bash
cp .env.example .env
# Edit .env as needed (timezone, optional Telegram bot, Git identity)
mkdir -p notes
docker compose up -d
```

Orime listens on `127.0.0.1:4321` by default and mounts `./notes` to `/data/notes`.

For private HTTPS access from your phone and laptop without exposing ports to the public internet, see [`docker-compose.tailscale.example.yml`](docker-compose.tailscale.example.yml) and [`tailscale-serve.json`](tailscale-serve.json).

### Configuration

All settings are optional environment variables (see [`.env.example`](.env.example)):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NOTES_ROOT` | `~/Notes` | Folder containing your Markdown files |
| `HOST` / `PORT` | `127.0.0.1` / `4321` | Bind address and port |
| `TZ` | System timezone | Timezone for Today, timestamps, and monthly Done archives |
| `GIT_USER_NAME` / `GIT_USER_EMAIL` | *(git config)* | Commit author for automated Git sync |
| `ORIME_ARCHIVE_DIRS` | `Archive,Архив` | Comma-separated folders excluded from active tasks & quick find |
| `ORIME_DONE_DIR` | `ToDo/Done` | Folder for monthly completed-task logbooks |
| `ORIME_SOMEDAY_FILES` | `Someday.md,ToDo/Someday.md` | Files whose undated tasks default to Someday |

## Telegram Inbox Bot

Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USER_ID` in `.env` to enable a private, single-user capture bot:

- Send any text, link, forwarded post, photo, document, or voice note → saved to the top of `Inbox.md` (media downloaded to `_attachments/`).
- `/todo <task>` → prepends a checkbox to `ToDo.md`.
- `TELEGRAM_ROUTES="ideas:Ideas.md,work:Projects/Work.md"` → adds custom `/ideas` and `/work` slash commands.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘K` | Quick Find (`Tab` switches between titles and full-text/archive) |
| `⌘⇧E` | Quick Entry modal |
| `⌘⇧4` | Toggle block or image into a To-do item |
| `⌘⇧L` | Archive completed tasks on the current page into Done |
| `⌘\` | Toggle sidebar |
| `/` | BlockNote slash menu |

## Mobile PWA

<p align="center">
  <img src="docs/mobile-today.png" alt="Orime mobile Today view" width="320" />
</p>

Add Orime to your iOS Home Screen or install it as a Chrome desktop PWA — it ships with a web manifest, SVG favicon, and `180×180` / `192×192` / `512×512` icons.

## License

[MIT](LICENSE)
