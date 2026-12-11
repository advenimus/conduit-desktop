import { Select, cx } from "../ui";
import type { ApprovalMode } from "../../lib/chatEvents";
import { APPROVAL_MODES, FULL_AUTO_NOTE, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";

const ENDED = "This chat has ended, so its approval mode no longer changes.";

/** The chat's approval mode, a pill in the message box. Full auto shows in the warning colour, so it is not missed. */
export default function ChatModeControl({ mode, disabled, onChoose }: {
  mode: ApprovalMode | null;
  disabled: boolean;
  onChoose: (mode: ApprovalMode) => void;
}) {
  if (mode === null) return null;
  const fullAuto = mode === "full_auto";
  return (
    <span data-cv-chat-mode={mode} className="shrink-0" title={disabled ? ENDED : `Approval mode for this chat. ${MODE_HINTS[mode]}`}>
      <Select
        aria-label="Approval mode"
        wrapperClassName="w-auto"
        className={cx(
          "h-6 rounded-full border-card-border! bg-transparent! pl-2.5 text-label text-ink-secondary! hover:bg-hover!",
          fullAuto && "border-warning-border! bg-warning-bg! font-medium text-warning!",
        )}
        value={mode}
        disabled={disabled}
        onChange={(e) => onChoose(e.target.value as ApprovalMode)}
      >
        {APPROVAL_MODES.map((m) => (
          <option key={m} value={m} title={MODE_HINTS[m]}>
            {MODE_LABELS[m]}
          </option>
        ))}
      </Select>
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
