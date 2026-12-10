import { useRef, useState } from "react";
import { errorText } from "./chatActions";
import { Button, EmptyState, IconButton, ListRow, Menu, MenuItem, MenuSeparator, Popover, cx } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import { toast } from "../common/Toast";
import { invoke } from "../../lib/electron";
import { nextRunLabel, timingLabel, waitingLabel } from "../../lib/scheduleLabels";
import { useScheduledChatsStore, type ScheduledChat } from "../../stores/scheduledChatsStore";
import { useChatListUiStore } from "../../stores/chatListUiStore";

const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;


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
  const openDialog = useChatListUiStore((s) => s.open);
  const store = useScheduledChatsStore.getState;

  const runNow = async (chat: ScheduledChat) => {
    try {
      openRun(await store().runNow(chat.id));
    } catch (err) {
      toast.error("Could not run the scheduled chat", errorText(err));
    }
  };

  return (
    <section data-cv-scheduled="" aria-label="Scheduled chats" className="pb-1.5">
      <h2 className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted">Scheduled chats</h2>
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
                <RowMenu chat={chat} onEdit={() => openDialog({ kind: "schedule", chat })} onDelete={() => openDialog({ kind: "schedule_delete", chat })} />
              </>
            }
            trailingOverlay
            onClick={() => openDialog({ kind: "schedule", chat })}
            title={`${chat.name}. ${timingLabel(chat.timing)}. ${stateOf(chat, now)}`}
          >
            <span className={cx("truncate", chat.paused && "text-ink-muted")}>{chat.name}</span>
          </ListRow>
        </div>
      ))}
      <div className="px-1 pt-1">
        <Button variant="secondary" size="sm" icon="plus" className="w-full justify-center" onClick={() => openDialog({ kind: "schedule", chat: null })}>
          New scheduled chat
        </Button>
      </div>
    </section>
  );
}
