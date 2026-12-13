import { useRef, useState } from "react";
import { IconSlot, Popover, cx } from "../ui";
import type { ApprovalMode } from "../../lib/chatEvents";
import { FULL_AUTO_NOTE, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";
import ChatModeMenu from "./ChatModeMenu";

const ENDED = "This chat has ended, so its approval mode no longer changes.";

/** The chat's approval mode, a pill in the message box that opens a menu. Full auto shows in the warning colour, so it is not missed. */
export default function ChatModeControl({ mode, disabled, onChoose }: {
  mode: ApprovalMode | null;
  disabled: boolean;
  onChoose: (mode: ApprovalMode) => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (mode === null) return null;
  const fullAuto = mode === "full_auto";
  const shown = open && !disabled;
  return (
    <span data-cv-chat-mode={mode} className="shrink-0" title={disabled ? ENDED : `Approval mode for this chat. ${MODE_HINTS[mode]}`}>
      <button
        ref={anchor}
        type="button"
        aria-label={`Approval mode: ${MODE_LABELS[mode]}`}
        aria-haspopup="menu"
        aria-expanded={shown}
        disabled={disabled}
        data-cv-chat-mode-button=""
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown") return;
          e.preventDefault();
          setOpen(true);
        }}
        className={cx(
          "flex h-6 items-center gap-1.5 rounded-full border px-2 text-label disabled:opacity-60",
          fullAuto
            ? "border-warning-border bg-warning-bg font-medium text-warning"
            : cx("border-card-border text-ink-secondary hover:bg-hover hover:text-ink", shown && "bg-hover text-ink"),
        )}
      >
        <IconSlot icon="shieldCheck" size={12} className="shrink-0" />
        <span>{MODE_LABELS[mode]}</span>
        <IconSlot icon="chevronDown" size={12} className="shrink-0 opacity-70" />
      </button>
      <Popover anchorRef={anchor} open={shown} onClose={() => setOpen(false)} padding={false}>
        <ChatModeMenu
          mode={mode}
          onPick={(picked) => {
            setOpen(false);
            if (picked !== mode) onChoose(picked);
          }}
        />
      </Popover>
    </span>
  );
}

/** The line under the header while a new chat is set to Full auto. */
export function FullAutoNote() {
  return (
    <div data-cv-chat-full-auto-note="" className="flex shrink-0 items-center gap-1.5 border-b border-warning-border bg-warning-bg px-4 py-1 text-meta text-warning">
      {FULL_AUTO_NOTE}
    </div>
  );
}
