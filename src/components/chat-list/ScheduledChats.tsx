import { useRef, useState } from "react";
import { Button, EmptyState, IconButton, ListRow, Menu, MenuItem, MenuSeparator, Popover, cx } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";
import { invoke } from "../../lib/electron";
import { nextRunLabel, timingLabel, waitingLabel } from "../../lib/scheduleLabels";
import { useScheduledChatsStore, type ScheduledChat, type ScheduledChatForm } from "../../stores/scheduledChatsStore";
import ScheduledChatDialog from "./ScheduledChatDialog";

const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface ScheduledChatsProps {
  items: readonly ScheduledChat[];
  now: number;
  /** Opens a run's chat in the Chat tab. */
  openRun: (chatId: string) => void;
}

function openPricing(): void {
  invoke("auth_open_pricing").catch((err) => {
    console.error("[scheduled] could not open the pricing page:", err);
    toast.error("Could not open the pricing page");
  });
}

/** Shown while a due run waits on the plan: scheduled chats run on Pro and Team. */
function PlanLine() {
  return (
    <div data-cv-scheduled-plan="" className="flex items-center gap-2 px-2 pb-1">
      <p className="min-w-0 flex-1 text-meta text-warning">Scheduled chats run on Pro and Team. They are kept and run again when you upgrade.</p>
      <Button size="sm" onClick={openPricing}>
        Upgrade
      </Button>
    </div>
  );
}

const stateOf = (chat: ScheduledChat, now: number) => (chat.waiting ? waitingLabel(chat.waiting) : nextRunLabel(chat.nextRunAt, now));

function RowMenu({ chat, onEdit, onDelete }: { chat: ScheduledChat; onEdit: () => void; onDelete: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const setPaused = (paused: boolean) =>
    void useScheduledChatsStore
      .getState()
      .setPaused(chat.id, paused)
      .catch((err) => toast.error(`Could not ${paused ? "pause" : "resume"} the scheduled chat`, errorText(err)));
  return (
    <>
      <IconButton ref={anchor} size="sm" icon="ellipsis" label="More" onClick={() => setOpen(true)} />
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-end" padding={false}>
        <Menu aria-label={`${chat.name} actions`} onClose={() => setOpen(false)}>
          <MenuItem icon="pencil" onSelect={onEdit}>Change</MenuItem>
          {chat.paused ? (
            <MenuItem icon="playerPlay" onSelect={() => setPaused(false)}>Resume</MenuItem>
          ) : (
            <MenuItem icon="playerStop" onSelect={() => setPaused(true)}>Pause</MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={onDelete}>Delete</MenuItem>
        </Menu>
      </Popover>
    </>
  );
}

/** The Scheduled group of the chat list: each scheduled chat with when it runs, Run now, and New scheduled chat. */
export default function ScheduledChats({ items, now, openRun }: ScheduledChatsProps) {
  const [editing, setEditing] = useState<ScheduledChat | "new" | null>(null);
  const [deleting, setDeleting] = useState<ScheduledChat | null>(null);
  const store = useScheduledChatsStore.getState;

  const runNow = async (chat: ScheduledChat) => {
    try {
      openRun(await store().runNow(chat.id));
    } catch (err) {
      toast.error("Could not run the scheduled chat", errorText(err));
    }
  };

  const save = (form: ScheduledChatForm) => (editing === "new" || editing === null ? store().create(form) : store().update(editing.id, form));

  const remove = async (chat: ScheduledChat) => {
    setDeleting(null);
    try {
      await store().remove(chat.id);
      toast.success("Scheduled chat deleted", { message: "Its runs stay in the chat list." });
    } catch (err) {
      toast.error("Could not delete the scheduled chat", errorText(err));
    }
  };

  return (
    <section data-cv-scheduled="" aria-label="Scheduled chats" className="pb-1.5">
      <h2 className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted">Scheduled</h2>
      {items.some((chat) => chat.waiting?.on === "plan") && <PlanLine />}
      {items.length === 0 && (
        <EmptyState icon="calendar" title="No scheduled chats yet" description="Run a chat on a timer, like a nightly check. Each run shows up in your chat list." className="px-3 py-3!" />
      )}
      {items.map((chat) => (
        <div key={chat.id} data-cv-scheduled-chat={chat.id} data-cv-scheduled-paused={chat.paused ? "" : undefined}>
          <ListRow
            leading={<EngineLogo type={ENGINE_TYPES[chat.provider]} size={13} />}
            description={timingLabel(chat.timing)}
            detail={<span className={cx(chat.waiting && "text-warning")}>{stateOf(chat, now)}</span>}
            trailing={
              <>
                <IconButton size="sm" icon="playerPlay" label="Run now" onClick={() => void runNow(chat)} />
                <RowMenu chat={chat} onEdit={() => setEditing(chat)} onDelete={() => setDeleting(chat)} />
              </>
            }
            trailingOverlay
            onClick={() => setEditing(chat)}
            title={`${chat.name}. ${timingLabel(chat.timing)}. ${stateOf(chat, now)}`}
          >
            <span className={cx("truncate", chat.paused && "text-ink-muted")}>{chat.name}</span>
          </ListRow>
        </div>
      ))}
      <div className="px-1 pt-1">
        <Button variant="secondary" size="sm" icon="plus" className="w-full justify-center" onClick={() => setEditing("new")}>
          New scheduled chat
        </Button>
      </div>
      {editing && <ScheduledChatDialog chat={editing === "new" ? null : editing} onSave={save} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          title="Delete this scheduled chat?"
          message={`"${deleting.name}" stops running. The chats of its past runs stay in the chat list.`}
          confirmLabel="Delete"
          variant="danger"
          closeOnEscape
          onConfirm={() => void remove(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </section>
  );
}
