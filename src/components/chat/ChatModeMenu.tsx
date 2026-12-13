import { useId } from "react";
import { IconSlot, Menu, cx } from "../ui";
import type { ApprovalMode } from "../../lib/chatEvents";
import { APPROVAL_MODES, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";

/** The menu of the approval mode pill: each mode with its label, a one-line hint and a tick on the current one. */
export default function ChatModeMenu({ mode, onPick }: { mode: ApprovalMode; onPick: (mode: ApprovalMode) => void }) {
  const id = useId();
  return (
    <Menu aria-label="Approval mode" data-cv-chat-mode-menu="" className="w-72">
      {APPROVAL_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="menuitemradio"
          aria-checked={m === mode}
          aria-labelledby={`${id}-${m}-label`}
          aria-describedby={`${id}-${m}-hint`}
          tabIndex={-1}
          data-cv-chat-mode-option={m}
          onClick={() => onPick(m)}
          onMouseEnter={(e) => e.currentTarget.focus()}
          className={cx(
            "mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 py-1 text-left",
            "focus:bg-(--c-menu-selection-bg) focus:outline focus:outline-1 focus:-outline-offset-1 focus:outline-(--c-menu-selection-border)",
          )}
        >
          <span className="min-w-0 flex-1">
            <span id={`${id}-${m}-label`} className={cx("block truncate text-body", m === "full_auto" ? "text-warning" : "text-ink")}>
              {MODE_LABELS[m]}
            </span>
            <span id={`${id}-${m}-hint`} className="block text-meta text-ink-muted">
              {MODE_HINTS[m]}
            </span>
          </span>
          <span className="flex w-4 shrink-0 justify-center text-accent">{m === mode && <IconSlot icon="check" size={12} />}</span>
        </button>
      ))}
    </Menu>
  );
}
