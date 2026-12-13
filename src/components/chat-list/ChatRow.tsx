import { useRef, useState } from "react";
import { IconButton, IconSlot, ListRow, Menu, MenuItem, MenuSeparator, Popover, Spinner } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import { whenLabel, type ChatListEntry } from "../../lib/chatGroups";
import { Highlighted } from "./Highlighted";

const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;

export interface ChatRowActions {
  open: (entry: ChatListEntry) => void;
  pin: (entry: ChatListEntry, pinned: boolean) => void;
  archive: (entry: ChatListEntry, archived: boolean) => void;
  rename: (entry: ChatListEntry) => void;
  remove: (entry: ChatListEntry) => void;
  endTerminal: (entry: ChatListEntry) => void;
}

function Leading({ entry }: { entry: ChatListEntry }) {
  return (
    <span data-cv-chat-kind={entry.kind} className="flex size-4 shrink-0 items-center justify-center text-ink-muted">
      {entry.kind === "terminal" ? <IconSlot icon="terminal" size={16} /> : <EngineLogo type={ENGINE_TYPES[entry.provider]} size={13} />}
    </span>
  );
}

function Activity({ entry, now }: { entry: ChatListEntry; now: number }) {
  if (entry.activity === "running") return <Spinner size={12} label="Running" className="text-ink-muted" />;
  if (entry.activity === "needs_you") {
    return <span className="inline-flex items-center gap-1 font-semibold text-warning"><IconSlot icon="hand" size={12} />Needs you</span>;
  }
  if (entry.activity === "paused") return <span className="inline-flex items-center gap-1"><IconSlot icon="pauseCircle" size={12} />Paused</span>;
  return <span className="tabular-nums">{whenLabel(entry.updatedAt, now)}</span>;
}

function MoreMenu({ entry, actions }: { entry: ChatListEntry; actions: ChatRowActions }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={anchor} size="sm" icon="ellipsis" label="More" onClick={() => setOpen(true)} />
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-end" padding={false}>
        <Menu aria-label={`${entry.title} actions`} onClose={() => setOpen(false)}>
          <MenuItem icon={entry.pinned ? "pinFilled" : "pin"} onSelect={() => actions.pin(entry, !entry.pinned)}>{entry.pinned ? "Unpin" : "Pin"}</MenuItem>
          <MenuItem icon={entry.archived ? "archiveRestore" : "archive"} onSelect={() => actions.archive(entry, !entry.archived)}>{entry.archived ? "Unarchive" : "Archive"}</MenuItem>
          <MenuItem icon="pencil" onSelect={() => actions.rename(entry)}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={() => actions.remove(entry)}>Delete</MenuItem>
        </Menu>
      </Popover>
    </>
  );
}

function Trailing({ entry, actions }: { entry: ChatListEntry; actions: ChatRowActions }) {
  if (entry.kind === "terminal") {
    return <IconButton size="sm" icon="close" label="End terminal chat" onClick={() => actions.endTerminal(entry)} />;
  }
  return (
    <>
      <IconButton
        size="sm"
        icon={entry.pinned ? "pinFilled" : "pin"}
        label={entry.pinned ? "Unpin" : "Pin"}
        onClick={() => actions.pin(entry, !entry.pinned)}
      />
      <IconButton
        size="sm"
        icon={entry.archived ? "archiveRestore" : "archive"}
        label={entry.archived ? "Unarchive" : "Archive"}
        onClick={() => actions.archive(entry, !entry.archived)}
      />
      <MoreMenu entry={entry} actions={actions} />
    </>
  );
}

/** One chat in the list: open it with a click; pin, archive, rename or delete it from the buttons shown on hover. */
export default function ChatRow({ entry, open, now, actions, query = null }: { entry: ChatListEntry; open: boolean; now: number; actions: ChatRowActions; query?: string | null }) {
  return (
    <div data-cv-chat-entry={entry.id} data-cv-chat-activity={entry.activity} data-cv-chat-open={open ? "" : undefined}>
      <ListRow
        selected={open}
        leading={<Leading entry={entry} />}
        meta={<Activity entry={entry} now={now} />}
        description={entry.snippet && query ? <Highlighted text={entry.snippet} query={query} /> : entry.scheduleName ? <span data-cv-chat-schedule-name="">{`From ${entry.scheduleName}`}</span> : undefined}
        trailing={<Trailing entry={entry} actions={actions} />}
        trailingOverlay
        onClick={() => actions.open(entry)}
        data-cv-chat-row={entry.id}
        title={entry.title}
      >
        {entry.scheduled && (
          <span data-cv-chat-scheduled="" title={entry.scheduleName ? `Scheduled run of ${entry.scheduleName}` : "Scheduled run"} className="mr-1 inline-flex align-[-2px] text-ink-faint">
            <IconSlot icon="clock" size={12} />
          </span>
        )}
        {entry.ranLate && (
          <span data-cv-chat-ran-late="" title="This run started late, once, for the run time it missed." className="mr-1 text-meta text-ink-faint">
            Ran late
          </span>
        )}
        <span data-cv-chat-title="">{entry.title}</span>
      </ListRow>
    </div>
  );
}
