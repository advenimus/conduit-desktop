import { useId } from "react";
import { IconSlot, Menu, cx } from "../ui";
import type { ApprovalMode } from "../../lib/chatEvents";
import { ALLOW_FULL_AUTO_PLACE, APPROVAL_MODES, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";

const ROW = "mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 py-1 text-left focus:bg-(--c-menu-hover-bg)";

/**
 * The menu of the approval mode pill: each mode with its label, a one-line hint and a tick on the current one.
 * While Full auto is locked its row says so, and opens the setting instead of picking the mode.
 */
export default function ChatModeMenu({ mode, fullAutoAllowed, onPick, onUnlock }: {
  mode: ApprovalMode;
  fullAutoAllowed: boolean;
  onPick: (mode: ApprovalMode) => void;
  onUnlock: () => void;
}) {
  const id = useId();
  return (
    <Menu aria-label="Approval mode" data-cv-chat-mode-menu="" className="w-72">
      {APPROVAL_MODES.map((m) => {
        const locked = m === "full_auto" && !fullAutoAllowed;
        const choice = locked
          ? { role: "menuitem", "aria-label": `${MODE_LABELS[m]}, locked`, "data-cv-chat-mode-locked": "", onClick: onUnlock }
          : { role: "menuitemradio", "aria-checked": m === mode, "aria-labelledby": `${id}-${m}-label`, "data-cv-chat-mode-option": m, onClick: () => onPick(m) };
        return (
          <button key={m} type="button" tabIndex={-1} aria-describedby={`${id}-${m}-hint`} onMouseEnter={(e) => e.currentTarget.focus()} className={ROW} {...choice}>
            <span className="min-w-0 flex-1">
              <span id={`${id}-${m}-label`} className={cx("block truncate text-body", locked ? "text-ink-muted" : m === "full_auto" ? "text-warning" : "text-ink")}>
                {MODE_LABELS[m]}
              </span>
              <span id={`${id}-${m}-hint`} className="block text-meta text-ink-muted">
                {locked ? `Locked. ${ALLOW_FULL_AUTO_PLACE}` : MODE_HINTS[m]}
              </span>
            </span>
            <span className="flex w-4 shrink-0 justify-center text-ink">
              {locked ? <IconSlot icon="lock" className="text-ink-muted" /> : m === mode && <IconSlot icon="check" />}
            </span>
          </button>
        );
      })}
    </Menu>
  );
}
