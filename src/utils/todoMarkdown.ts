/**
 * Markdown normalization & serialization helpers around BlockNote so that
 * `checkListItem` (and list) blocks containing images or other non-list children
 * round-trip 100% losslessly through Markdown on disk.
 *
 * BlockNote's built-in Markdown pipeline has four quirks for task lists + media:
 *  1. `ExternalHTMLExporter` only nests `<ul>`/`<ol>` children inside `<li>`;
 *     non-list children (like `<img>` / `<figure>`) are appended OUTSIDE `<ul>`
 *     with 0 indentation, losing their nesting on save!
 *  2. BlockNote's Markdown parser (`Pr`) requires `indent + marker + space + 4`
 *     (>= 6 spaces at depth 0) for non-list child lines under `* [ ] `, whereas
 *     standard GFM Markdown uses 2 spaces.
 *  3. `Pr` matches `(\[[ xX]\] )?` with a mandatory trailing space, so an empty
 *     task item (`* [ ]` or `- [ ]`) loses its checkbox if trailing whitespace is trimmed.
 *  4. Inline images directly on a task line (`- [ ] ![alt](url)`) fail
 *     `getListItemContent` when no text precedes the image because `<img>` parses
 *     as a non-textblock `image` node.
 */

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_LINE_RE = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(?:\[([ xX])\](?:([ \t]+)(.*)|([ \t]*))|(.*))$/;
const TASK_LINE_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;
const INLINE_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;
const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)$/;

const LIST_BLOCK_TYPES = new Set([
  "checkListItem",
  "bulletListItem",
  "numberedListItem",
  "toggleListItem",
]);

function leadingSpaces(line: string): number {
  const m = line.match(/^[ \t]*/);
  if (!m) return 0;
  return m[0].replace(/\t/g, "  ").length;
}

interface ListFrame {
  rawIndent: number;
  isTask: boolean;
  p: number; // BlockNote Pr's content indent threshold for this level
  m: number; // BlockNote Pr's nested-list indent threshold for this level
  totalNonListIndent: number; // Cumulative indent required by nested Pr calls
}

function effectiveIndentAfterStack(rawIndent: number, stack: ListFrame[]): number {
  let cur = rawIndent;
  for (const frame of stack) {
    if (cur >= frame.p) cur -= frame.p;
    else cur = Math.max(0, cur - frame.m);
  }
  return cur;
}

/**
 * Strip same-origin `http(s)://host:port` prefix from `/attachments/...` URLs
 * so saved Markdown always keeps clean, portable relative `/attachments/...` links.
 */
function normalizeAttachmentUrls(md: string): string {
  if (typeof window === "undefined" || !window.location?.origin) return md;
  const origin = window.location.origin;
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return md.replace(new RegExp(`${escaped}(/attachments/)`, "g"), "$1");
}

function hasNestedNonListUnderList(block: any): boolean {
  const children: any[] = Array.isArray(block?.children) ? block.children : [];
  if (children.length === 0) return false;
  if (LIST_BLOCK_TYPES.has(block.type)) {
    for (const child of children) {
      if (!LIST_BLOCK_TYPES.has(child.type)) return true;
      if (hasNestedNonListUnderList(child)) return true;
    }
    return false;
  }
  return children.some(hasNestedNonListUnderList);
}

function indentBlockMarkdown(md: string, pad = "  "): string {
  return md
    .split("\n")
    .map((line) => (line.trim() === "" ? "" : pad + line))
    .join("\n");
}

/**
 * Serialize BlockNote blocks to Markdown while preserving non-list children
 * (such as images, files, videos, or sub-paragraphs) nested inside list/todo items.
 */
export async function serializeBlocksToMarkdown(
  editor: any,
  blocks: any[]
): Promise<string> {
  if (!blocks || blocks.length === 0) return "";

  const chunks: Array<{ md: string; isTightList: boolean }> = [];
  let normalBatch: any[] = [];

  const flushNormal = async () => {
    if (normalBatch.length === 0) return;
    const raw = (await editor.blocksToMarkdownLossy(normalBatch)).trimEnd();
    if (raw) {
      const allList = normalBatch.every((b) => LIST_BLOCK_TYPES.has(b.type));
      chunks.push({ md: raw, isTightList: allList });
    }
    normalBatch = [];
  };

  for (const block of blocks) {
    if (!hasNestedNonListUnderList(block)) {
      normalBatch.push(block);
      continue;
    }

    await flushNormal();

    const headBlock = { ...block, children: [] };
    let headMd = (await editor.blocksToMarkdownLossy([headBlock])).trimEnd();

    // Ensure empty checkListItem still has its `* [ ]` / `* [x]` prefix
    const headTaskMatch = headMd.match(TASK_LINE_RE);
    const isEmptyTaskHead = Boolean(headTaskMatch && !(headTaskMatch[5] ?? "").trim());

    const children: any[] = Array.isArray(block.children) ? block.children : [];
    const childOutputs: Array<{ md: string; isList: boolean }> = [];
    for (const child of children) {
      const childMd = (await serializeBlocksToMarkdown(editor, [child])).trim();
      if (childMd) {
        childOutputs.push({ md: childMd, isList: LIST_BLOCK_TYPES.has(child.type) });
      }
    }

    let combined = headMd;
    let startIdx = 0;
    let endsWithNonListChild = false;

    // Collapse empty task + standalone first image onto a single clean GFM line:
    // `* [ ] ![alt](/attachments/foo.png)`
    if (
      isEmptyTaskHead &&
      headTaskMatch &&
      childOutputs.length > 0 &&
      !childOutputs[0].isList &&
      STANDALONE_IMAGE_RE.test(childOutputs[0].md)
    ) {
      const [, rawIndent, marker, space, mark] = headTaskMatch;
      combined = `${rawIndent}${marker}${space}[${mark}] ${childOutputs[0].md}`;
      startIdx = 1;
    }

    for (let i = startIdx; i < childOutputs.length; i++) {
      const ch = childOutputs[i];
      const indented = indentBlockMarkdown(ch.md, "  ");
      if (ch.isList) {
        combined += `\n${indented}`;
        endsWithNonListChild = false;
      } else {
        combined += `\n\n${indented}`;
        endsWithNonListChild = true;
      }
    }

    chunks.push({
      md: combined,
      isTightList: LIST_BLOCK_TYPES.has(block.type) && !endsWithNonListChild,
    });
  }

  await flushNormal();

  let out = "";
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) {
      const prev = chunks[i - 1];
      const curr = chunks[i];
      out += prev.isTightList && curr.isTightList ? "\n" : "\n\n";
    }
    out += chunks[i].md;
  }

  return normalizeAttachmentUrls(out) + (out ? "\n" : "");
}

/**
 * Prepare Markdown loaded from disk for BlockNote's `tryParseMarkdownToBlocks`:
 * - Extract inline `![alt](url)` on task list lines into indented child blocks
 *   (so `- [ ] ![img](...)` and `- [ ] Text ![img](...)` both become `checkListItem`
 *   with child `image` block(s)).
 * - Ensure empty task items keep a trailing space after `[ ]` / `[x]`.
 * - Pad non-list indented child lines under task items to the exact cumulative
 *   indentation BlockNote's `Pr` requires so nested images/blocks stay inside
 *   their parent `checkListItem` at any nesting depth.
 */
export function preprocessMarkdownForBlockNote(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  const listStack: ListFrame[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const padIfUnderTask = (line: string, indent: number): string => {
    const active = listStack[listStack.length - 1];
    const hasTaskAncestor = listStack.some((f) => f.isTask);
    if (active && hasTaskAncestor && indent > active.rawIndent && indent < active.totalNonListIndent) {
      return " ".repeat(active.totalNonListIndent) + line.trimStart();
    }
    return line;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const seq = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = seq[0];
        fenceLen = seq.length;
      } else if (seq[0] === fenceChar && seq.length >= fenceLen && line.trim() === seq) {
        inFence = false;
      }
      out.push(padIfUnderTask(line, leadingSpaces(line)));
      continue;
    }

    if (inFence) {
      out.push(padIfUnderTask(line, leadingSpaces(line)));
      continue;
    }

    if (line.trim() === "") {
      out.push(line);
      continue;
    }

    const indent = leadingSpaces(line);
    while (listStack.length > 0 && indent <= listStack[listStack.length - 1].rawIndent) {
      listStack.pop();
    }

    const listMatch = line.match(LIST_LINE_RE);
    if (listMatch) {
      const [, rawIndent, marker, space, taskMark, , taskRest, , nonTaskRest] = listMatch;
      const isTask = taskMark !== undefined && (marker === "-" || marker === "*" || marker === "+");
      const normIndent = rawIndent.replace(/\t/g, "  ");
      const effIndent = effectiveIndentAfterStack(normIndent.length, listStack);
      const p = effIndent + marker.length + space.length + (isTask ? 4 : 0);
      const m = effIndent + 1;
      const prevTotal = listStack.length > 0 ? listStack[listStack.length - 1].totalNonListIndent : 0;
      const totalNonListIndent = prevTotal + p;

      if (isTask) {
        const rest = (taskRest ?? "").trim();
        const extractedImages: string[] = [];
        const textWithoutImages = rest
          .replace(INLINE_IMAGE_RE, (full) => {
            extractedImages.push(full);
            return "";
          })
          .replace(/[ \t]{2,}/g, " ")
          .trim();

        // Always keep a single space after `[ ]` / `[x]` so BlockNote's `Pr` parses empty tasks too
        out.push(`${normIndent}${marker}${space}[${taskMark}] ${textWithoutImages}`);

        if (extractedImages.length > 0) {
          const pad = " ".repeat(totalNonListIndent);
          for (const imgMd of extractedImages) {
            out.push("");
            out.push(`${pad}${imgMd}`);
          }
        }
      } else {
        out.push(`${normIndent}${marker}${space}${nonTaskRest ?? ""}`);
      }

      listStack.push({
        rawIndent: normIndent.length,
        isTask,
        p,
        m,
        totalNonListIndent,
      });
      continue;
    }

    out.push(padIfUnderTask(line, indent));
  }

  return out.join("\n");
}
