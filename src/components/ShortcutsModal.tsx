import { X } from "lucide-react";
import { useLocale } from "../i18n";

interface ShortcutsModalProps {
  onClose: () => void;
}

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  const { t } = useLocale();
  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        className="shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.shortcutsTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head">
          <h2>{t.shortcutsTitle}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t.close}
          >
            <X size={15} />
          </button>
        </div>
        <div className="shortcuts-list">
          {t.shortcutsList.map((s) => (
            <div className="shortcuts-row" key={s.label}>
              <span>{s.label}</span>
              <span className="shortcuts-keys">
                {s.keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
