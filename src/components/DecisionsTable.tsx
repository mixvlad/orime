import { useState } from "react";
import { CheckCircle, Clock } from "@phosphor-icons/react";
import type { TreeNode } from "../api";
import { useLocale } from "../i18n";
import { isDecisionPath } from "../utils/paths";
import { AppTooltip, ICON_SIZE, ICON_WEIGHT } from "./ui";

interface DecisionsTableProps {
  files: TreeNode[];
  onOpenNote: (path: string) => void;
  onToggleStatus: (path: string, currentStatus: string) => Promise<void>;
}

function isDecidedStatus(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  return s === "решено" || s === "done" || s === "decided" || s === "resolved";
}

export function DecisionsTable({
  files,
  onOpenNote,
  onToggleStatus,
}: DecisionsTableProps) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<"open" | "all" | "done">("open");

  const decisionFiles = files.filter((f) => isDecisionPath(f.path));

  const folderLabel = (() => {
    if (decisionFiles.length === 0) return "Decisions/";
    const first = decisionFiles[0].path;
    const idx = first.lastIndexOf("/");
    return idx > 0 ? `${first.slice(0, idx)}/` : "Decisions/";
  })();

  const openCount = decisionFiles.filter(
    (f) => !isDecidedStatus(f.frontmatter?.status)
  ).length;
  const doneCount = decisionFiles.length - openCount;

  const visible = decisionFiles.filter((f) => {
    const isDone = isDecidedStatus(f.frontmatter?.status);
    if (filter === "open") return !isDone;
    if (filter === "done") return isDone;
    return true;
  });

  return (
    <div className="db-scroll">
      <div className="db-inner">
        <h1 className="db-title">{t.decisionsTable}</h1>
        <p className="db-subtitle">{t.decisionsSubtitle(folderLabel)}</p>

        <div className="db-tabs">
          <button
            type="button"
            className={`db-tab ${filter === "open" ? "active" : ""}`}
            onClick={() => setFilter("open")}
          >
            {t.decisionsOpenTab(openCount)}
          </button>
          <button
            type="button"
            className={`db-tab ${filter === "all" ? "active" : ""}`}
            onClick={() => setFilter("all")}
          >
            {t.decisionsAllTab(decisionFiles.length)}
          </button>
          <button
            type="button"
            className={`db-tab ${filter === "done" ? "active" : ""}`}
            onClick={() => setFilter("done")}
          >
            {t.decisionsDoneTab(doneCount)}
          </button>
        </div>

        <table className="db-table">
          <thead>
            <tr>
              <th>{t.colQuestion}</th>
              <th>{t.colArea}</th>
              <th>{t.colStatus}</th>
              <th>{t.colPr}</th>
              <th>{t.colRec}</th>
              <th>{t.colEffort}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((file) => {
              const fm = file.frontmatter || {};
              const status = String(fm.status || t.decisionStatusOpen);
              const isDone = isDecidedStatus(status);
              return (
                <tr key={file.path}>
                  <td>
                    <button
                      type="button"
                      className="db-name-link"
                      onClick={() => onOpenNote(file.path)}
                    >
                      {file.name}
                    </button>
                  </td>
                  <td>
                    {fm.area ? (
                      <span className="tag-chip">{String(fm.area)}</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <AppTooltip label={t.toggleStatusTitle}>
                      <button
                        type="button"
                        className={`status-pill ${isDone ? "done" : "open"}`}
                        onClick={() => onToggleStatus(file.path, status)}
                      >
                        {isDone ? (
                          <CheckCircle size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                        ) : (
                          <Clock size={ICON_SIZE.sm} weight={ICON_WEIGHT.nav} />
                        )}
                        <span>{isDone ? t.decisionStatusDone : t.decisionStatusOpen}</span>
                      </button>
                    </AppTooltip>
                  </td>
                  <td>
                    {fm.pr ? (
                      <span className="tag-chip mono">{String(fm.pr)}</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td style={{ color: "var(--ink-muted)", maxWidth: 260 }}>
                    {fm.recommendation ? String(fm.recommendation) : "—"}
                  </td>
                  <td style={{ color: "var(--ink-muted)", whiteSpace: "nowrap" }}>
                    {fm.effort ? String(fm.effort) : "—"}
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} style={{ color: "var(--ink-faint)", padding: "28px 10px" }}>
                  {t.decisionsEmpty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
