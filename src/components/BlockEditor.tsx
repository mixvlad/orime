import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { filterSuggestionItems } from "@blocknote/core/extensions";
import {
  FilePanelExtension,
  FormattingToolbarExtension,
  SideMenuExtension,
  SuggestionMenu,
} from "@blocknote/core/extensions";
import { en, ru } from "@blocknote/core/locales";
import {
  BlockColorsItem,
  DragHandleMenu,
  getDefaultReactSlashMenuItems,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtension,
  useExtensionState,
  usePortalElement,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import {
  CheckSquare,
  Code,
  Copy,
  DotsSixVertical,
  ListBullets,
  ListNumbers,
  Plus,
  Quotes,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextT,
} from "@phosphor-icons/react";
import { uploadAttachment } from "../api";
import { useLocale } from "../i18n";
import { AppTooltip, ICON_SIZE, ICON_WEIGHT } from "./ui";
import {
  preprocessMarkdownForBlockNote,
  serializeBlocksToMarkdown,
} from "../utils/todoMarkdown";

interface BlockEditorProps {
  docKey: string;
  currentPath: string;
  initialMarkdown: string;
  colorScheme: "light" | "dark";
  scrollToHeading?: string | null;
  scrollNonce?: number;
  onMarkdownChange: (md: string) => void;
  onNavigateNote: (relPath: string) => void;
}

type TurnIntoTarget =
  | { type: "checkListItem"; labelKey: "checkListItem"; badge?: string }
  | { type: "paragraph"; labelKey: "paragraph"; badge?: string }
  | { type: "heading"; level: 1 | 2 | 3; labelKey: "h1" | "h2" | "h3"; badge?: string }
  | { type: "bulletListItem"; labelKey: "bulletListItem"; badge?: string }
  | { type: "numberedListItem"; labelKey: "numberedListItem"; badge?: string }
  | { type: "quote"; labelKey: "quote"; badge?: string }
  | { type: "codeBlock"; labelKey: "codeBlock"; badge?: string };

const TURN_INTO_TARGETS: TurnIntoTarget[] = [
  { type: "checkListItem", labelKey: "checkListItem", badge: "⌘⇧4" },
  { type: "paragraph", labelKey: "paragraph" },
  { type: "heading", level: 1, labelKey: "h1" },
  { type: "heading", level: 2, labelKey: "h2" },
  { type: "heading", level: 3, labelKey: "h3" },
  { type: "bulletListItem", labelKey: "bulletListItem" },
  { type: "numberedListItem", labelKey: "numberedListItem" },
  { type: "quote", labelKey: "quote" },
  { type: "codeBlock", labelKey: "codeBlock" },
];

const MEDIA_BLOCK_TYPES = new Set(["image", "video", "audio", "file"]);
const LIST_BLOCK_TYPES = new Set([
  "checkListItem",
  "bulletListItem",
  "numberedListItem",
]);

function isMediaBlock(block: any): boolean {
  return Boolean(block && MEDIA_BLOCK_TYPES.has(block.type));
}

function hasInlineText(block: any): boolean {
  if (!block || !Array.isArray(block.content)) return false;
  return block.content.some((item: any) => {
    if (typeof item === "string") return item.trim().length > 0;
    if (item && typeof item.text === "string") return item.text.trim().length > 0;
    if (item && item.type === "link" && Array.isArray(item.content)) {
      return item.content.some(
        (sub: any) => typeof sub?.text === "string" && sub.text.trim().length > 0
      );
    }
    return Boolean(item && item.type && item.type !== "text");
  });
}

function makeClientBlockId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mediaTypeForFile(file: File): "image" | "video" | "audio" | "file" {
  const mime = (file.type || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"].includes(ext)) {
    return "image";
  }
  if (["mp4", "webm", "mov", "mkv"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "m4a", "flac"].includes(ext)) return "audio";
  return "file";
}

async function dataUrlToFile(dataUrl: string, fallbackName = "pasted-image.png"): Promise<File | null> {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const ext = (blob.type.split("/")[1] || "png").split("+")[0];
    const name = fallbackName.includes(".") ? fallbackName : `${fallbackName}.${ext}`;
    return new File([blob], name, { type: blob.type || "image/png" });
  } catch {
    return null;
  }
}

function extractPlainTextFromHtml(html: string): string {
  if (!html) return "";
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("img, video, audio, script, style").forEach((el) => el.remove());
    return (doc.body.textContent || "").replace(/\u00a0/g, " ").trim();
  } catch {
    return "";
  }
}

/**
 * Append uploaded file/image block(s) as children of a `checkListItem`
 * so the checkbox and any text in the todo item stay intact.
 */
function attachFilesToCheckListItem(editor: any, targetBlockId: string, files: File[]) {
  const freshTarget = editor.getBlock(targetBlockId);
  if (!freshTarget || freshTarget.type !== "checkListItem") return;

  const jobs: Array<{ id: string; file: File; blockType: "image" | "video" | "audio" | "file" }> = [];
  const placeholders = files.map((file) => {
    const id = makeClientBlockId();
    const blockType = mediaTypeForFile(file);
    jobs.push({ id, file, blockType });
    return {
      id,
      type: blockType,
      props: { name: file.name || "image.png" },
      children: [],
    };
  });

  editor.updateBlock(freshTarget, {
    children: [...(freshTarget.children || []), ...placeholders],
  });

  for (const job of jobs) {
    uploadAttachment(job.file)
      .then((url) => {
        const stillThere = editor.getBlock(job.id);
        if (!stillThere) return;
        editor.updateBlock(stillThere, {
          props: { url, name: job.file.name || "image.png" },
        });
      })
      .catch(() => {
        // Keep placeholder if upload fails so user notices
      });
  }
}

/**
 * Convert one or more blocks into a target block type safely:
 * - Turning an image/media block into a To-do (or bullet/numbered list) wraps the
 *   media block inside the new list item instead of destroying it, and focuses the
 *   text line next to the checkbox so text can be typed alongside it.
 * - Turning an empty To-do that wraps a media block back to a paragraph unwraps the media.
 * - Never destroys media blocks when converting to non-list text types.
 */
function turnBlocksInto(
  editor: any,
  blocks: any[],
  target: { type: TurnIntoTarget["type"]; level?: 1 | 2 | 3 }
) {
  let focusBlockId: string | null = null;

  for (const rawBlock of blocks) {
    const b = editor.getBlock(rawBlock.id) || rawBlock;
    if (!b) continue;

    if (isMediaBlock(b)) {
      if (LIST_BLOCK_TYPES.has(target.type)) {
        const newId = makeClientBlockId();
        const mediaClone = {
          type: b.type,
          props: { ...b.props },
          children: [],
        };
        const existingChildren = Array.isArray(b.children) ? b.children : [];
        editor.replaceBlocks([b], [
          {
            id: newId,
            type: target.type,
            ...(target.type === "checkListItem" ? { props: { checked: false } } : {}),
            content: [],
            children: [mediaClone, ...existingChildren],
          },
        ]);
        if (!focusBlockId) focusBlockId = newId;
      }
      // For non-list text targets (paragraph/heading/quote/codeBlock), leave media blocks intact
      continue;
    }

    // Unwrap an empty checklist item whose children start with a media block when toggling to paragraph
    if (
      target.type === "paragraph" &&
      b.type === "checkListItem" &&
      !hasInlineText(b) &&
      Array.isArray(b.children) &&
      b.children.length > 0 &&
      b.children.every((child: any) => isMediaBlock(child))
    ) {
      editor.replaceBlocks([b], b.children);
      continue;
    }

    if (target.type === "heading") {
      editor.updateBlock(b, {
        type: "heading",
        props: { level: target.level ?? 1 },
      });
    } else {
      editor.updateBlock(b, {
        type: target.type,
      });
    }
  }

  if (focusBlockId) {
    requestAnimationFrame(() => {
      try {
        const created = editor.getBlock(focusBlockId);
        if (created) {
          editor.setTextCursorPosition(created, "start");
          editor.focus();
        }
      } catch {
        // ignore focus timing errors
      }
    });
  }
}

function findNextSibling(blocks: any[], targetId: string): any | null {
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].id === targetId) {
      return i + 1 < blocks.length ? blocks[i + 1] : null;
    }
    if (Array.isArray(blocks[i].children) && blocks[i].children.length > 0) {
      const found = findNextSibling(blocks[i].children, targetId);
      if (found) return found;
    }
  }
  return null;
}

function stripTrailingHardBreak(editor: any) {
  try {
    const view = editor.prosemirrorView;
    if (!view) return;
    const { state } = view;
    const sel = state.selection;
    if (sel.empty && sel.$from.nodeBefore?.type?.name === "hardBreak") {
      const tr = state.tr.delete(sel.from - sel.$from.nodeBefore.nodeSize, sel.from);
      view.dispatch(tr);
    }
  } catch {
    // ignore
  }
}

/**
 * When pressing Forward Delete (fn+Backspace / Delete) at the end of a `checkListItem`
 * (including after a Shift+Enter line break inside it) right above an image/media block,
 * pull that media block up INTO the `checkListItem` instead of deleting the media.
 */
function handleForwardDeleteIntoTodo(editor: any): boolean {
  const view = editor.prosemirrorView;
  if (!view) return false;
  const sel = view.state.selection;
  if (!sel || !sel.empty) return false;

  // Only intercept at the very end of the current textblock's inline content
  if (sel.$from.parentOffset !== sel.$from.parent.content.size) return false;

  let pos: any = null;
  try {
    pos = editor.getTextCursorPosition();
  } catch {
    return false;
  }
  if (!pos?.block) return false;

  const current = pos.block;
  const next = pos.nextBlock;
  const hasTrailingBreak = sel.$from.nodeBefore?.type?.name === "hardBreak";

  // Case 1: Cursor at the end of a checkListItem, with a media block directly after it
  if (current.type === "checkListItem") {
    if (isMediaBlock(next)) {
      if (hasTrailingBreak) stripTrailingHardBreak(editor);
      const freshCurrent = editor.getBlock(current.id);
      const freshNext = editor.getBlock(next.id);
      if (!freshCurrent || !freshNext) return false;

      const moved = {
        type: freshNext.type,
        props: { ...(freshNext.props || {}) },
        children: Array.isArray(freshNext.children) ? freshNext.children : [],
      };
      editor.removeBlocks([freshNext]);
      editor.updateBlock(freshCurrent, {
        children: [...(freshCurrent.children || []), moved],
      });
      try {
        editor.setTextCursorPosition(freshCurrent, "end");
      } catch {
        // ignore
      }
      return true;
    }

    // If the checkListItem already has a child media block right beneath the text,
    // never let Forward Delete from the text line silently destroy that child image.
    if (Array.isArray(current.children) && isMediaBlock(current.children[0])) {
      if (hasTrailingBreak) stripTrailingHardBreak(editor);
      return true;
    }
  }

  // Case 2: Cursor at the end of the last child of a checkListItem, with a media block right after the checkListItem
  if (pos.parentBlock?.type === "checkListItem" && !next) {
    const parentNext = findNextSibling(editor.document, pos.parentBlock.id);
    if (isMediaBlock(parentNext)) {
      const freshParent = editor.getBlock(pos.parentBlock.id);
      const freshNext = editor.getBlock(parentNext.id);
      const freshCurrent = editor.getBlock(current.id);
      if (!freshParent || !freshNext) return false;

      const moved = {
        type: freshNext.type,
        props: { ...(freshNext.props || {}) },
        children: Array.isArray(freshNext.children) ? freshNext.children : [],
      };
      editor.removeBlocks([freshNext]);
      if (
        freshCurrent &&
        freshCurrent.type === "paragraph" &&
        !hasInlineText(freshCurrent) &&
        (!freshCurrent.children || freshCurrent.children.length === 0)
      ) {
        editor.replaceBlocks([freshCurrent], [moved]);
      } else {
        const latestParent = editor.getBlock(pos.parentBlock.id);
        if (latestParent) {
          editor.updateBlock(latestParent, {
            children: [...(latestParent.children || []), moved],
          });
        }
      }
      return true;
    }
  }

  // Case 3: Empty paragraph right above a media block -> remove the empty paragraph
  // instead of letting ProseMirror delete the media block below it.
  if (
    current.type === "paragraph" &&
    !hasInlineText(current) &&
    (!current.children || current.children.length === 0) &&
    isMediaBlock(next)
  ) {
    const prev = pos.prevBlock;
    editor.removeBlocks([current]);
    if (prev) {
      try {
        editor.setTextCursorPosition(prev, "end");
      } catch {
        // ignore
      }
    }
    return true;
  }

  return false;
}

function getActiveBlocks(editor: any): any[] {
  try {
    const selected = editor.getSelection()?.blocks;
    if (selected && selected.length > 0) return selected;
  } catch {
    // ignore
  }
  // Check ProseMirror NodeSelection (e.g. clicked image/media block)
  try {
    const selNode = editor.domElement?.querySelector(".ProseMirror-selectednode") as HTMLElement | null;
    const blockOuter = selNode?.closest(".bn-block-outer[data-id]") as HTMLElement | null;
    const blockId = blockOuter?.getAttribute("data-id");
    if (blockId) {
      const blk = editor.getBlock(blockId);
      if (blk) return [blk];
    }
  } catch {
    // ignore
  }
  try {
    const pos = editor.getTextCursorPosition();
    if (pos?.block) return [pos.block];
  } catch {
    // ignore
  }
  return [];
}

function iconForTarget(t: TurnIntoTarget) {
  switch (t.type) {
    case "checkListItem":
      return <CheckSquare size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "paragraph":
      return <TextT size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "heading":
      if (t.level === 1) return <TextHOne size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
      if (t.level === 2) return <TextHTwo size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
      return <TextHThree size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "bulletListItem":
      return <ListBullets size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "numberedListItem":
      return <ListNumbers size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "quote":
      return <Quotes size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
    case "codeBlock":
      return <Code size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />;
  }
}

function CustomDragHandleMenu() {
  const { t } = useLocale();
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block) return null;

  const getTargetBlocks = () => {
    const selected = editor.getSelection()?.blocks;
    if (selected && selected.some((b) => b.id === block.id)) {
      return selected;
    }
    return [block];
  };

  const turnInto = (target: TurnIntoTarget) => {
    const blocks = getTargetBlocks();
    turnBlocksInto(editor, blocks, target);
  };

  const duplicateBlock = () => {
    const blocks = getTargetBlocks();
    const last = blocks[blocks.length - 1];
    const clones = blocks.map((b) => ({
      type: b.type,
      props: b.props,
      content: b.content,
      children: b.children,
    }));
    editor.insertBlocks(clones as any, last, "after");
  };

  return (
    <DragHandleMenu>
      <div className="turn-into-label">{t.turnInto}</div>
      {TURN_INTO_TARGETS.map((target) => {
        const key = target.type === "heading" ? `h${target.level}` : target.type;
        return (
          <Components.Generic.Menu.Item
            key={key}
            className="bn-menu-item"
            onClick={() => turnInto(target)}
          >
            <span className="turn-into-item-row">
              {iconForTarget(target)}
              <span>{t.turnIntoTargets[target.labelKey]}</span>
              {target.badge && <span className="turn-into-badge">{target.badge}</span>}
            </span>
          </Components.Generic.Menu.Item>
        );
      })}
      <div className="turn-into-divider" />
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        onClick={duplicateBlock}
      >
        <span className="turn-into-item-row">
          <Copy size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
          <span>{t.duplicate}</span>
        </span>
      </Components.Generic.Menu.Item>
      <BlockColorsItem>{t.color}</BlockColorsItem>
      <RemoveBlockItem>{t.deleteBlock}</RemoveBlockItem>
    </DragHandleMenu>
  );
}

function OrimeAddBlockButton() {
  const { t } = useLocale();
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor();
  const suggestionMenu = useExtension(SuggestionMenu);
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block) return null;

  const onClick = () => {
    const content = (block as any).content;
    if (content !== undefined && Array.isArray(content) && content.length === 0) {
      editor.setTextCursorPosition(block);
      suggestionMenu.openSuggestionMenu("/");
    } else {
      const inserted = editor.insertBlocks(
        [{ type: "paragraph" }],
        block,
        "after"
      )[0];
      editor.setTextCursorPosition(inserted);
      suggestionMenu.openSuggestionMenu("/");
    }
  };

  return (
    <AppTooltip label={t.addBlockTooltip} position="top">
      <Components.SideMenu.Button
        className="bn-button"
        label={t.addBlockTooltip}
        onClick={onClick}
        icon={
          <Plus
            size={ICON_SIZE.md}
            weight={ICON_WEIGHT.ui}
            data-test="dragHandleAdd"
          />
        }
      />
    </AppTooltip>
  );
}

function OrimeDragHandleButton() {
  const { t } = useLocale();
  const Components = useComponentsContext()!;
  const portalElement = usePortalElement();
  const sideMenu = useExtension(SideMenuExtension);
  const block = useExtensionState(SideMenuExtension, {
    selector: (state) => state?.block,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  if (!block) return null;

  return (
    <Components.Generic.Menu.Root
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (open) sideMenu.freezeMenu();
        else sideMenu.unfreezeMenu();
      }}
      position="left"
      portalElement={portalElement}
    >
      <Components.Generic.Menu.Trigger>
        <AppTooltip
          label={t.dragHandleTooltip}
          position="top"
          disabled={menuOpen || isDragging}
        >
          <Components.SideMenu.Button
            label={t.dragHandleTooltip}
            draggable
            onDragStart={(e) => {
              setIsDragging(true);
              sideMenu.blockDragStart(e, block);
            }}
            onDragEnd={() => {
              setIsDragging(false);
              sideMenu.blockDragEnd();
            }}
            className="bn-button"
            icon={
              <DotsSixVertical
                size={ICON_SIZE.md}
                weight={ICON_WEIGHT.ui}
                data-test="dragHandle"
              />
            }
          />
        </AppTooltip>
      </Components.Generic.Menu.Trigger>
      <CustomDragHandleMenu />
    </Components.Generic.Menu.Root>
  );
}

function AlignedSideMenu(props: any) {
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const hoveredBlock = useExtensionState(SideMenuExtension, {
    selector: (s) => (s ? s.block : undefined),
  });
  const headingLevel = (hoveredBlock?.props as { level?: number } | undefined)?.level;

  // Measure the hovered block's actual first-line center relative to .bn-block-outer top
  // (independent of Floating UI's async positioning) and compensate BlockNote's hardcoded crossAxis offsets.
  useLayoutEffect(() => {
    const wrap = menuWrapRef.current;
    if (!wrap || !hoveredBlock?.id) return;

    const outer = document.querySelector(
      `.bn-block-outer[data-id="${CSS.escape(hoveredBlock.id)}"]`
    ) as HTMLElement | null;
    if (!outer) return;

    const content = outer.querySelector(".bn-block-content") as HTMLElement | null;
    const inline = (content?.querySelector(".bn-inline-content") || content) as HTMLElement | null;
    if (!inline) return;

    const outerRect = outer.getBoundingClientRect();
    const inlineRect = inline.getBoundingClientRect();
    if (inlineRect.height <= 0) return;

    const cs = window.getComputedStyle(inline);
    const parsedLh = parseFloat(cs.lineHeight);
    const fontSize = parseFloat(cs.fontSize) || 15;
    const firstLineH = Number.isFinite(parsedLh) ? parsedLh : fontSize * 1.4;
    const menuHalfH = 12; // .bn-side-menu is 24px tall
    const desiredTopFromOuter =
      inlineRect.top - outerRect.top + Math.min(inlineRect.height, firstLineH) / 2 - menuHalfH;

    let bnOffset = 0;
    if (hoveredBlock.type === "heading") {
      if (headingLevel === 1) bnOffset = 39;
      else if (headingLevel === 2) bnOffset = 27;
      else if (headingLevel === 3) bnOffset = 18.5;
    } else if (hoveredBlock.type === "file") {
      bnOffset = 4;
    } else if (hoveredBlock.type === "audio" || hoveredBlock.type === "table") {
      bnOffset = 15;
    }

    const delta = Math.round((desiredTopFromOuter - bnOffset) * 2) / 2;
    wrap.style.transform = `translateY(${delta}px)`;
  }, [hoveredBlock?.id, hoveredBlock?.type, headingLevel]);

  return (
    <div ref={menuWrapRef} className="bn-side-menu-align">
      <SideMenu {...props}>
        <OrimeAddBlockButton />
        <OrimeDragHandleButton />
      </SideMenu>
    </div>
  );
}

function resolveRelativeNotePath(currentPath: string, rawHref: string): string | null {
  const cleanHref = rawHref.split("#")[0].trim();
  if (!cleanHref) return null;
  // External URLs on other origins are not internal notes
  if (/^(mailto:|tel:|#)/i.test(cleanHref)) return null;
  let relPart = cleanHref;
  if (/^https?:\/\//i.test(cleanHref)) {
    try {
      const u = new URL(cleanHref);
      if (u.origin !== window.location.origin) return null;
      relPart = u.pathname;
    } catch {
      return null;
    }
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(relPart);
  } catch {
    decoded = relPart;
  }
  if (!decoded.toLowerCase().endsWith(".md")) return null;

  const isAbsolute = decoded.startsWith("/");
  const baseParts = isAbsolute
    ? []
    : currentPath.split("/").slice(0, -1).filter(Boolean);
  const segs = decoded.replace(/^\/+/, "").split("/");
  const stack = [...baseParts];
  for (const s of segs) {
    if (!s || s === ".") continue;
    if (s === "..") stack.pop();
    else stack.push(s);
  }
  return stack.length > 0 ? stack.join("/") : null;
}

/**
 * Collect inline content & media blocks from a parsed paste tree when pasting
 * a single text+image snippet (or pure media blocks) into a `checkListItem`.
 * Returns null if the paste is a multi-item structure that should use default paste.
 */
function extractSnippetForCheckListItem(
  blocks: any[]
): { inline: any[]; media: any[] } | null {
  if (!blocks || blocks.length === 0) return null;

  const media: any[] = [];
  const textBlocks: any[] = [];
  let checkListCount = 0;

  const collectMedia = (list: any[]) => {
    for (const blk of list) {
      if (isMediaBlock(blk)) {
        media.push({
          type: blk.type,
          props: { ...(blk.props || {}) },
          children: [],
        });
      }
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        collectMedia(blk.children);
      }
    }
  };

  for (const b of blocks) {
    if (isMediaBlock(b)) {
      media.push({
        type: b.type,
        props: { ...(b.props || {}) },
        children: [],
      });
      if (Array.isArray(b.children) && b.children.length > 0) {
        collectMedia(b.children);
      }
    } else if (Array.isArray(b.content)) {
      if (b.type === "checkListItem") checkListCount++;
      if (hasInlineText(b)) {
        textBlocks.push(b);
      }
      if (Array.isArray(b.children) && b.children.length > 0) {
        // Only intercept if children are media-only; multi-nested lists use default paste
        if (!b.children.every((c: any) => isMediaBlock(c))) {
          return null;
        }
        collectMedia(b.children);
      }
    } else {
      // Tables, dividers, etc. -> let default paste handle them
      return null;
    }
  }

  // Only intercept when there is at least one image/media block involved
  if (media.length === 0) return null;
  // Don't collapse multiple pasted checklist items or many paragraphs into one todo
  if (checkListCount > 1 || textBlocks.length > 1) return null;

  const inline = textBlocks.length === 1 ? textBlocks[0].content : [];
  return { inline, media };
}

export function BlockEditor({
  docKey,
  currentPath,
  initialMarkdown,
  colorScheme,
  scrollToHeading,
  scrollNonce,
  onMarkdownChange,
  onNavigateNote,
}: BlockEditorProps) {
  const { locale } = useLocale();
  const isHydratingRef = useRef(true);
  const saveTimerRef = useRef<number | null>(null);
  const initialMarkdownRef = useRef(initialMarkdown);
  const onMarkdownChangeRef = useRef(onMarkdownChange);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const scrollHeadingRef = useRef<string | null>(scrollToHeading ?? null);
  initialMarkdownRef.current = initialMarkdown;
  onMarkdownChangeRef.current = onMarkdownChange;
  scrollHeadingRef.current = scrollToHeading ?? null;

  const tryScrollToHeading = (targetHeading: string | null | undefined) => {
    if (!targetHeading || !wrapperRef.current) return false;
    const norm = (s: string) =>
      s.trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ");
    const needle = norm(targetHeading);
    const nodes = wrapperRef.current.querySelectorAll(
      '[data-content-type="heading"]'
    );
    for (const node of Array.from(nodes)) {
      const el = node as HTMLElement;
      const text = norm(el.textContent || "");
      if (text === needle || text.includes(needle)) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        el.classList.remove("bn-heading-flash");
        void el.offsetWidth;
        el.classList.add("bn-heading-flash");
        window.setTimeout(() => el.classList.remove("bn-heading-flash"), 1400);
        return true;
      }
    }
    return false;
  };

  const editor = useCreateBlockNote({
    dictionary: locale === "ru" ? ru : en,
    uploadFile: uploadAttachment,
    pasteHandler: ({ event, editor: bnEditor, defaultPasteHandler }) => {
      let currentBlock: any = null;
      try {
        currentBlock = bnEditor.getTextCursorPosition().block;
      } catch {
        currentBlock = null;
      }

      if (!currentBlock || currentBlock.type !== "checkListItem") {
        return defaultPasteHandler();
      }

      const cd = event.clipboardData;
      if (!cd) return defaultPasteHandler();

      // 1. Pasting image/file(s) from clipboard (screenshots, Copy Image, Finder)
      const fileItems = Array.from(cd.items || []).filter((it) => it.kind === "file");
      const files = fileItems
        .map((it) => it.getAsFile())
        .filter((f): f is File => Boolean(f));

      const htmlData = cd.getData("text/html") || "";
      const bnHtmlData = cd.getData("blocknote/html") || "";
      const plainData = cd.getData("text/plain") || "";
      const htmlPlainText = extractPlainTextFromHtml(htmlData);

      // Pure image/file clipboard (no real text accompanying it in HTML)
      if (files.length > 0 && !htmlPlainText && !bnHtmlData) {
        attachFilesToCheckListItem(bnEditor, currentBlock.id, files);
        return true;
      }

      // 2. Pasting HTML / BlockNote HTML / Markdown that contains image(s) (with or without text)
      const hasHtmlImage = /<img\b|data-content-type="image"/i.test(bnHtmlData || htmlData);
      const hasMdImage = /!\[[^\]]*\]\([^)\s]+\)/.test(plainData);

      if (hasHtmlImage || hasMdImage) {
        try {
          const parsedBlocks = bnHtmlData
            ? bnEditor.tryParseHTMLToBlocks(bnHtmlData)
            : hasHtmlImage
              ? bnEditor.tryParseHTMLToBlocks(htmlData)
              : bnEditor.tryParseMarkdownToBlocks(
                  preprocessMarkdownForBlockNote(plainData)
                );

          const snippet = extractSnippetForCheckListItem(parsedBlocks);
          if (snippet) {
            if (snippet.inline.length > 0) {
              bnEditor.insertInlineContent(snippet.inline);
            }

            const freshTarget = bnEditor.getBlock(currentBlock.id);
            if (freshTarget && freshTarget.type === "checkListItem") {
              const mediaWithIds = snippet.media.map((m) => ({
                ...m,
                id: makeClientBlockId(),
              }));

              // Upload any data:image/... URLs so we don't store base64 in markdown
              const dataUrlJobs: Array<{ id: string; url: string; name: string }> = [];
              for (const m of mediaWithIds) {
                const rawUrl = String(m.props?.url || "");
                if (rawUrl.startsWith("data:image/")) {
                  dataUrlJobs.push({
                    id: m.id,
                    url: rawUrl,
                    name: String(m.props?.name || "pasted-image.png"),
                  });
                }
              }

              bnEditor.updateBlock(freshTarget, {
                children: [...(freshTarget.children || []), ...mediaWithIds],
              });

              for (const job of dataUrlJobs) {
                dataUrlToFile(job.url, job.name).then(async (file) => {
                  if (!file) return;
                  try {
                    const uploadedUrl = await uploadAttachment(file);
                    const stillThere = bnEditor.getBlock(job.id);
                    if (stillThere) {
                      bnEditor.updateBlock(stillThere, {
                        props: { url: uploadedUrl, name: file.name },
                      });
                    }
                  } catch {
                    // keep data URL fallback if upload fails
                  }
                });
              }
            }
            return true;
          }
        } catch {
          // Fall back to default paste handler on unexpected markup
        }
      }

      return defaultPasteHandler();
    },
  });

  // Load markdown into blocks ONLY when docKey changes (switching notes or reloading from disk)
  useEffect(() => {
    let cancelled = false;
    isHydratingRef.current = true;
    (async () => {
      try {
        const prepared = preprocessMarkdownForBlockNote(initialMarkdownRef.current);
        const blocks = await editor.tryParseMarkdownToBlocks(prepared);
        if (!cancelled) {
          editor.replaceBlocks(editor.document, blocks);
          requestAnimationFrame(() => {
            if (!cancelled) {
              isHydratingRef.current = false;
              if (scrollHeadingRef.current) {
                requestAnimationFrame(() => {
                  tryScrollToHeading(scrollHeadingRef.current);
                });
              }
            }
          });
        }
      } catch {
        if (!cancelled) isHydratingRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [docKey, editor]);

  // Scroll to heading when navigating to a section on the already-open note
  useEffect(() => {
    if (!scrollToHeading || isHydratingRef.current) return;
    requestAnimationFrame(() => {
      tryScrollToHeading(scrollToHeading);
    });
  }, [scrollToHeading, scrollNonce]);

  // Keyboard shortcuts:
  // 1) Cmd+Shift+4 (or Cmd+Alt+4 / Cmd+Shift+9): toggles current block(s) <-> To-do list (works on images too)
  // 2) fn+Backspace (Delete) at the end of a To-do right above an image: pulls the image into the To-do instead of deleting it
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore when user is typing in title, properties, or search modal outside the editor
      const targetEl = e.target;
      const isOutsideEditorInput =
        targetEl instanceof HTMLElement &&
        wrapperRef.current &&
        !wrapperRef.current.contains(targetEl) &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.isContentEditable);

      if (isOutsideEditorInput) return;

      // fn+Backspace (Forward Delete) pulling an image up into a To-do item
      if (
        e.key === "Delete" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        targetEl instanceof Node &&
        wrapperRef.current?.contains(targetEl)
      ) {
        if (handleForwardDeleteIntoTodo(editor)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      const isTodoShortcut =
        (e.metaKey || e.ctrlKey) &&
        (((e.shiftKey || e.altKey) && e.code === "Digit4") ||
          (e.shiftKey && !e.altKey && e.code === "Digit9"));

      if (!isTodoShortcut) return;

      const blocks = getActiveBlocks(editor);
      if (blocks.length === 0) return;

      e.preventDefault();
      e.stopPropagation();

      const allTodo = blocks.every((b) => b.type === "checkListItem");
      turnBlocksInto(editor, blocks, {
        type: allTodo ? "paragraph" : "checkListItem",
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor]);

  const handleChange = () => {
    if (isHydratingRef.current) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(async () => {
      const md = await serializeBlocksToMarkdown(editor, editor.document);
      onMarkdownChangeRef.current(md);
    }, 350);
  };

  // Drag & drop image/file(s) onto a checkListItem attaches them inside the todo
  const handleWrapperDropCapture = (e: React.DragEvent) => {
    const dt = e.dataTransfer;
    if (!dt || !dt.items) return;
    const files = Array.from(dt.items)
      .filter((it) => it.kind === "file")
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (files.length === 0) return;

    const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const blockOuter = hit?.closest(".bn-block-outer[data-id]") as HTMLElement | null;
    const blockId = blockOuter?.getAttribute("data-id");
    if (!blockId) return;

    const targetBlock = editor.getBlock(blockId);
    if (!targetBlock || targetBlock.type !== "checkListItem") return;

    e.preventDefault();
    e.stopPropagation();
    attachFilesToCheckListItem(editor, targetBlock.id, files);
  };

  // Single-click opens internal .md page links (like Notion) and /attachments/ files; Cmd+Click opens external links
  const handleWrapperClickCapture = (e: React.MouseEvent) => {
    const anchor = (e.target as HTMLElement | null)?.closest("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute("href") || "";

    const internalPath = resolveRelativeNotePath(currentPath, rawHref);
    if (internalPath) {
      e.preventDefault();
      e.stopPropagation();
      onNavigateNote(internalPath);
      return;
    }

    if (rawHref.startsWith("/attachments/")) {
      e.preventDefault();
      e.stopPropagation();
      window.open(rawHref, "_blank", "noopener,noreferrer");
      return;
    }

    if ((e.metaKey || e.ctrlKey) && anchor.href) {
      e.preventDefault();
      e.stopPropagation();
      window.open(anchor.href, "_blank", "noopener,noreferrer");
    }
  };

  // Custom Slash Menu items: inserting /image (or /file /video /audio) while inside a checkListItem
  // attaches the media block as a child of the todo instead of destroying the checkbox.
  const getSlashMenuItems = async (query: string) => {
    const defaultItems = getDefaultReactSlashMenuItems(editor);
    const mediaTitles = new Map<string, "image" | "video" | "audio" | "file">([
      [editor.dictionary.slash_menu.image.title, "image"],
      [editor.dictionary.slash_menu.video.title, "video"],
      [editor.dictionary.slash_menu.audio.title, "audio"],
      [editor.dictionary.slash_menu.file.title, "file"],
    ]);

    const wrapped = defaultItems.map((item) => {
      const mediaType = mediaTitles.get(item.title);
      if (!mediaType) return item;
      const originalClick = item.onItemClick;
      return {
        ...item,
        onItemClick: () => {
          let cur: any = null;
          try {
            cur = editor.getTextCursorPosition().block;
          } catch {
            cur = null;
          }
          if (cur && cur.type === "checkListItem") {
            const newId = makeClientBlockId();
            editor.updateBlock(cur, {
              children: [
                ...(cur.children || []),
                { id: newId, type: mediaType, children: [] } as any,
              ],
            });
            editor.getExtension(FilePanelExtension)?.showMenu(newId);
            editor.getExtension(FormattingToolbarExtension)?.store.setState(false);
            return;
          }
          originalClick();
        },
      };
    });

    return filterSuggestionItems(wrapped, query);
  };

  return (
    <div
      ref={wrapperRef}
      className="bn-wrapper"
      onClickCapture={handleWrapperClickCapture}
      onDropCapture={handleWrapperDropCapture}
    >
      <BlockNoteView
        editor={editor}
        theme={colorScheme}
        sideMenu={false}
        slashMenu={false}
        onChange={handleChange}
      >
        <SideMenuController
          sideMenu={(props) => <AlignedSideMenu {...props} />}
        />
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={getSlashMenuItems}
        />
      </BlockNoteView>
    </div>
  );
}
