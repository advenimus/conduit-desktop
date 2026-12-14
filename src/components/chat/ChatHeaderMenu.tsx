import { useRef, useState } from "react";
import { IconButton, Menu, MenuItem, MenuSeparator, Popover } from "../ui";
import type { ChatListEntry } from "../../lib/chatGroups";
import type { ChatProvider } from "../../lib/chatEvents";
import { deleteChatDialog, pinChat, setChatArchived } from "../chat-list/chatActions";
import { PROVIDER_NAMES } from "./ModelMenu";

const BUSY_HINT = "Wait for the reply to finish";
const NOT_STARTED_HINT = "Send a message first";

interface ChatHeaderMenuProps {
  /** The chat as the list holds it; null while the chat has not started. */
  entry: ChatListEntry | null;
  other: ChatProvider;
  busy: boolean;
  onRename: () => void;
  onContinueIn: (provider: ChatProvider) => void;
}

/** The "..." in the chat's header: the list's actions for this chat, plus Continue in the other provider. Off until the chat has a message. */
export default function ChatHeaderMenu({ entry, other, busy, onRename, onContinueIn }: ChatHeaderMenuProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={anchor}
        data-cv-chat-more=""
        icon="ellipsis"
        label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={entry === null}
        disabledReason={NOT_STARTED_HINT}
        onClick={() => setOpen(true)}
      />
      {entry && (
        <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-end" padding={false}>
          <Menu aria-label="Chat actions" onClose={() => setOpen(false)}>
            <MenuItem icon="pencil" onSelect={onRename}>Rename</MenuItem>
            <MenuItem icon="arrowsExchange" disabled={busy} title={busy ? BUSY_HINT : undefined} onSelect={() => onContinueIn(other)}>
              {`Continue in ${PROVIDER_NAMES[other]}`}
            </MenuItem>
            <MenuItem icon={entry.pinned ? "pinFilled" : "pin"} onSelect={() => pinChat(entry, !entry.pinned)}>{entry.pinned ? "Unpin" : "Pin"}</MenuItem>
            <MenuItem icon={entry.archived ? "archiveRestore" : "archive"} onSelect={() => setChatArchived(entry, !entry.archived)}>
              {entry.archived ? "Unarchive" : "Archive"}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" danger onSelect={() => deleteChatDialog(entry)}>Delete</MenuItem>
          </Menu>
        </Popover>
      )}
    </>
  );
}
