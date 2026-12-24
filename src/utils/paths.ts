export function isDonePath(rel: string): boolean {
  const clean = String(rel || "").replace(/^\/+/, "");
  return (
    clean === "ToDo/Done" ||
    clean.startsWith("ToDo/Done/") ||
    clean === "Done" ||
    clean.startsWith("Done/")
  );
}

export function isArchivedPath(rel: string): boolean {
  const clean = String(rel || "").replace(/^\/+/, "");
  return (
    isDonePath(clean) ||
    clean === "Archive.md" ||
    clean === "Archive" ||
    clean.startsWith("Archive/") ||
    clean === "Архив.md" ||
    clean === "Архив" ||
    clean.startsWith("Архив/")
  );
}

export function isDecisionPath(rel: string): boolean {
  const clean = String(rel || "").replace(/^\/+/, "");
  if (!clean.endsWith(".md")) return false;
  const parts = clean.split("/");
  if (parts.length < 2) return false;
  const parent = parts[parts.length - 2].toLowerCase();
  return parent === "decisions" || parent === "решения";
}
