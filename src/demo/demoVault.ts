export interface DemoFileRecord {
  frontmatter: Record<string, unknown>;
  content: string;
  mtime: number;
}

export interface DemoVaultState {
  version: number;
  files: Record<string, DemoFileRecord>;
  folders: string[];
  folderIcons: Record<string, string>;
  gitDirty: number;
  gitLastCommit: string;
}

export const DEMO_STORAGE_KEY = "orime-demo-vault-v1";

export function localIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysIso(offsetDays: number, base = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays);
  return localIsoDate(d);
}

export function localStamp(date = new Date()): string {
  const iso = localIsoDate(date);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${iso} ${hh}:${mm}`;
}

export function localDayHeading(date = new Date(), locale: "en" | "ru" = "en"): string {
  try {
    return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
      day: "numeric",
      month: "long",
    }).format(date);
  } catch {
    return localIsoDate(date);
  }
}

export function createSeedDemoVault(): DemoVaultState {
  const now = Date.now();
  const today = addDaysIso(0);
  const yesterday = addDaysIso(-1);
  const tomorrow = addDaysIso(1);
  const plus2 = addDaysIso(2);
  const plus3 = addDaysIso(3);
  const plus4 = addDaysIso(4);
  const plus6 = addDaysIso(6);
  const plus11 = addDaysIso(11);
  const monthKey = today.slice(0, 7);
  const yesterdayHeading = localDayHeading(new Date(Date.now() - 86400000), "en");

  const files: Record<string, DemoFileRecord> = {
    "Inbox.md": {
      frontmatter: { icon: "📥", updated: today },
      mtime: now - 1000 * 60 * 18,
      content: `### ${today} 09:40

Try editing anything here — everything in this demo stays in your browser's \`localStorage\`, and you can reset it anytime from the sidebar footer.

---

### ${today} 08:15

Idea from morning walk: add \`⌘K\` quick jump to headings so long architecture docs don't need manual scrolling.

---

### ${yesterday} 21:05

[Local-First Software: You Own Your Data, in spite of the Cloud](https://www.inkandswitch.com/local-first/) — revisit the section on plain files vs proprietary sync engines.

---
`,
    },
    "ToDo.md": {
      frontmatter: { icon: "🎯", updated: today },
      mtime: now - 1000 * 60 * 5,
      content: `## Focus

- [ ] Review Orime interactive demo & README @${today} ⚑${plus3} #launch
  Expand this card to edit title, notes, subtasks, start date, or deadline — written straight back to plain Markdown.
  - [x] Verify Today, Upcoming, and All Tasks views
  - [ ] Try natural date input like "tomorrow", "fri", or "in 3 days"
  - [ ] Press ⌘K for Quick Find or ⌘⇧E for Quick Entry
- [ ] Draft release notes for v1.0.0 @${today} #release
- [ ] Pick up espresso beans on the way home @${today} @evening #personal
- [ ] Sketch onboarding flow for first-time Docker users @${tomorrow} #docs
- [ ] Renew SSL certificate for homelab reverse proxy @${plus4} ⚑${plus6} #ops
- [ ] Plan autumn trip itinerary @${plus11} #personal

## Later

- [ ] Audit keyboard shortcuts across Safari and Firefox #polish
- [ ] Write a short note comparing plain .md vaults with database-backed tools @someday #writing
`,
    },
    "Orime Launch.md": {
      frontmatter: { icon: "🚀", kind: "project", updated: today },
      mtime: now - 1000 * 60 * 30,
      content: `Orime puts a calm block editor and aggregated task views directly on top of a regular folder of \`.md\` files — no database, no lock-in.

## Why plain Markdown?

Because your notes stay readable in VS Code, Obsidian, Vim, or by AI coding agents (**Claude Code**, **Codex**, **Cursor**). When an external tool edits a file on disk, Orime reloads it live over SSE.

See [Architecture](Orime%20Launch/Architecture.md) for the file layout and token format.

## Milestones

- [x] Plain Markdown + YAML frontmatter storage
- [x] Two-way Git auto-sync every 2 minutes
- [ ] Publish prebuilt multi-arch Docker image to GHCR @${today} #release
- [ ] Record 20-second split-screen demo with AI agent editing \`.md\` @${plus2} ⚑${plus4} #launch
- [ ] Submit to awesome-selfhosted after v1.0.0 settles @${plus6} #launch
`,
    },
    "Orime Launch/Architecture.md": {
      frontmatter: { icon: "📐", updated: today },
      mtime: now - 1000 * 60 * 90,
      content: `## Minimal task syntax

Orime adds only lightweight inline tokens to standard Markdown checkboxes:

\`\`\`markdown
- [ ] Ship v1.0.0 release @${today} ⚑${plus3} #release
  Optional indented note lines stay attached to the task.
  - [x] Build static frontend
  - [ ] Push container image
- [ ] Evening reading @${today} @evening
- [ ] Revisit someday @someday
\`\`\`

## Zero proprietary database

- **Source of truth:** your folder of \`.md\` files.
- **Sync & history:** ordinary Git (\`commit + pull --rebase + push\`).
- **Live reload:** \`fs.watch\` + Server-Sent Events keep the UI fresh when you or an AI agent edit a file externally.
- **Mobile capture:** optional single-user Telegram bot writes straight into \`Inbox.md\` and \`ToDo.md\`.
`,
    },
    "Orime Launch/Release Checklist.md": {
      frontmatter: { icon: "📋", updated: today },
      mtime: now - 1000 * 60 * 45,
      content: `## Pre-flight

- [x] Clean EN / RU localization toggle in sidebar footer
- [x] Mobile PWA icons and web manifest
- [ ] Double-check dark mode contrast on code blocks @${today} #design
- [ ] Tag \`v1.0.0\` and verify \`docker run\` one-liner @${tomorrow} ⚑${plus3} #release
`,
    },
    "Reading & Ideas.md": {
      frontmatter: { icon: "📚", updated: yesterday },
      mtime: now - 1000 * 60 * 60 * 14,
      content: `## Books to read

- [ ] A Pattern Language — Christopher Alexander @someday #reading
- [ ] The Timeless Way of Building @someday #reading
- [ ] Designing Data-Intensive Applications (re-read ch. 5 & 9) @someday #engineering

## Notes

Good tools get out of your way. Keep the surface calm: show only what matters today, leave the rest neatly folded into plain files.
`,
    },
    [`ToDo/Done/${monthKey}.md`]: {
      frontmatter: { icon: "✅", updated: yesterday },
      mtime: now - 1000 * 60 * 60 * 18,
      content: `## ${yesterdayHeading}

- [x] Design Sumi Monolith app icon (Orime) *(from ToDo)*
- [x] Add natural-language date parser for English & Russian *(from ToDo)*
- [x] Replace proprietary sync idea with standard Git auto-sync *(from Orime Launch)*
- [x] Test Notion .zip importer with nested images *(from Orime Launch)*
`,
    },
  };

  return {
    version: 1,
    files,
    folders: ["Orime Launch", "ToDo", "ToDo/Done"],
    folderIcons: {
      "ToDo/Done": "✅",
    },
    gitDirty: 0,
    gitLastCommit: new Date(now - 1000 * 60 * 12).toISOString(),
  };
}
