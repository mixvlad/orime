import type { ReactNode } from "react";

interface InlineMarkdownTextProps {
  text: string;
  sourcePath: string;
  onNavigateNote: (relPath: string) => void;
}

function resolveInternalMdPath(sourcePath: string, rawHref: string): string | null {
  const clean = rawHref.split("#")[0].trim();
  if (!clean || /^(https?:|mailto:|tel:|#)/i.test(clean)) return null;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  if (!decoded.toLowerCase().endsWith(".md")) return null;
  const isAbs = decoded.startsWith("/");
  const baseParts = isAbs ? [] : sourcePath.split("/").slice(0, -1).filter(Boolean);
  const stack = [...baseParts];
  for (const seg of decoded.replace(/^\/+/, "").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return stack.length > 0 ? stack.join("/") : null;
}

function shortenUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
    const full = host + path;
    return full.length > 36 ? full.slice(0, 35) + "…" : full;
  } catch {
    return url.length > 36 ? url.slice(0, 35) + "…" : url;
  }
}

const TOKEN_RE =
  /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|`([^`]+)`|(https?:\/\/[^\s)<>]+)/g;

export function InlineMarkdownText({
  text,
  sourcePath,
  onNavigateNote,
}: InlineMarkdownTextProps) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const [, linkLabel, linkHref, boldText, strikeText, codeText, bareUrl] = match;
    const k = `tok-${keyIdx++}`;

    if (linkLabel !== undefined && linkHref !== undefined) {
      const internal = resolveInternalMdPath(sourcePath, linkHref);
      if (internal) {
        nodes.push(
          <a
            key={k}
            href={`/note/${internal.replace(/\.md$/i, "")}`}
            className="task-inline-link internal"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onNavigateNote(internal);
            }}
          >
            {linkLabel}
          </a>
        );
      } else {
        nodes.push(
          <a
            key={k}
            href={linkHref}
            target="_blank"
            rel="noopener noreferrer"
            className="task-inline-link"
            title={linkHref}
            onClick={(e) => e.stopPropagation()}
          >
            {linkLabel}
          </a>
        );
      }
    } else if (boldText !== undefined) {
      nodes.push(<strong key={k}>{boldText}</strong>);
    } else if (strikeText !== undefined) {
      nodes.push(
        <del key={k} className="task-inline-strike">
          {strikeText}
        </del>
      );
    } else if (codeText !== undefined) {
      nodes.push(
        <code key={k} className="task-inline-code">
          {codeText}
        </code>
      );
    } else if (bareUrl !== undefined) {
      // Trim trailing punctuation from bare URLs
      const cleaned = bareUrl.replace(/[.,;:!?]+$/, "");
      const trail = bareUrl.slice(cleaned.length);
      nodes.push(
        <a
          key={k}
          href={cleaned}
          target="_blank"
          rel="noopener noreferrer"
          className="task-inline-link"
          title={cleaned}
          onClick={(e) => e.stopPropagation()}
        >
          {shortenUrl(cleaned)}
        </a>
      );
      if (trail) nodes.push(trail);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <>{nodes}</>;
}
