import { IconSlot, Menu, MenuItem } from "@conduit/design-system";
import type { ApprovalMode } from "../../lib/chatEvents";
import { ALLOW_FULL_AUTO_PLACE, APPROVAL_MODES, MODE_HINTS, MODE_LABELS } from "../../lib/approvalModes";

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
  return (
    <Menu aria-label="Approval mode" data-cv-chat-mode-menu="" className="w-72">
      {APPROVAL_MODES.map((m) =>
        m === "full_auto" && !fullAutoAllowed ? (
          <MenuItem
            key={m}
            aria-label={`${MODE_LABELS[m]}, locked`}
            data-cv-chat-mode-locked=""
            // Its own color, so lighting the item does not make the reason darker than the quiet name.
            description={<span className="text-ink-muted">Locked. {ALLOW_FULL_AUTO_PLACE}</span>}
            end={<IconSlot icon="lock" />}
            onSelect={onUnlock}
          >
            <span className="text-ink-muted">{MODE_LABELS[m]}</span>
          </MenuItem>
        ) : (
          <MenuItem key={m} role="menuitemradio" checked={m === mode} data-cv-chat-mode-option={m} description={MODE_HINTS[m]} onSelect={() => onPick(m)}>
            {m === "full_auto" ? <span className="text-warning">{MODE_LABELS[m]}</span> : MODE_LABELS[m]}
          </MenuItem>
        ),
      )}
    </Menu>
  );
}
