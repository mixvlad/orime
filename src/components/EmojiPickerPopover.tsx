import { useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { useLocale } from "../i18n";
import { ICON_SIZE, ICON_WEIGHT, IconButton } from "./ui";

const EMOJI_PRESETS = [
  "⏰", "✅", "📋", "📝", "📌", "🎯", "🔥", "⚡",
  "♟️", "🚀", "💡", "🧠", "🛠️", "⚙️", "💻", "📱",
  "🎙️", "🎬", "🎧", "🎵", "📸", "🎨", "✍️", "📚",
  "🏠", "👤", "👥", "💬", "❤️", "🌱", "🌍", "✈️",
  "💰", "📈", "📊", "🗂️", "📁", "📦", "🔒", "🔑",
  "⚖️", "🧪", "🔍", "🧩", "🎮", "🏆", "⭐", "✨",
  "💊", "🩺", "🏃", "☕", "🍷", "🍽️", "📅", "🗓️",
];

interface EmojiPickerPopoverProps {
  anchorRect: { top: number; left: number; bottom: number };
  currentIcon?: string;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

export function EmojiPickerPopover({
  anchorRect,
  currentIcon,
  onSelect,
  onClose,
}: EmojiPickerPopoverProps) {
  const { t } = useLocale();
  const [custom, setCustom] = useState("");
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const top = Math.min(anchorRect.bottom + 6, window.innerHeight - 310);
  const left = Math.min(anchorRect.left, window.innerWidth - 300);

  return (
    <div
      ref={boxRef}
      className="emoji-popover"
      style={{ top: Math.max(12, top), left: Math.max(12, left) }}
    >
      <div className="emoji-popover-head">
        <input
          autoFocus
          className="emoji-custom-input"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && custom.trim()) {
              onSelect(custom.trim());
              onClose();
            }
          }}
          placeholder={t.emojiPlaceholder}
        />
        {currentIcon && (
          <IconButton
            size="sm"
            className="emoji-clear-btn"
            tooltip={t.removeIcon}
            onClick={() => {
              onSelect("");
              onClose();
            }}
          >
            <X size={ICON_SIZE.sm} weight={ICON_WEIGHT.ui} />
          </IconButton>
        )}
      </div>

      <div className="emoji-grid">
        {EMOJI_PRESETS.map((em) => (
          <button
            key={em}
            type="button"
            className={`emoji-cell ${currentIcon === em ? "active" : ""}`}
            onClick={() => {
              onSelect(em);
              onClose();
            }}
          >
            {em}
          </button>
        ))}
      </div>
    </div>
  );
}
