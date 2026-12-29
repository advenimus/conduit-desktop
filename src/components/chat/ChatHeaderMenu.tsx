import { useRef, useState } from "react";
import { IconButton, Menu, MenuItem, MenuSeparator, Popover } from "@conduit/design-system";
import type { ChatListEntry } from "../../lib/chatGroups";
import { deleteChatDialog, pinChat, setChatArchived } from "../chat-list/chatActions";

const NOT_STARTED_HINT = "Send a message first";

interface ChatHeaderMenuProps {
  /** The chat as the list holds it; null while the chat has not started. */
  entry: ChatListEntry | null;
  onRename: () => void;
}

/** The "..." in the chat's header: the list's actions for this chat. Off until the chat has a message. */
export default function ChatHeaderMenu({ entry, onRename }: ChatHeaderMenuProps) {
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
