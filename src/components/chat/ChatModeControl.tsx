import { useRef, useState } from "react";
import { IconSlot, InlineNote, Popover, Tag, cx } from "../ui";
import { AlertTriangleIcon, type IconProps } from "../../lib/icons";
import { composerControl } from "./composerControl";
import type { ApprovalMode } from "../../lib/chatEvents";
import { FULL_AUTO_NOTE, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";
import ChatModeMenu from "./ChatModeMenu";

const ENDED = "This chat has ended, so its approval mode no longer changes.";

/** The mode most chats run in shows as plain words; the others as a Tag, so they are not missed. */
const PLAIN_MODE: ApprovalMode = "ask_for_changes";

/** The chat's approval mode, a quiet button in the message box that opens a menu. Full auto shows in the warning colour. */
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
        className={composerControl({ on: shown, tone: fullAuto ? "text-warning" : undefined })}
      >
        {mode === PLAIN_MODE ? <span>{MODE_LABELS[mode]}</span> : <Tag tone={fullAuto ? "warning" : "neutral"}>{MODE_LABELS[mode]}</Tag>}
        <IconSlot icon="chevronDown" size={12} className="shrink-0 text-ink-muted" />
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

function WarningIcon(props: IconProps) {
  return <AlertTriangleIcon {...props} className={cx(props.className, "text-warning")} />;
}

/** The line over the message box while a new chat is set to Full auto. */
export function FullAutoNote() {
  return (
    <InlineNote data-cv-chat-full-auto-note="" icon={WarningIcon} className="mb-1">
      {FULL_AUTO_NOTE}
    </InlineNote>
  );
}
