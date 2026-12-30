import { memo, useRef, useState } from "react";
import { IconButton, IconSlot, ListRow, Menu, MenuItem, MenuSeparator, Popover, RevealText, Spinner, StatusText } from "@conduit/design-system";
import EngineLogo from "../ai/EngineLogo";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import { whenLabel, type ChatListEntry } from "../../lib/chatGroups";
import { Highlighted } from "./Highlighted";
import { sameRow } from "./sameRow";

interface Point {
  x: number;
  y: number;
}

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
    <span data-cv-chat-kind={entry.kind} className="flex w-chip shrink-0 items-center justify-center text-ink-muted">
      {entry.kind === "terminal" ? <IconSlot icon="terminal" size={16} /> : <EngineLogo type={PROVIDER_ENGINES[entry.provider]} size={13} />}
    </span>
  );
}

/** The row's one state on the right: a live spinner, Needs you, Paused, or else when it last changed. */
function Activity({ entry, today }: { entry: ChatListEntry; today: number }) {
  if (entry.activity === "running" && !entry.quiet) return <Spinner label="Running" className="text-ink-muted" />;
  if (entry.activity === "needs_you") return <StatusText tone="warning" icon="hand">Needs you</StatusText>;
  if (entry.activity === "paused") return <StatusText icon="pauseCircle">Paused</StatusText>;
  return <span className="tabular-nums">{whenLabel(entry.updatedAt, today)}</span>;
}

/** The row's actions as a menu: the "..." button and a right-click on the row open the same one. */
function RowMenu({ entry, actions, onClose }: { entry: ChatListEntry; actions: ChatRowActions; onClose: () => void }) {
  if (entry.kind === "terminal") {
    return (
      <Menu aria-label={`${entry.title} actions`} onClose={onClose}>
        <MenuItem icon="close" onSelect={() => actions.endTerminal(entry)}>End terminal chat</MenuItem>
      </Menu>
    );
  }
  return (
    <Menu aria-label={`${entry.title} actions`} onClose={onClose}>
      <MenuItem icon={entry.pinned ? "pinFilled" : "pin"} onSelect={() => actions.pin(entry, !entry.pinned)}>{entry.pinned ? "Unpin" : "Pin"}</MenuItem>
      <MenuItem icon={entry.archived ? "archiveRestore" : "archive"} onSelect={() => actions.archive(entry, !entry.archived)}>{entry.archived ? "Unarchive" : "Archive"}</MenuItem>
      <MenuItem icon="pencil" onSelect={() => actions.rename(entry)}>Rename</MenuItem>
      <MenuSeparator />
      <MenuItem icon="trash" danger onSelect={() => actions.remove(entry)}>Delete</MenuItem>
    </Menu>
  );
}

function MoreMenu({ entry, actions }: { entry: ChatListEntry; actions: ChatRowActions }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={anchor} size="sm" icon="ellipsis" label="More" onClick={() => setOpen(true)} />
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-end" padding={false}>
        <RowMenu entry={entry} actions={actions} onClose={() => setOpen(false)} />
      </Popover>
    </>
  );
}

/** The menu a right-click opens, placed at the pointer by a 1px anchor there. */
function ContextMenu({ entry, actions, at, onClose }: { entry: ChatListEntry; actions: ChatRowActions; at: Point; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={anchor} aria-hidden style={{ position: "fixed", left: at.x, top: at.y, width: 1, height: 1, pointerEvents: "none" }} />
      <Popover anchorRef={anchor} open onClose={onClose} placement="bottom-start" padding={false} data-cv-chat-context-menu="">
        <RowMenu entry={entry} actions={actions} onClose={onClose} />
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

/** That a chat is a run of a scheduled chat. */
function ScheduledMark({ scheduleName }: { scheduleName?: string }) {
  return (
    <span data-cv-chat-scheduled="" title={scheduleName ? `Scheduled run of ${scheduleName}` : "Scheduled run"} className="inline-flex shrink-0 items-center text-ink-muted">
      <IconSlot icon="clock" size={12} />
    </span>
  );
}

function RanLate() {
  return (
    <span data-cv-chat-ran-late="" title="Started late, for a run time it missed" className="shrink-0 text-meta font-normal text-ink-muted">
      Ran late
    </span>
  );
}

/** A run's second line: which scheduled chat it comes from. Its marks stand here, so names line up with every other row's. */
function ScheduleLine({ entry, scheduleName }: { entry: ChatListEntry; scheduleName: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      {entry.scheduled && <ScheduledMark scheduleName={scheduleName} />}
      <span data-cv-chat-schedule-name="" className="min-w-0 truncate">{`From ${scheduleName}`}</span>
      {entry.ranLate && (
        <>
          <span aria-hidden="true">·</span>
          <RanLate />
        </>
      )}
    </span>
  );
}

function Name({ entry, marked }: { entry: ChatListEntry; marked: boolean }) {
  const title = <RevealText data-cv-chat-title="" text={entry.title} reveal={entry.autoTitled === true} />;
  if (!marked || (!entry.scheduled && !entry.ranLate)) return title;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 truncate">{title}</span>
      {entry.scheduled && <ScheduledMark scheduleName={entry.scheduleName} />}
      {entry.ranLate && <RanLate />}
    </span>
  );
}

/** One chat in the list: open it with a click; pin, archive, rename or delete it from the buttons shown on hover or a right-click. */
function ChatRow({ entry, open, today, actions, query = null }: { entry: ChatListEntry; open: boolean; today: number; actions: ChatRowActions; query?: string | null }) {
  const [menuAt, setMenuAt] = useState<Point | null>(null);
  const found = entry.snippet && query ? <Highlighted text={entry.snippet} query={query} /> : null;
  const from = !found && entry.scheduleName ? <ScheduleLine entry={entry} scheduleName={entry.scheduleName} /> : null;
  const second = found ? <span className="block truncate">{found}</span> : from;
  return (
    <div
      data-cv-chat-entry={entry.id}
      data-cv-chat-activity={entry.activity}
      data-cv-chat-open={open ? "" : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      <ListRow
        selected={open}
        leading={<Leading entry={entry} />}
        meta={<Activity entry={entry} today={today} />}
        detail={second ?? undefined}
        trailing={<Trailing entry={entry} actions={actions} />}
        trailingOverlay
        onClick={() => actions.open(entry)}
        data-cv-chat-row={entry.id}
        title={entry.title}
      >
        <Name entry={entry} marked={!from} />
      </ListRow>
      {menuAt && <ContextMenu entry={entry} actions={actions} at={menuAt} onClose={() => setMenuAt(null)} />}
    </div>
  );
}

export default memo(ChatRow, sameRow);
